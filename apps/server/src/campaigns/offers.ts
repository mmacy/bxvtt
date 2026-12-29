import { createHash } from 'node:crypto';
import { conversionGame, conversionRequest } from './conversion';
import type { AdventureMaps } from './maps';
import type { CampaignView, CommandPreview } from '@bxvtt/shared/bxapi';
import {
  orderedBy,
  type ListedAdventure,
  type CampaignAdventure,
  type CampaignLoss,
  type CampaignState,
} from '@bxvtt/shared/protocol';
import { campaignReason } from '../bxapi';
import { sampleKey } from '../adventure-checks';
import { storedInfo, storedMapName } from '../adventures';
import type { Context } from '../context';
import { json, str, strOrNull } from '../db';
import { readSeats } from '../game/seats';
import type { LiveGame } from '../game/service';
import { ApiError } from '../errors';
import { BUSY, NOT_OFFERED } from '../game-words';
import { apart, cached, seats as partySeats } from './party';
import { settle } from './reservations';
import { fromRow, listed, playable, ignoredPlacement } from '../personal-adventures';
import { personName } from '../game/authority';

export interface FileChoice {
  listing: ListedAdventure;
  owner: string | null;
  addedBy: CampaignAdventure['added_by'];
  hash: string | null;
  bxapiId: string | null;
  map: string | null;
  placed: boolean;
  opened?: boolean;
  published?: boolean;
  refereeOnly?: boolean;
  stored?: { key: string | null; startsOver: boolean; journal: boolean; status: CampaignAdventure['status'] };
}
export function digest(value: unknown) {
  return createHash('sha256')
    .update(
      JSON.stringify(value, (_, v: unknown) => {
        if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
        return Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)));
      }),
    )
    .digest('hex');
}
export function mayAsk(ctx: Context, table: string, live: LiveGame | null, known?: string[]) {
  if (ctx.tables.isRefereed(table))
    return ctx.db
      .all("SELECT user_id FROM members WHERE table_id=? AND role='referee'", table)
      .map((row) => str(row, 'user_id'));
  const here = known ?? ctx.away.here(table);
  if (!live) {
    const row = ctx.tables.row(table);
    const game = ctx.tables.game(table);
    const party = game?.record.progress?.party;
    const occupied =
      row?.campaign_id && !game
        ? partySeats(ctx, str(row, 'campaign_id')).filter(
            (s) =>
              s.player_character &&
              !s.waits &&
              cached(ctx, str(row, 'campaign_id'))?.view.party.members.some(
                (m) => m.id === s.member_id && !m.conditions.includes('dead'),
              ),
          )
        : game && party
          ? readSeats(ctx.db, table, game.sessionId).filter((s) =>
              party.some((m) => m.name === s.name && !m.dead),
            )
          : [];
    const present = here.filter((id) => occupied.some((s) => s.user_id === id));
    return present.length ? present : here;
  }
  const seats = readSeats(ctx.db, table, live.sessionId);
  const players = new Set(
    live.view.party
      .filter((m) => !m.conditions.includes('dead'))
      .map((m) => orderedBy(live.view, seats, m.id)),
  );
  const present = here.filter((id) => players.has(id));
  return present.length ? present : here;
}

function conversionKeeps(game: ReturnType<typeof conversionGame>, file?: FileChoice) {
  return conversionRequest(game, file ?? { map: game.map, bxapiId: null }).keep === 'adventure';
}
async function waitingInTown(ctx: Context, live: LiveGame): Promise<CampaignLoss[]> {
  const places = live.source?.towns;
  if (!places?.length || !live.view.away.length) return [];
  const { away } = await ctx.game.refereeFor(live);
  const towns = new Map(away.map((m) => [m.character.id, m.town]));
  return places.flatMap(({ key, name }) => {
    const characters = live.view.away.filter((m) => towns.get(m.id) === key).map((m) => m.name);
    return name && characters.length ? [{ code: 'waiting' as const, town: name, characters }] : [];
  });
}

function mapCause(partyMap: string | null, adventureMap: string | null) {
  if (!partyMap) return 'no_map';
  return adventureMap ? 'other_map' : 'unplaced';
}

function losses(
  live: LiveGame,
  game: ReturnType<typeof conversionGame>,
  file: FileChoice | undefined,
  lasting: boolean,
  saves: boolean[],
  share: string | undefined,
  waiting: CampaignLoss[],
  departureMap: string | null,
) {
  const list: CampaignLoss[] = [];
  const { view } = live;
  const adventure = view.adventure_name;
  const kept = lasting || conversionKeeps(game, file);
  const source = game.map;
  const destination = file ? file.map : departureMap;
  if (share) list.push({ code: 'shares', adventure: share });
  if (!live.ended) list.push({ code: 'leaves', adventure, resumes: kept });
  if (!kept) {
    const cause = destination !== departureMap ? mapCause(destination, departureMap) : undefined;
    list.push({ code: 'starts_over', adventure, cause });
    const names = Object.entries(view.town_sell_rejections).flatMap(([id, rejections]) => {
      const name = view.valuable_names[id];
      return name && rejections.some((r) => r.code === 'town.sell.still_needed') ? [name] : [];
    });
    if (names.length) list.push({ code: 'unsold', names });
  }
  if (source && !kept) {
    list.push({ code: 'chart' });
    if (destination) list.push({ code: 'place', next: !!file });
    if (source === destination) list.push(...waiting);
  }
  return [...list, ...saveLosses(saves, adventure)];
}

function saveLosses(saves: boolean[], adventure: string) {
  const list: CampaignLoss[] = [];
  if (saves.includes(false)) list.push({ code: 'saves', adventure });
  if (saves.includes(true)) list.push({ code: 'autosaves' });
  return list;
}

const previews = new WeakMap<LiveGame, { revision: number; reasons: string[] }>();

export function departureReason(code: string, mode: string) {
  return code === 'session.command.wrong_mode' ? unavailableIn(mode) : campaignReason([{ code }]);
}

function unavailableIn(mode: string) {
  switch (mode) {
    case 'exploring':
      return 'The party is exploring a dungeon.';
    case 'encounter':
      return 'The party is in an encounter.';
    case 'battle':
    case 'tactical':
      return 'The party is in a battle.';
    case 'returning':
      return "The adventure hasn't resumed.";
    default:
      return NOT_OFFERED;
  }
}

async function previewLeave(ctx: Context, live: LiveGame) {
  if (live.ended || live.view.party_fallen) return [];
  const preview = previews.get(live);
  if (preview?.revision === live.revision) return preview.reasons;
  const result = await ctx.bxapi.post<CommandPreview>(
    '/v1/sessions/' + live.sessionId + '/commands/preview',
    { command_type: 'leave_adventure' },
  );
  if (result.revision !== live.revision) throw new ApiError('campaign_busy', BUSY.campaign);
  const codes = result.rejections.map((r) => r.code);
  const reasons = [...new Set(codes)].map((code) => departureReason(code, live.mode)).filter(Boolean);
  previews.set(live, { revision: result.revision, reasons });
  return reasons;
}

export function forgetPreview(live: LiveGame) {
  previews.delete(live);
}

const road = campaignReason([{ code: 'session.start.expedition_open' }]);

export class Offers {
  readonly number: number;
  private revision?: number;
  private listed = false;
  private readonly files = new Map<string, FileChoice>();
  private readonly choices = new Map<string, CampaignAdventure>();
  private source: string | null = null;
  private current: string | null = null;
  private campaign: string | null = null;
  private failure?: { id: string; text: string };
  private apart = false;
  private noDestination = { losses: [] as CampaignLoss[], version: '' };
  private reasons: string[] = [];
  constructor(
    private readonly ctx: Context,
    private readonly table: string,
    private readonly maps: AdventureMaps,
  ) {
    this.number = ctx.tables.gameNumber(table);
  }
  hasList(live: LiveGame | null) {
    return (
      this.listed &&
      this.number === this.ctx.tables.gameNumber(this.table) &&
      this.revision === live?.revision
    );
  }
  file(id: string) {
    return this.files.get(id);
  }
  origin() {
    return this.current ? this.file(this.current) : undefined;
  }
  private async readMap(id: string, required: boolean) {
    try {
      return await this.maps.read(id, required);
    } catch (error) {
      if (required) throw error;
      this.ctx.log.warn({ err: error, adventure: id }, 'could not read adventure');
      return null;
    }
  }
  private async readFiles(live: LiveGame | null, destination?: string) {
    const { ctx, table } = this;
    const originalId = live?.source?.adventure_id;
    const refereed = ctx.tables.isRefereed(table);
    if (refereed)
      for (const listing of await ctx.adventures.list(table)) {
        if (listing.source === 'sample' || listing.source === 'builtin') continue;
        const id = listing.id;
        const placement =
          id === this.current
            ? { map: this.source, placed: !!this.source }
            : await this.readMap(id, destination === id);
        if (placement)
          this.files.set(id, {
            listing: listed({ ...playable(listing.info, id, 'included', listing.map_name), check: null }),
            hash: null,
            bxapiId: id,
            owner: null,
            addedBy: null,
            ...placement,
            refereeOnly: true,
          });
      }
    for (const {
      listing: { info, id, map_name },
      hash,
    } of await ctx.adventures.serverListingsWithHashes()) {
      const listing = listed({ ...playable(info, id, 'included', map_name), check: null });
      const stored = hash
        ? ctx.db.get(
            'SELECT adventure_id FROM samples WHERE file_name=? AND content_hash=?',
            id.slice(7) + '.json',
            hash,
          )
        : undefined;
      let bxapiId = stored ? str(stored, 'adventure_id') : hash ? null : id;
      const required = id === destination;
      let map: Pick<FileChoice, 'map' | 'placed'> | null = { map: null, placed: false };
      if (id !== this.current) {
        if (!bxapiId) {
          try {
            if (!hash) continue;
            bxapiId = await this.maps.sample(table, id, hash, required);
            if (!bxapiId) continue;
          } catch (error) {
            if (required) throw error;
            ctx.log.warn({ err: error, adventure: id }, 'could not upload sample');
            continue;
          }
          if (!ctx.db.get('SELECT 1 FROM samples WHERE content_hash=? AND adventure_id=?', hash, bxapiId))
            continue;
        }
        map = await this.readMap(bxapiId, required);
      }
      if (!map) continue;
      this.files.set(id, {
        listing,
        hash,
        bxapiId,
        ...map,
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
      if ((!owner || refereed) && listing.id !== this.current) continue;
      if (listing.id !== this.current) {
        if (r.placement_fields === null) {
          try {
            const doc = await ctx.bxapi.get('/v1/adventures/' + encodeURIComponent(listing.id) + '/document');
            const fields = ignoredPlacement((await ctx.adventures.validate(doc)).unknown_fields);
            ctx.db.run(
              'UPDATE personal_adventures SET placement_fields=? WHERE id=?',
              JSON.stringify(fields),
              listing.id,
            );
            if (fields.length) continue;
          } catch (e) {
            if (destination === listing.id) throw e;
            continue;
          }
        } else if (r.placement_fields !== '[]') continue;
      }
      const map =
        listing.id !== this.current
          ? await this.readMap(listing.id, listing.id === destination)
          : { map: null, placed: false };
      if (!map) continue;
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
        ...map,
      });
    }
    if (this.current?.startsWith('sample:') && originalId && originalId !== this.origin()?.bxapiId) {
      const original = ctx.db.get(
        'SELECT content_hash,info_json FROM samples WHERE adventure_id=?',
        originalId,
      );
      if (original)
        this.files.set(this.current, {
          listing: listed({
            ...playable(storedInfo(original), this.current, 'included', storedMapName(original)),
            check: null,
          }),
          hash: str(original, 'content_hash'),
          bxapiId: originalId,
          map: this.source,
          placed: !!this.source,
          owner: null,
          addedBy: null,
        });
    }
  }

  async read(live: LiveGame | null, destination?: string, list = true) {
    this.revision = live?.revision;
    this.listed = list;
    const { table, ctx } = this;
    const row = ctx.tables.row(table);
    if (!row) return;
    this.campaign = strOrNull(row, 'campaign_id');
    this.current = ctx.tables.game(table)?.record.adventure_id ?? strOrNull(row, 'adventure_id');
    this.apart = apart(ctx, table, live);
    if (this.apart) return;
    const game = live ? conversionGame(ctx, live) : { map: null, refused: false };
    this.source = game.map;
    const campaign = this.campaign;
    const map = campaign
      ? strOrNull(ctx.db.get('SELECT map_hash FROM campaigns WHERE id=?', campaign) ?? {}, 'map_hash')
      : null;
    if (campaign && destination) await settle(ctx, campaign, destination);
    const refereed = ctx.tables.isRefereed(table);
    if (list) await this.readFiles(live, destination);
    const old = this.origin();
    if (old && live) {
      old.map = this.source;
      old.bxapiId = live.source?.adventure_id ?? old.bxapiId;
      if (
        !campaign &&
        game.refused &&
        this.source &&
        (!old.bxapiId || (await this.maps.read(old.bxapiId))?.map !== this.source)
      )
        old.map = null;
    }
    if (campaign) {
      const reading = cached(ctx, campaign);
      const failed = ctx.db.get(
        "SELECT adventure_id,subject_json->>'cause_text' AS detail FROM acts WHERE table_id=? AND campaign_id=? AND status IN ('refused','done') ORDER BY rowid DESC LIMIT 1",
        table,
        campaign,
      );
      if (failed?.detail && failed.adventure_id)
        this.failure = { id: str(failed, 'adventure_id'), text: str(failed, 'detail') };
      const view =
        reading?.view ??
        (list && row.session_id
          ? await ctx.bxapi.get<CampaignView>('/v1/campaigns/' + campaign + '/view').catch(() => undefined)
          : undefined);
      for (const r of ctx.db.all('SELECT * FROM campaign_adventures WHERE campaign_id=?', campaign)) {
        if (!list && r.adventure_id !== this.current) continue;
        if (r.state === 'reserved' && !r.starts_over) continue;
        const key = r.state === 'reserved' ? null : strOrNull(r, 'key');
        const item = reading?.entries.find((e) => e.key === key);
        const listing = json<ListedAdventure>(r, 'listing_json');
        this.files.set(listing.id, {
          listing,
          owner: null,
          addedBy: json(r, 'added_by_json'),
          hash: null,
          bxapiId: strOrNull(r, 'bxapi_id'),
          map: strOrNull(r, 'map_hash'),
          placed: item?.placed ?? true,
          opened: r.state === 'opened',
          published: r.published === 1,
          refereeOnly: r.state !== 'opened' && !r.published,
          stored: {
            key,
            startsOver: r.starts_over === 1,
            journal: r.journal_json !== null && r.journal_json !== '[]',
            status: view?.adventures.find((a) => a.key === key)?.status ?? 'new',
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
    const autosaves = saves.map((s) => s.autosave === 1);
    const waiting = list && live && !campaign && game.refused ? await waitingInTown(ctx, live) : [];
    const facts = (file?: FileChoice) => {
      const lines =
        !live && campaign && row.run
          ? saveLosses(autosaves, old?.listing.name ?? '')
          : live
            ? losses(
                live,
                game,
                file,
                !!campaign,
                autosaves,
                campaign && file?.owner ? file.listing.name : undefined,
                waiting,
                old?.map ?? null,
              )
            : file?.owner && campaign
              ? [{ code: 'shares' as const, adventure: file.listing.name }]
              : [];
      const version = digest([
        lines,
        live?.view.party.map((m) => m.id),
        file?.listing.id,
        // Uploading a sample gives the same file an ID between the offer and the request.
        file?.listing.id.startsWith('sample:') ? null : file?.bxapiId,
        file?.hash,
        file?.listing.document_version,
        file?.listing.name,
        file?.addedBy?.name,
        saves.map((s) => s.id),
      ]);
      return { losses: lines, version };
    };
    this.noDestination = facts();
    for (const [id, f] of this.files) {
      const current = id === this.current;
      if (current && !campaign) continue;
      const fits =
        !campaign ||
        (map === f.map && (!map || f.placed)) ||
        (refereed && !!f.stored?.key && (!map || f.placed));
      if (!fits && !f.stored && !refereed) continue;
      this.choices.set(id, {
        listing: f.listing,
        ...(this.failure?.id === id && !refereed ? { cause_text: this.failure.text } : {}),
        added_by: f.addedBy,
        current,
        private: !!f.owner,
        status: f.stored?.status ?? 'new',
        starts_over: f.stored?.startsOver ?? false,
        journal: !current && (f.stored?.journal ?? false),
        ...(!fits ? { fits: false as const, cause: mapCause(map, f.map) } : {}),
        ...(live?.view.expedition_open && !campaign && !conversionKeeps(game, f) ? { leave: [road] } : {}),
        ...facts(f),
      });
    }
    if (live) {
      if (list) this.reasons = await previewLeave(ctx, live);
      else if (
        !live.ended &&
        live.legalRevision === live.revision &&
        !live.legal.some((c) => c.command_type === 'leave_adventure')
      )
        this.reasons = [unavailableIn(live.mode)];
      if (live.view.expedition_open && !campaign && game.refused)
        this.reasons = [...new Set([...this.reasons, road])];
    }
  }

  async selection(live: LiveGame, ids: string[]) {
    const losses: CampaignLoss[] = [{ code: 'goods' }];
    if (live.view.expedition_open && live.ruleset.xp_award_timing === 'on_return')
      losses.push({ code: 'award' });
    const waiting = new Set(live.view.away.filter((m) => !ids.includes(m.id)).map((m) => m.name));
    for (const line of this.noDestination.losses) {
      if (line.code === 'waiting') {
        const characters = line.characters.filter((n) => waiting.has(n));
        if (characters.length) losses.push({ ...line, characters });
      } else if (line.code !== 'leaves') losses.push(line);
    }
    return { losses, version: digest([ids, losses]) };
  }
  forUser(
    id: string,
    live: LiveGame | null,
  ): Pick<
    CampaignState,
    'going_on' | 'adventures' | 'lasting' | 'visit' | 'unavailable' | 'adventures_pending'
  > {
    const checks = this.ctx.adventureChecks;
    const mode = checks.query(id).combat_mode;
    const referee = this.ctx.tables.roleOf(this.table, id) === 'referee';
    const adventures = [...this.choices.values()]
      .filter(
        (a) =>
          referee ||
          !this.ctx.tables.isRefereed(this.table) ||
          (!this.file(a.listing.id)?.refereeOnly && (!this.campaign || !!this.file(a.listing.id)?.stored)),
      )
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
        if (referee && file)
          return {
            ...a,
            ...(this.failure?.id === a.listing.id ? { cause_text: this.failure.text } : {}),
            opened: file.opened ?? false,
            published: file.published ?? false,
            placed: file.placed,
          };
        if (!file || file.stored) return a;
        const key = file.hash && a.listing.id.startsWith('sample:') ? sampleKey(file.hash) : a.listing.id;
        const verdict = checks.read(key, mode, false)?.verdict;
        return { ...a, listing: { ...a.listing, check: verdict === 'some_gaps' ? null : (verdict ?? null) } };
      });
    const current = adventures.find((a) => a.current);
    const row = this.campaign
      ? this.ctx.db.get(
          'SELECT entry_json,stuck FROM campaign_visits WHERE campaign_id=? AND run=(SELECT run FROM tables WHERE id=?)',
          this.campaign,
          this.table,
        )
      : undefined;
    const entry = row?.entry_json
      ? json<{ party: string[]; clock_rounds: number; start_hour?: number }>(row, 'entry_json')
      : null;
    const game = this.ctx.tables.game(this.table);
    const may_undo =
      referee ||
      row?.stuck === 1 ||
      !!game?.record.missing ||
      !!(game && this.ctx.tables.isUnreadable(this.table, game.sessionId));
    const undoLosses = current?.losses.filter((l) => l.code === 'saves' || l.code === 'autosaves') ?? [];
    return {
      adventures,
      ...(!this.listed && !this.apart && (live || this.campaign)
        ? { adventures_pending: true as const }
        : {}),
      ...(this.campaign && !game && !cached(this.ctx, this.campaign) ? { unavailable: true } : {}),
      lasting: !!this.ctx.tables.row(this.table)?.campaign_id,
      visit:
        current && entry
          ? {
              adventure: current,
              entry: { party: entry.party, clock_rounds: entry.clock_rounds, start_hour: entry.start_hour },
              may_undo,
              stuck: row?.stuck === 1,
              losses: undoLosses,
              version: digest([entry.party, entry.clock_rounds, undoLosses, current.version]),
            }
          : null,
      going_on:
        live && !live.view.party_fallen && this.noDestination.version
          ? {
              can:
                !this.apart &&
                (!this.listed ||
                  !!this.campaign ||
                  this.ctx.tables.isRefereed(this.table) ||
                  adventures.some((a) => !a.current && a.fits !== false && !a.leave)),
              leave: this.reasons,
              ...this.noDestination,
            }
          : null,
    };
  }
}
