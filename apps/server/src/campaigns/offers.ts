import { createHash } from 'node:crypto';
import type { Adventure, CampaignView, CommandPreview } from '@bxvtt/shared/bxapi';
import {
  orderedBy,
  type ListedAdventure,
  type CampaignAdventure,
  type CampaignLoss,
  type CampaignState,
} from '@bxvtt/shared/protocol';
import { campaignReason } from '../bxapi';
import { sampleKey } from '../adventure-checks';
import { storedInfo } from '../adventures';
import type { Context } from '../context';
import { json, str, strOrNull } from '../db';
import { readSeats } from '../game/seats';
import type { LiveGame } from '../game/service';
import { BUSY } from '../game-words';
import { fromRow, listed, playable } from '../personal-adventures';
import { personName } from '../game/authority';

export interface FileChoice {
  listing: ListedAdventure;
  owner: string | null;
  addedBy: CampaignAdventure['added_by'];
  hash: string | null;
  bxapiId: string | null;
  map: string | null;
  placed: boolean;
  stored?: { key: string | null; startsOver: boolean; journal: boolean; status: CampaignAdventure['status'] };
}
function digest(value: unknown) {
  return createHash('sha256')
    .update(
      JSON.stringify(value, (_, v: unknown) => {
        if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
        return Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)));
      }),
    )
    .digest('hex');
}
export function mapHash(adventure: Pick<Adventure, 'setting'>) {
  return adventure.setting == null ? null : digest(adventure.setting);
}

export function mayAsk(ctx: Context, table: string, live: LiveGame | null) {
  if (ctx.tables.isRefereed(table))
    return ctx.db
      .all("SELECT user_id FROM members WHERE table_id=? AND role='referee'", table)
      .map((row) => str(row, 'user_id'));
  const here = ctx.away.here(table);
  if (!live) return here;
  const seats = readSeats(ctx.db, table, live.sessionId);
  const players = new Set(
    live.view.party
      .filter((m) => !m.conditions.includes('dead'))
      .map((m) => orderedBy(live.view, seats, m.id)),
  );
  const present = here.filter((id) => players.has(id));
  return present.length ? present : here;
}

function conversionKeeps() {
  return { party: true, adventure: false, map: false };
}
function losses(
  live: LiveGame,
  source: string | null,
  destination: string | null,
  lasting: boolean,
  saves: boolean[],
  share: string | undefined,
  next: boolean,
) {
  const list: CampaignLoss[] = [];
  const { view } = live;
  const adventure = view.adventure_name;
  const kept = conversionKeeps();
  if (share) list.push({ code: 'shares', adventure: share });
  if (!live.ended) list.push({ code: 'leaves', adventure, resumes: lasting || kept.adventure });
  if (!lasting && !kept.adventure) {
    list.push({ code: 'starts_over', adventure });
    const names = Object.entries(view.town_sell_rejections).flatMap(([id, rejections]) => {
      const name = view.valuable_names[id];
      return name && rejections.some((r) => r.code === 'town.sell.still_needed') ? [name] : [];
    });
    if (names.length) list.push({ code: 'unsold', names });
  }
  if (!lasting && source && !kept.map) {
    list.push({ code: 'chart' });
    if (destination) list.push({ code: 'place', next });
    if (source === destination && view.away.length && view.location.kind === 'town' && view.town_name)
      list.push({ code: 'waiting', town: view.town_name, characters: view.away.map((m) => m.name) });
  }
  if (saves.includes(false)) list.push({ code: 'saves', adventure });
  if (saves.includes(true)) list.push({ code: 'autosaves' });
  return list;
}

export async function leave(ctx: Context, live: LiveGame) {
  if (live.ended || live.view.party_fallen) return [];
  const result = await ctx.bxapi.post<CommandPreview>(
    '/v1/sessions/' + live.sessionId + '/commands/preview',
    { command_type: 'leave_adventure' },
  );
  if (result.revision !== live.revision) return [BUSY.game];
  const codes = result.rejections.map((r) => r.code);
  if (live.view.expedition_open) codes.push('session.start.expedition_open');
  return [...new Set(codes)].map((code) => campaignReason([{ code }]));
}

export class Offers {
  private readonly files = new Map<string, FileChoice>();
  private readonly choices = new Map<string, CampaignAdventure>();
  private source: string | null = null;
  private current: string | null = null;
  private campaign: string | null = null;
  private apart = false;
  private noDestination = { losses: [] as CampaignLoss[], version: '' };
  private reasons: string[] = [];
  constructor(
    private readonly ctx: Context,
    private readonly table: string,
  ) {}
  file(id: string) {
    return this.files.get(id);
  }
  origin() {
    return this.current ? this.file(this.current) : undefined;
  }
  async read(live: LiveGame | null, destination?: string) {
    const { table, ctx } = this;
    const row = ctx.tables.row(table);
    if (!row) return;
    this.campaign = strOrNull(row, 'campaign_id');
    this.current = strOrNull(row, 'adventure_id');
    const link = strOrNull(row, 'apart_from') ?? live?.source?.campaign?.id;
    this.apart = !!link && !this.campaign && !!ctx.db.get('SELECT 1 FROM campaigns WHERE id=?', link);
    if (this.apart) return;
    this.source = mapHash({ setting: live?.source?.setting });
    const campaign = this.campaign;
    const map = campaign ? ctx.db.get('SELECT map_hash FROM campaigns WHERE id=?', campaign)?.map_hash : null;
    const needMaps = !!this.source || !!campaign;
    for (const {
      listing: { info, id },
      hash,
      text,
    } of await ctx.adventures.serverListingsWithHashes()) {
      const listing = listed({ ...playable(info, id, 'included'), check: null });
      const stored = hash
        ? ctx.db.get(
            'SELECT adventure_id FROM samples WHERE file_name=? AND content_hash=?',
            id.slice(7) + '.json',
            hash,
          )
        : undefined;
      const bxapiId = stored ? str(stored, 'adventure_id') : hash ? null : id;
      const source = text ? (JSON.parse(text) as { payload: Adventure }).payload : undefined;
      const doc =
        (needMaps || id === destination) && !source
          ? await ctx.bxapi.get<Adventure>('/v1/adventures/' + id + '/parsed')
          : source;
      this.files.set(id, {
        listing,
        hash,
        bxapiId,
        map: doc ? mapHash(doc) : null,
        placed: doc?.placement != null,
        owner: null,
        addedBy: null,
      });
    }
    for (const r of ctx.db.all(
      `SELECT p.* FROM personal_adventures p WHERE p.id=? OR (p.removed_at IS NULL AND
 p.owner_user_id IN (SELECT user_id FROM members WHERE table_id=?))`,
      this.current,
      table,
    )) {
      const listing = listed({ ...fromRow(r), check: null });
      const owner = strOrNull(r, 'owner_user_id');
      if (!owner && listing.id !== this.current) continue;
      const doc =
        (needMaps || listing.id === destination) && listing.id !== this.current
          ? await ctx.bxapi.get<Adventure>('/v1/adventures/' + listing.id + '/parsed')
          : null;
      this.files.set(listing.id, {
        listing,
        owner,
        addedBy: {
          name: owner ? (personName(ctx, owner) ?? '') : '',
          source: listing.source === 'rolled' ? 'rolled' : 'added',
          at: str(r, 'added_at'),
        },
        hash: str(r, 'content_hash'),
        bxapiId: listing.id,
        map: doc ? mapHash(doc) : null,
        placed: doc?.placement != null,
      });
    }
    const originalId = live?.source?.adventure_id;
    if (this.current?.startsWith('sample:') && originalId && originalId !== this.origin()?.bxapiId) {
      const original = ctx.db.get(
        'SELECT content_hash,info_json FROM samples WHERE adventure_id=?',
        originalId,
      );
      if (original)
        this.files.set(this.current, {
          listing: listed({ ...playable(storedInfo(original), this.current, 'included'), check: null }),
          hash: str(original, 'content_hash'),
          bxapiId: originalId,
          map: this.source,
          placed: !!this.source,
          owner: null,
          addedBy: null,
        });
    }
    const old = this.origin();
    if (old && live) {
      if (this.source && old.bxapiId === live.source?.adventure_id && old.map) this.source = old.map;
      old.map = this.source;
      old.bxapiId = live.source?.adventure_id ?? old.bxapiId;
    }
    if (campaign) {
      const view = await ctx.bxapi.get<CampaignView>('/v1/campaigns/' + campaign + '/view');
      for (const r of ctx.db.all('SELECT * FROM campaign_adventures WHERE campaign_id=?', campaign)) {
        const key = strOrNull(r, 'key');
        const listing = json<ListedAdventure>(r, 'listing_json');
        this.files.set(listing.id, {
          listing,
          owner: null,
          addedBy: json(r, 'added_by_json'),
          hash: null,
          bxapiId: strOrNull(r, 'bxapi_id'),
          map: strOrNull(r, 'map_hash'),
          placed: true,
          stored: {
            key,
            startsOver: r.starts_over === 1,
            journal: r.journal_json !== null && r.journal_json !== '[]',
            status: view.adventures.find((a) => a.key === key)?.status ?? 'new',
          },
        });
      }
    }
    const sessions = ctx.tables.game(table)?.record.sessions ?? [];
    const saves = ctx.db
      .all('SELECT id,autosave,campaign_id,run,session_id FROM saves WHERE table_id=? ORDER BY seq', table)
      .filter((s) =>
        campaign ? s.campaign_id === campaign && s.run === row.run : sessions.includes(str(s, 'session_id')),
      );
    const facts = (dest: string | null, file?: FileChoice) => {
      const lines = live
        ? losses(
            live,
            this.source,
            dest,
            !!campaign,
            saves.map((s) => s.autosave === 1),
            campaign && file?.owner ? file.listing.name : undefined,
            !!file,
          )
        : [];
      const version = digest([
        lines,
        live?.view.party.map((m) => m.id),
        file?.listing.id,
        file?.bxapiId,
        file?.hash,
        file?.listing.document_version,
        file?.listing.name,
        file?.addedBy?.name,
        saves.map((s) => s.id),
      ]);
      return { losses: lines, version };
    };
    this.noDestination = facts(this.source);
    for (const [id, f] of this.files) {
      const current = id === this.current;
      if (current && !campaign) continue;
      const fits = !campaign || (map === f.map && (!map || f.placed));
      if (!fits && !f.stored) continue;
      this.choices.set(id, {
        listing: f.listing,
        added_by: f.addedBy,
        current,
        private: !!f.owner,
        status: f.stored?.status ?? 'new',
        starts_over: f.stored?.startsOver ?? false,
        journal: f.stored?.journal ?? false,
        ...(!fits
          ? {
              fits: false as const,
              cause:
                map === null ? ('no_map' as const) : !f.map ? ('unplaced' as const) : ('other_map' as const),
            }
          : {}),
        ...facts(f.map, f),
      });
    }
    if (live) this.reasons = await leave(ctx, live).catch(() => [BUSY.game]);
  }

  forUser(
    id: string,
    live: LiveGame | null,
  ): Pick<CampaignState, 'going_on' | 'adventures' | 'lasting' | 'visit'> {
    const checks = this.ctx.adventureChecks;
    const mode = checks.query(id).combat_mode;
    const adventures = [...this.choices.values()]
      .filter(
        (a) =>
          !a.private ||
          (this.file(a.listing.id)?.owner === id &&
            !!this.ctx.db.get(
              'SELECT 1 FROM personal_adventures WHERE id=? AND owner_user_id=? AND removed_at IS NULL',
              a.listing.id,
              id,
            )),
      )
      .map((a) => {
        const file = this.file(a.listing.id);
        if (!file || file.stored) return a;
        const key = file.hash && a.listing.id.startsWith('sample:') ? sampleKey(file.hash) : a.listing.id;
        const verdict = checks.read(key, mode, false)?.verdict;
        return { ...a, listing: { ...a.listing, check: verdict === 'some_gaps' ? null : (verdict ?? null) } };
      });
    const current = adventures.find((a) => a.current);
    const row = this.campaign
      ? this.ctx.db.get(
          'SELECT entry_json FROM campaign_visits WHERE campaign_id=? AND run=(SELECT run FROM tables WHERE id=?)',
          this.campaign,
          this.table,
        )
      : undefined;
    const entry = row ? json<{ party: string[]; clock_rounds: number }>(row, 'entry_json') : null;
    return {
      adventures,
      lasting: !!this.ctx.tables.row(this.table)?.campaign_id,
      visit:
        current && entry
          ? { adventure: current, entry: { party: entry.party, clock_rounds: entry.clock_rounds } }
          : null,
      going_on:
        live && !live.view.party_fallen
          ? {
              can:
                !this.apart &&
                (this.ctx.tables.isRefereed(this.table) ||
                  adventures.some((a) => !a.current && a.fits !== false)),
              leave: this.reasons,
              ...this.noDestination,
            }
          : null,
    };
  }
}
