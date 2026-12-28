import type { CampaignInfo, CampaignView, CampaignAdventureInfo } from '@bxvtt/shared/bxapi';
import type { Context } from '../context';
import { json, str, strOrNull } from '../db';
import { BxapiProblem } from '../bxapi';
import { replaceSeats, readSeatRecords, type SeatRecord } from '../game/seats';
import type { LiveGame } from '../game/service';
import { listEntries, reconcileReservation } from './reservations';
import { unresolved } from './record';

export interface Reading {
  info: CampaignInfo;
  view: CampaignView;
  entries: CampaignAdventureInfo[];
}
export type PartySeat = SeatRecord & { town?: string | null };
export interface Entry {
  party: string[];
  clock_rounds: number;
  start_hour?: number | null;
  seats: { seats: PartySeat[]; left: string[] };
}
export function cached(ctx: Context, id: string) {
  const row = ctx.db.get('SELECT read_json FROM campaigns WHERE id=? AND lost=0', id);
  return row?.read_json ? json<Reading>(row, 'read_json') : null;
}
export async function readParty(ctx: Context, id: string) {
  const root = '/v1/campaigns/' + id;
  const info = await ctx.bxapi.get<CampaignInfo>(root);
  if (info.open_run) return { info, reading: null };
  const [view, entries] = await Promise.all([
    ctx.bxapi.get<CampaignView>(root + '/view'),
    listEntries(ctx, id),
  ]);
  const reading = { info, view, entries };
  ctx.db.transaction(() => {
    for (const row of ctx.db.all(
      "SELECT * FROM campaign_adventures WHERE campaign_id=? AND state='reserved'",
      id,
    ))
      reconcileReservation(ctx, row, entries);
    for (const e of entries)
      ctx.db.run(
        'UPDATE campaign_adventures SET published=? WHERE campaign_id=? AND key=?',
        e.published ? 1 : 0,
        id,
        e.key,
      );
    ctx.db.run('UPDATE campaigns SET read_json=? WHERE id=?', JSON.stringify(reading), id);
  });
  return { info, reading };
}
export function seats(ctx: Context, id: string) {
  return ctx.db.all('SELECT * FROM campaign_seats WHERE campaign_id=? ORDER BY rowid', id).map((r) => ({
    ...json<PartySeat>(r, 'seat_json'),
    user_id: strOrNull(r, 'user_id'),
    town: strOrNull(r, 'town'),
  }));
}
export async function gameSeats(ctx: Context, live: LiveGame): Promise<PartySeat[]> {
  const records: PartySeat[] = readSeatRecords(ctx.db, live.tableId, live.sessionId);
  if (!live.view.away.length || !live.source?.map) return records;
  const { away } = await ctx.game.refereeFor(live);
  for (const seat of records) {
    const key = away.find((m) => m.character.id === seat.member_id)?.town;
    seat.town = live.source.towns.find((t) => t.key === key)?.name ?? null;
  }
  return records;
}
export function saveSeats(ctx: Context, table: string, id: string, records: PartySeat[]) {
  ctx.db.run('DELETE FROM campaign_seats WHERE campaign_id=?', id);
  for (const seat of records)
    ctx.db.run(
      'INSERT INTO campaign_seats(campaign_id,member_id,user_id,seat_json,town) VALUES(?,?,?,?,?)',
      id,
      seat.member_id,
      seat.user_id && ctx.tables.roleOf(table, seat.user_id) ? seat.user_id : null,
      JSON.stringify(seat),
      seat.town ?? null,
    );
}
export function partyEntry(ctx: Context, reading: Reading): Entry {
  const { party } = reading.view;
  return {
    party: party.members.map((m) => m.name),
    clock_rounds: party.clock_rounds,
    start_hour: party.start_hour,
    seats: { seats: seats(ctx, reading.info.id), left: [] },
  };
}
export function between(ctx: Context, id: string) {
  const reading = cached(ctx, id);
  if (!reading) return { unavailable: true, lost: !exists(ctx, id) };
  const { view, info } = reading;
  const { party, chart, at, town_id } = view;
  const owners = new Map(seats(ctx, id).map((s) => [s.member_id, s]));
  const town = chart?.hexes.find((h) => h.town_id === town_id && town_id)?.town_name ?? null;
  const last = view.runs.find((r) => r.number === info.last_run?.number);
  return {
    last: last ? { adventure_name: last.adventure_name, outcome: last.outcome } : null,
    party: {
      ...party,
      members: party.members.map((m) => ({ ...m, user_id: owners.get(m.id)?.user_id ?? null })),
    },
    companions: party.companions,
    waiting: party.away.map((m) => ({
      ...m,
      user_id: owners.get(m.id)?.user_id ?? null,
      town: owners.get(m.id)?.town ?? null,
    })),
    clock_rounds: party.clock_rounds,
    start_hour: party.start_hour,
    map: chart ? { chart, at: at ?? null, town_id: town_id ?? null, town_name: town } : null,
  };
}
export function exists(ctx: Context, id: string) {
  return !!ctx.db.get('SELECT 1 FROM campaigns WHERE id=? AND lost=0', id);
}
export function apart(ctx: Context, table: string, live: LiveGame | null) {
  const row = ctx.tables.row(table);
  const link = row?.apart_from ?? live?.source?.campaign?.id;
  return !row?.campaign_id && typeof link === 'string' && exists(ctx, link);
}
export function free(ctx: Context, id: string) {
  const tables = ctx.db.all('SELECT id FROM tables WHERE apart_from=?', id);
  ctx.db.run(
    "UPDATE tables SET apart_from=NULL,game_json=json_remove(game_json,'$.carry_on') WHERE apart_from=?",
    id,
  );
  ctx.db.run('UPDATE saves SET apart_from=NULL WHERE apart_from=?', id);
  return tables.map((r) => str(r, 'id'));
}
export function lost(ctx: Context, id: string) {
  const tables = ctx.db.transaction(() => {
    ctx.db.run('UPDATE campaigns SET lost=1,read_json=NULL WHERE id=?', id);
    const active = ctx.db.all('SELECT id FROM tables WHERE campaign_id=? AND session_id IS NOT NULL', id);
    ctx.db.run(
      'UPDATE tables SET campaign_id=NULL,run=NULL WHERE campaign_id=? AND session_id IS NOT NULL',
      id,
    );
    if (active.length) ctx.db.run("UPDATE campaigns SET state='deleting' WHERE id=?", id);
    return [...active.map((r) => str(r, 'id')), ...free(ctx, id)];
  });
  for (const table of tables) {
    ctx.campaigns?.partyLost(table);
    ctx.tables.broadcastTable(table);
  }
}
export async function reconcile(ctx: Context, table: string) {
  const row = ctx.tables.row(table);
  if (!row?.campaign_id || unresolved(ctx, table)) return;
  const id = str(row, 'campaign_id');
  if (!exists(ctx, id)) return;
  try {
    const { info } = row.session_id
      ? { info: await ctx.bxapi.get<CampaignInfo>('/v1/campaigns/' + id) }
      : await readParty(ctx, id);
    if (info.over) ctx.log.error({ table, campaign: id }, 'campaign ended outside the table');
    if (row.session_id && !info.open_run && info.last_run?.number === row.run) {
      ctx.log.error({ table, campaign: id }, 'visit ended outside the table');
      ctx.db.run('UPDATE tables SET apart_from=campaign_id,campaign_id=NULL,run=NULL WHERE id=?', table);
      ctx.tables.broadcastTable(table);
    } else if (!row.session_id && info.open_run?.session_id) {
      const run = info.open_run;
      const session = info.open_run.session_id;
      const file = ctx.db.get('SELECT * FROM campaign_adventures WHERE campaign_id=? AND key=?', id, run.key);
      const before = cached(ctx, id);
      if (!file) return;
      ctx.db.transaction(() => {
        const adventure = str(file, 'adventure_id');
        const name = json<{ name: string }>(file, 'listing_json').name;
        const started = new Date(ctx.config.clock.now()).toISOString();
        ctx.db.run(
          'INSERT OR IGNORE INTO campaign_visits(campaign_id,run,key,session_id,entry_json) VALUES(?,?,?,?,?)',
          id,
          run.number,
          run.key,
          session,
          before ? JSON.stringify(partyEntry(ctx, before)) : null,
        );
        ctx.db.run(
          'INSERT OR IGNORE INTO table_sessions(table_id,session_id,created_at,campaign_id,run) VALUES(?,?,?,?,?)',
          table,
          session,
          started,
          id,
          run.number,
        );
        ctx.db.run(
          "UPDATE campaign_adventures SET state='opened' WHERE campaign_id=? AND key=?",
          id,
          run.key,
        );
        ctx.db.run(
          'UPDATE tables SET run=?,adventure_id=CASE WHEN refereed=0 THEN ? ELSE adventure_id END WHERE id=?',
          run.number,
          adventure,
          table,
        );
        replaceSeats(ctx.db, table, session, seats(ctx, id));
        ctx.tables.setGame(table, {
          sessionId: session,
          record: {
            adventure_id: adventure,
            adventure_name: name,
            started_at: started,
            mode: '',
            ended: false,
            missing: true,
          },
        });
      });
      ctx.tables.broadcastTable(table);
    }
  } catch (error) {
    if (error instanceof BxapiProblem && error.status === 404) lost(ctx, id);
    else if (error instanceof BxapiProblem && error.code === 'campaign_unreadable')
      ctx.db.run('UPDATE campaigns SET read_json=NULL WHERE id=?', id);
    ctx.log.warn({ err: error, table, campaign: id }, 'could not read the campaign');
  }
}
