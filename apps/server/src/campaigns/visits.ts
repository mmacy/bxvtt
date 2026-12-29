import { setTimeout as wait } from 'node:timers/promises';
import type { CampaignInfo, CommandOutcome, OpenedRun, SaveInfo, SessionInfo } from '@bxvtt/shared/bxapi';
import type { Context } from '../context';
import type { GameRecord } from '../tables';
import { BxapiProblem, BxapiUnreachable, campaignReason } from '../bxapi';
import { ApiError } from '../errors';
import { BUSY, inGame } from '../game-words';
import { json, str, type Row } from '../db';
import { now } from '../ids';
import { type LiveGame, partyTests, playerEvents, type SessionParts } from '../game/service';
import { gameProgress } from '../game/progress';
import { copySeats, replaceSeats } from '../game/seats';
import { Act, type Consent } from './act';
import { call, changed, KEY_LIFETIME, type Call } from './record';
import { addDestination } from './reservations';
import { gameSeats, partyEntry, readParty, saveSeats, type Entry, type PartySeat } from './party';
import { refusal } from './go-on';
import type { FileChoice } from './offers';

interface Plan {
  destination?: FileChoice;
  version: string;
  entry?: Entry;
  number?: number;
  key?: string;
  seed?: number;
  name?: string;
  character_ids?: string[];
  seats: PartySeat[];
  journal?: unknown;
  marks?: GameRecord['door_marks'];
  sessions?: string[];
  session?: string;
  revision?: number;
  clock_rounds?: number;
  start_hour?: number | null;
  events?: ReturnType<typeof playerEvents>;
}
type Visit = Act<Plan>;
const busy = () => new ApiError('campaign_busy', BUSY.campaign);

/** A return to the lobby can leave another party's only save at this table. */
export function discardAutosaves(
  ctx: Context,
  table: string,
  source: { sessions: string[] } | { campaign: string; run: number },
) {
  const removed =
    'sessions' in source
      ? ctx.db.all(
          `DELETE FROM saves WHERE table_id=? AND autosave=1 AND campaign_id IS NULL
           AND session_id IN (SELECT value FROM json_each(?)) RETURNING id`,
          table,
          JSON.stringify(source.sessions),
        )
      : ctx.db.all(
          'DELETE FROM saves WHERE table_id=? AND autosave=1 AND campaign_id=? AND run=? RETURNING id',
          table,
          source.campaign,
          source.run,
        );
  const time = now(ctx.config.clock.now());
  for (const row of removed)
    ctx.db.run(
      "INSERT OR IGNORE INTO bxapi_garbage(kind,id,added_at) VALUES ('save',?,?)",
      str(row, 'id'),
      time,
    );
}

export function leaveGame(ctx: Context, table: string) {
  const { tables, db } = ctx;
  for (const name of ['declarations', 'tactical_declarations', 'previous_declarations'])
    db.run('DELETE FROM ' + name + ' WHERE table_id=?', table);
  db.run(
    'UPDATE tables SET run=NULL,next_table_id=NULL,adventure_id=CASE WHEN refereed=0 THEN NULL ELSE adventure_id END WHERE id=?',
    table,
  );
  tables.setGame(table, null);
}
export async function announce(ctx: Context, table: string, parts?: SessionParts) {
  ctx.game.release(table);
  if (parts) ctx.game.hold(table, parts.info.id, ctx.tables.gameNumber(table), parts);
  ctx.tables.broadcastTable(table);
  await ctx.janitor.retireSessionsLocked(table);
  await ctx.game.pushStateLocked(table);
  await ctx.game.battle.pushLocked(table);
  await ctx.game.tactical.pushLocked(table);
}
async function prepare(act: Visit, live: LiveGame | null) {
  const save = act.find('save'),
    restore = act.find('restore'),
    command = act.find('leave') ?? act.find('carry_on');
  if (save && restore && command && live) {
    const saved = await act.run<SaveInfo>(save);
    act.made.save = saved.id;
    restore.path = '/v1/saves/' + saved.id + '/restore';
    act.write(1, save, { id: saved.id });
    const copy = await act.run<SessionInfo>(restore);
    act.made.copy = copy.id;
    command.path = '/v1/sessions/' + copy.id + '/commands';
    command.query = { expected_revision: copy.revision, visibility: 'player' };
    act.write(2, restore, { id: copy.id, revision: copy.revision });
  }
  if (act.subject.destination) {
    act.subject.key = (await addDestination(act, act.subject.destination)) ?? undefined;
    act.write(act.step);
  }
  if (command && live) {
    const outcome = await act.run<CommandOutcome>(command);
    if (!outcome.accepted) {
      command.result = 'refused';
      act.write(3);
      throw new ApiError('campaign_refused', campaignReason(outcome.rejections));
    }
    act.subject.events = playerEvents(outcome.events, outcome.messages, ...partyTests(live.view));
    act.write(4, command, { ...act.subject.events, revision: outcome.revision });
  }
}
function supersede(act: Visit): never {
  act.ctx.db.transaction(() => act.end('superseded', 'revision_conflict'));
  throw changed();
}
async function closeVisit(act: Visit, closing: Call, retry: boolean) {
  const { ctx, subject: s, campaign, table } = act;
  const { db } = ctx;
  const row = ctx.tables.row(table);
  if (!row || !campaign || row.campaign_id !== campaign || row.session_id !== s.session)
    return supersede(act);
  const undo = closing.kind === 'undo';
  if (!undo) closing.body = { session_id: act.made.copy ?? s.session };
  let info: CampaignInfo;
  try {
    info = await act.run<CampaignInfo>(closing);
  } catch (e) {
    if (e instanceof BxapiProblem && e.body.reason === 'state_invalid') {
      db.run('UPDATE campaign_visits SET stuck=1 WHERE campaign_id=? AND run=?', campaign, row.run ?? null);
      if (!ctx.tables.isRefereed(table))
        throw new ApiError('campaign_refused', "The game can't record the result of this visit.");
    }
    if (e instanceof BxapiProblem && e.body.reason === 'run_not_open') {
      closing.result = 'sent';
      act.write(act.step);
      info = await ctx.bxapi.get<CampaignInfo>('/v1/campaigns/' + campaign);
    } else {
      if (retry && e instanceof ApiError && e.code === 'campaign_busy') closing.result = 'sent';
      throw e;
    }
  }
  const last = info.last_run;
  if (
    !last ||
    last.number !== row.run ||
    (undo
      ? last.outcome !== 'abandoned'
      : last.session_id !== closing.body?.session_id ||
        (s.character_ids ? last.outcome !== 'fallen' : last.outcome !== 'left' && last.outcome !== 'won'))
  )
    return supersede(act);
  db.transaction(() => {
    act.guard();
    db.run(
      'UPDATE campaign_visits SET outcome=?,closing_session=? WHERE campaign_id=? AND run=?',
      last.outcome,
      last.session_id,
      campaign,
      last.number,
    );
    if (!undo) {
      db.run('UPDATE campaigns SET read_json=NULL WHERE id=?', campaign);
      db.run(
        'UPDATE campaign_adventures SET journal_json=?,door_marks_json=?,sessions_json=? WHERE campaign_id=? AND key=?',
        JSON.stringify(s.journal),
        JSON.stringify(s.marks ?? []),
        JSON.stringify(s.sessions ?? []),
        campaign,
        last.key,
      );
    }
    saveSeats(ctx, table, campaign, s.seats);
    if (s.events)
      ctx.feed.append(
        table,
        {
          userId: act.user,
          visibility: 'everyone',
          body: {
            kind: 'game',
            command_type: s.character_ids ? 'carry_on' : 'leave_adventure',
            session_id: s.session ?? '',
            revision: s.revision ?? 0,
            clock_rounds: s.clock_rounds ?? 0,
            start_hour: s.start_hour ?? null,
            ...s.events,
          },
        },
        act.notices,
      );
    if (undo)
      ctx.feed.append(
        table,
        {
          userId: act.user,
          visibility: 'everyone',
          body: {
            kind: 'system',
            code: 'game_ended',
            params: {
              visit_undone: true,
              adventure_name: ctx.tables.game(table)?.record.adventure_name ?? null,
            },
          },
        },
        act.notices,
      );
    discardAutosaves(ctx, table, { campaign, run: last.number });
    leaveGame(ctx, table);
    act.write(6, closing, last);
    if (s.destination) {
      db.run(
        `INSERT INTO leftovers(act_id,calls_json,made_json) SELECT id,calls_json,made_json FROM acts WHERE id=? AND made_json<>'{}'`,
        act.id,
      );
      delete act.made.copy;
      delete act.made.save;
      db.run("UPDATE acts SET made_json='{}' WHERE id=?", act.id);
    } else act.end();
  });
  ctx.game.release(table);
  act.announce();
}
async function entryFor(ctx: Context, id: string, act?: Visit) {
  const { reading } = await readParty(ctx, id).catch((error: unknown) => {
    if (error instanceof BxapiProblem && error.status === 404) throw error;
    throw busy();
  });
  if (!reading) {
    if (act) return supersede(act);
    throw changed();
  }
  return { entry: partyEntry(ctx, reading), number: (reading.info.last_run?.number ?? 0) + 1 };
}
async function openRun(act: Visit, open: Call) {
  const { ctx, campaign, subject: s } = act;
  const root = '/v1/campaigns/' + campaign;
  if (!campaign || !s.destination || !s.key) throw changed();
  if (!s.entry) {
    Object.assign(s, await entryFor(ctx, campaign, act));
    act.write(7);
  }
  const current = await ctx.bxapi.get<CampaignInfo>(root);
  const run = current.open_run;
  if (run) {
    if (
      open.result === 'unsent' ||
      run.number !== s.number ||
      run.key !== s.key ||
      !run.session_id ||
      ctx.db.get('SELECT 1 FROM campaign_visits WHERE campaign_id=? AND run=?', campaign, run.number)
    )
      return supersede(act);
    let known = open.answer as OpenedRun | undefined;
    if (
      !known &&
      open.firstSend !== undefined &&
      ctx.config.clock.now() < open.firstSend + KEY_LIFETIME &&
      open.code !== 'idempotency_key_interrupted'
    ) {
      try {
        known = await act.run<OpenedRun>(open);
        act.write(8, open, known);
      } catch (error) {
        // A different open can win at the same revision. Only a matching replay gives the asker credit.
        open.result = 'sent';
        act.write(act.step);
        if (!(error instanceof BxapiProblem) || error.status !== 409) throw error;
      }
      const check = await ctx.bxapi.get<CampaignInfo>(root);
      if (
        check.open_run?.session_id !== run.session_id ||
        check.open_run.number !== s.number ||
        check.open_run.key !== s.key
      )
        return supersede(act);
    }
    if (known && known.session.id !== run.session_id) return supersede(act);
    const session = await ctx.bxapi
      .get<SessionInfo>('/v1/sessions/' + run.session_id)
      .catch((error: unknown) => {
        if (
          known &&
          error instanceof BxapiProblem &&
          (error.code === 'session_unreadable' || error.status === 404)
        )
          return known.session;
        throw error;
      });
    if (session.campaign?.id !== campaign || session.campaign.run !== s.number) return supersede(act);
    return { session, own: !!known };
  }
  if ((current.last_run?.number ?? 0) + 1 !== s.number || open.result === 'answered') return supersede(act);
  if (open.firstSend !== undefined) {
    if (open.body?.expected_revision !== current.revision) return supersede(act);
    if (
      ctx.config.clock.now() >= open.firstSend + KEY_LIFETIME ||
      open.code === 'idempotency_key_interrupted'
    ) {
      open = call('open', open.path, open.body);
      act.calls.push(open);
    }
  } else {
    open.path = root + '/runs';
    open.body = {
      key: s.key,
      expected_revision: current.revision,
      ...(s.seed !== undefined ? { seed: s.seed } : {}),
      ...(s.name ? { name: s.name } : {}),
    };
  }
  const repeated = open.result === 'sent';
  let opened: OpenedRun;
  try {
    opened = await act.run<OpenedRun>(open);
  } catch (e) {
    if (repeated && e instanceof ApiError && e.code === 'campaign_busy') open.result = 'sent';
    if (
      e instanceof BxapiProblem &&
      (e.code === 'revision_conflict' ||
        JSON.stringify(e.body.rejections ?? []).includes('campaign.run.open'))
    )
      open.result = 'sent';
    throw e;
  }
  act.made.session = opened.session.id;
  act.write(8, open, opened);
  if (
    opened.run !== s.number ||
    opened.session.campaign?.id !== campaign ||
    opened.session.campaign.run !== s.number
  )
    return supersede(act);
  const check = await ctx.bxapi.get<CampaignInfo>(root);
  if (
    check.open_run?.number !== s.number ||
    check.open_run?.key !== s.key ||
    check.open_run?.session_id !== opened.session.id
  )
    return supersede(act);
  return { session: opened.session, own: true };
}
export async function resume(act: Act<object>, session: SessionInfo) {
  const root = '/v1/sessions/' + session.id;
  let current = session;
  for (let n = 0; n < 3 && current.mode === 'returning'; n++) {
    if (n) await wait(1000);
    let c = act.find('resume');
    if (!c || c.result === 'refused') {
      c = call('resume', root + '/commands', { command_type: 'resume_adventure' });
      c.query = { expected_revision: current.revision, visibility: 'player' };
      act.calls.push(c);
    }
    if (c.result === 'answered') return c.answer as CommandOutcome;
    try {
      const answer = await act.run<CommandOutcome>(c);
      if (answer.accepted) {
        act.write(act.step, c, answer);
        return answer;
      }
      c.result = 'refused';
      act.write(act.step);
    } catch {
      /* Read the mode before another send. */
    }
    try {
      current = await act.ctx.bxapi.get<SessionInfo>(root);
    } catch {
      return;
    }
  }
}
async function begin(act: Visit, open: Call) {
  const { ctx, campaign, subject: s, table } = act;
  const { db, tables } = ctx;
  const { session, own } = await openRun(act, open);
  const resumed = await resume(act, session);
  const parts = await ctx.game.readParts(session.id).catch(() => undefined);
  if (parts && (parts.info.campaign?.id !== campaign || parts.info.campaign?.run !== s.number))
    return supersede(act);
  const info = parts?.info ?? session;
  const time = now(ctx.config.clock.now());
  db.transaction(() => {
    if (
      !s.entry ||
      !s.destination ||
      !campaign ||
      !s.key ||
      !s.number ||
      tables.game(table) ||
      tables.row(table)?.campaign_id !== campaign
    )
      throw changed();
    const file = db.get('SELECT * FROM campaign_adventures WHERE campaign_id=? AND key=?', campaign, s.key);
    if (!file) throw changed();
    const adventure = s.destination.listing.id;
    const prior = file.starts_over === 0 && file.sessions_json ? json<string[]>(file, 'sessions_json') : [];
    const record: GameRecord = {
      adventure_id: adventure,
      started_on: adventure,
      adventure_name: info.adventure_name,
      started_at: time,
      ended: info.ended,
      mode: info.mode,
      sessions: [...prior, session.id],
      ...(file.starts_over === 0 && file.door_marks_json
        ? { door_marks: json<NonNullable<GameRecord['door_marks']>>(file, 'door_marks_json') }
        : {}),
      ...(parts ? { progress: gameProgress(info.mode, parts.view, undefined, time) } : { missing: true }),
    };
    db.run(
      'INSERT INTO campaign_visits(campaign_id,run,key,session_id,entry_json) VALUES(?,?,?,?,?)',
      campaign,
      s.number,
      s.key,
      session.id,
      JSON.stringify(s.entry),
    );
    db.run(
      "UPDATE campaign_adventures SET state='opened',door_marks_json=CASE WHEN starts_over THEN NULL ELSE door_marks_json END,sessions_json=CASE WHEN starts_over THEN NULL ELSE sessions_json END,starts_over=0 WHERE campaign_id=? AND key=?",
      campaign,
      s.key,
    );
    db.run(
      'INSERT INTO table_sessions(table_id,session_id,created_at,campaign_id,run) VALUES(?,?,?,?,?)',
      table,
      session.id,
      time,
      campaign,
      s.number,
    );
    db.run(
      'UPDATE tables SET run=?,adventure_id=CASE WHEN refereed=0 THEN ? ELSE adventure_id END,next_table_id=NULL WHERE id=?',
      s.number,
      adventure,
      table,
    );
    tables.setGame(table, { sessionId: session.id, record });
    if (parts)
      copySeats(
        db,
        table,
        { sessionId: '', seatsJson: JSON.stringify(s.entry.seats) },
        session.id,
        parts.view,
        true,
      );
    else
      replaceSeats(
        db,
        table,
        session.id,
        s.entry.seats.seats.map((seat) => ({
          ...seat,
          user_id: seat.user_id && tables.roleOf(table, seat.user_id) ? seat.user_id : null,
        })),
      );
    tables.notePlayed(table, own ? act.user : null);
    const userId = own ? act.user : null;
    if (resumed && parts)
      ctx.feed.append(
        table,
        {
          userId,
          visibility: 'everyone',
          body: {
            kind: 'game',
            command_type: 'resume_adventure',
            session_id: session.id,
            adventure_name: parts.view.adventure_name,
            revision: resumed.revision,
            clock_rounds: parts.view.clock_rounds,
            start_hour: parts.view.start_hour ?? null,
            ...playerEvents(resumed.events, resumed.messages, ...partyTests(parts.view)),
          },
        },
        act.notices,
      );
    else
      ctx.feed.append(
        table,
        {
          userId,
          visibility: 'everyone',
          body: {
            kind: 'system',
            code: 'game_started',
            params: {
              visit: true,
              session_id: session.id,
              adventure_name: info.adventure_name,
              adventure_description: parts?.view.adventure_description ?? '',
            },
          },
        },
        act.notices,
      );
    db.run("UPDATE acts SET made_json='{}' WHERE id=?", act.id);
    act.end();
  });
  act.announce();
  await announce(ctx, table, parts);
}
async function execute(act: Visit, retry: boolean, live: LiveGame | null) {
  const { ctx, table } = act;
  try {
    if (!retry) await prepare(act, live);
    const closing = act.find('close') ?? act.find('undo');
    if (closing && act.step < 6) await closeVisit(act, closing, retry);
    const open = act.find('open');
    if (open) await begin(act, open);
    else await announce(ctx, table);
  } catch (e) {
    if (!ctx.db.get("SELECT 1 FROM acts WHERE id=? AND status='pending'", act.id)) throw e;
    const c = act.find('close') ?? act.find('undo');
    const open = act.find('open');
    const lost = e instanceof BxapiProblem && e.status === 404 && e.body.resource === 'campaign';
    const after = c?.result === 'answered';
    const uncertain =
      c?.result === 'sent' ||
      (after && ctx.tables.game(table) !== null) ||
      open?.result === 'sent' ||
      open?.result === 'answered' ||
      (after && open?.result === 'unsent');
    const problem = ctx.tables.isRefereed(table) ? refusal(e, '') : inGame(refusal(e, ''));
    ctx.db.transaction(() => {
      if (uncertain && !lost) {
        ctx.db.run(
          'UPDATE acts SET status=?,attempt=attempt+?,cause=?,calls_json=? WHERE id=?',
          retry ? 'failed' : 'pending',
          retry ? 1 : 0,
          e instanceof BxapiUnreachable && !e.maybeApplied ? 'no_reply' : problem.code,
          JSON.stringify(act.calls),
          act.id,
        );
      } else {
        if (open && (open.result === 'refused' || act.find('add')?.result === 'refused'))
          ctx.db.run(
            "UPDATE acts SET subject_json=json_set(subject_json,'$.cause_text',?) WHERE id=?",
            problem.message,
            act.id,
          );
        act.end(lost ? 'superseded' : after ? 'done' : 'refused', problem.code);
      }
    });
    if (after && ctx.tables.game(table) === null) await announce(ctx, table);
    else ctx.campaigns?.changed(table);
    throw uncertain && !lost ? busy() : problem;
  } finally {
    void ctx.campaigns?.cleanup.sweep();
  }
}
export async function visit(
  ctx: Context,
  table: string,
  live: LiveGame | null,
  who: Consent,
  kind: 'go_on' | 'carry_on' | 'undo' | 'visit',
  plan: Pick<Plan, 'destination' | 'version' | 'character_ids' | 'name' | 'seed'>,
  start: () => void,
) {
  const row = ctx.tables.row(table);
  if (!row?.campaign_id) throw changed();
  const campaign = str(row, 'campaign_id');
  const calls: Call[] = [];
  const s: Plan = { ...plan, seats: [], session: row.session_id ? str(row, 'session_id') : undefined };
  if (kind === 'visit') Object.assign(s, await entryFor(ctx, campaign));
  else if (kind === 'undo') {
    const visit = ctx.db.get(
      'SELECT entry_json FROM campaign_visits WHERE campaign_id=? AND run=?',
      campaign,
      row.run ?? null,
    );
    if (!visit?.entry_json) throw changed();
    s.entry = json<Entry>(visit, 'entry_json');
    s.seats = s.entry.seats.seats;
  } else {
    if (!live) throw changed();
    const record = ctx.tables.game(table)?.record;
    s.revision = live.revision;
    s.clock_rounds = live.view.clock_rounds;
    s.start_hour = live.view.start_hour;
    s.journal = live.view.journal;
    s.marks = record?.door_marks;
    s.sessions = record?.sessions;
    s.seats = await gameSeats(ctx, live);
    if (s.character_ids)
      s.seats = s.seats
        .filter((r) => r.waits)
        .map((r) => (s.character_ids?.includes(r.member_id) ? { ...r, waits: false, town: null } : r));
    if (!live.ended || s.character_ids)
      calls.push(call('save', '/v1/sessions/' + live.sessionId + '/saves', {}), call('restore'));
  }
  if (s.destination && !s.destination.stored?.key) calls.push(call('add'));
  if (calls.some((c) => c.kind === 'save'))
    calls.push(
      s.character_ids
        ? call('carry_on', '', { command_type: 'carry_on', character_ids: s.character_ids })
        : call('leave', '', { command_type: 'leave_adventure' }),
    );
  if (kind !== 'visit')
    calls.push(
      call(
        kind === 'undo' ? 'undo' : 'close',
        '/v1/campaigns/' + campaign + '/runs/' + String(row.run) + (kind === 'undo' ? '/abandon' : '/close'),
      ),
    );
  if (s.destination) calls.push(call('open'));
  const act = Act.start(ctx, table, who, kind, s, calls, s.destination);
  start();
  await execute(act, false, live);
}
export async function recoverVisit(ctx: Context, row: Row) {
  const act = Act.load<Plan>(ctx, row);
  ctx.db.run("UPDATE acts SET recovered=1,status='pending' WHERE id=?", act.id);
  await execute(act, true, null);
}
