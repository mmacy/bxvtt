import type { CampaignInfo, CommandOutcome, OpenedRun, SaveInfo, SessionInfo } from '@bxvtt/shared/bxapi';
import { BxapiProblem, campaignReason, toApiError } from '../bxapi';
import type { Context } from '../context';
import { ApiError } from '../errors';
import { BUSY, NOT_OFFERED } from '../game-words';
import { gameProgress } from '../game/progress';
import { copySeats, snapshotSeats } from '../game/seats';
import { partyTests, playerEvents, type LiveGame, type SessionParts } from '../game/service';
import { newId, now } from '../ids';
import type { GameRecord } from '../tables';
import type { FileChoice } from './offers';
import { call, changed, finish, membership, perform, type Call, type Made } from './record';

interface Approval {
  user: string;
  membershipId: string;
  authority: { kind: 'member' } | { kind: 'agreement'; id: string; version: string; people: string[] };
  source: FileChoice;
  destination: FileChoice;
  version: string;
}

function refusal(error: unknown) {
  if (error instanceof BxapiProblem) {
    if (error.code === 'content_invalid')
      return new ApiError(error.code, campaignReason([{ code: 'session.start.placement_invalid' }]));
    if (
      [
        'validation_error',
        'party_invalid',
        'version_unsupported',
        'character_invalid',
        'adventure_read_only',
      ].includes(error.code)
    )
      return new ApiError('campaign_refused', NOT_OFFERED);
  }
  const problem = toApiError(error, { campaign: true });
  return problem instanceof ApiError ? problem : new ApiError('bxapi_error', NOT_OFFERED);
}

function storeAdventure(
  ctx: Context,
  campaign: string,
  file: FileChoice,
  key: string | null,
  previous?: LiveGame,
) {
  const record = previous && ctx.tables.game(previous.tableId)?.record;
  ctx.db.run(
    `INSERT INTO campaign_adventures
 (campaign_id,adventure_id,key,bxapi_id,document_version,state,listing_json,added_by_json,starts_over,journal_json,door_marks_json,sessions_json,map_hash)
 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    campaign,
    file.listing.id,
    key,
    file.bxapiId,
    file.listing.document_version,
    key ? 'opened' : null,
    JSON.stringify(file.listing),
    JSON.stringify(file.addedBy),
    key ? 0 : 1,
    previous ? JSON.stringify(previous.view.journal) : null,
    JSON.stringify(record?.door_marks ?? []),
    JSON.stringify(record?.sessions ?? []),
    file.map,
  );
}

/** The caller holds the table lock until the new game and its story commit together. */
export async function goOn(ctx: Context, live: LiveGame, approval: Approval, onStart: () => void) {
  const { tableId: table, sessionId, number } = live;
  const { user, membershipId, source, destination } = approval;
  const { db, tables } = ctx;
  const id = newId('act');
  const time = () => now(ctx.config.clock.now());
  const name = Array.from(id + ' ' + tables.detail(table, 'player').name)
    .slice(0, 200)
    .join('');
  const entry = {
    party: live.view.party.map((m) => m.name),
    clock_rounds: live.view.clock_rounds,
    start_hour: live.view.start_hour,
    seats: JSON.parse(snapshotSeats(db, table, sessionId)) as unknown,
  };
  let map = destination.map
    ? source.map === destination.map
      ? (source.bxapiId ?? destination.bxapiId)
      : destination.bxapiId
    : null;
  let keyNumber = 1;
  const key = () => 'a' + keyNumber;
  const save = call('save', '/v1/sessions/' + sessionId + '/saves', {});
  const restore = call('restore');
  const departure = call('leave', '', { command_type: 'leave_adventure' });
  let convert = call('convert', '', { name, ...(map ? { map_adventure_id: map } : {}) });
  let add = call('add', '', { key: key(), adventure_id: destination.bxapiId, published: true });
  const open = call('open', '', { key: key() });
  const calls = [save, restore, ...(live.ended ? [] : [departure]), convert, add, open];
  const subject = () =>
    JSON.stringify({ destination, key: key(), map_adventure_id: map, entry, version: approval.version });
  const made: Made = {};
  db.transaction(() => {
    if (
      membership(ctx, table, user) !== membershipId ||
      (destination.owner && !ctx.personalAdventures.owned(user, destination.listing.id))
    )
      throw changed();
    const inserted = db.run(
      `INSERT INTO acts(id,kind,table_id,asked_by,asked_as,authority,game_number,session_id,revision,adventure_id,subject_json,calls_json,made_json,step,status,created_at)
 VALUES (?,'go_on',?,?,?,?,?,?,?,?,?,?,'{}',1,'pending',?)
 ON CONFLICT(table_id) WHERE status IN ('pending','failed') DO NOTHING`,
      id,
      table,
      user,
      membershipId,
      JSON.stringify(approval.authority),
      number,
      sessionId,
      live.revision,
      destination.listing.id,
      subject(),
      JSON.stringify(calls),
      time(),
    );
    if (!inserted) throw changed();
  });
  function write(step: number, c?: Call, answer?: unknown) {
    if (c) {
      c.result = 'answered';
      c.answer = answer;
    }
    db.run(
      'UPDATE acts SET step=?,calls_json=?,made_json=?,subject_json=? WHERE id=?',
      step,
      JSON.stringify(calls),
      JSON.stringify(made),
      subject(),
      id,
    );
  }
  const run = <T>(c: Call) => perform<T>(ctx, id, calls, c);
  const notices: Array<() => void> = [];
  let parts: SessionParts;
  try {
    onStart();
    const saved = await run<SaveInfo>(save);
    made.save = saved.id;
    restore.path = '/v1/saves/' + saved.id + '/restore';
    write(2, save, { id: saved.id });
    const copy = await run<SessionInfo>(restore);
    made.copy = copy.id;
    const path = '/v1/sessions/' + copy.id;
    departure.path = path + '/commands';
    departure.query = { expected_revision: copy.revision, visibility: 'player' };
    convert.path = path + '/campaign';
    write(3, restore, { id: copy.id, revision: copy.revision });
    let left: CommandOutcome | undefined;
    if (!live.ended) {
      left = await run<CommandOutcome>(departure);
      if (!left.accepted) {
        departure.result = 'refused';
        departure.code = left.rejections[0]?.code ?? 'campaign_refused';
        write(3);
        throw new ApiError('campaign_refused', campaignReason(left.rejections));
      }
      write(4, departure, { events: left.events, messages: left.messages, revision: left.revision });
    }
    let campaign: CampaignInfo;
    try {
      campaign = await run<CampaignInfo>(convert);
    } catch (e) {
      if (!(
        e instanceof BxapiProblem &&
        e.status === 404 &&
        e.body.resource === 'adventure' &&
        map &&
        map !== destination.bxapiId
      ))
        throw e;
      map = destination.bxapiId;
      convert = call('convert', convert.path, { name, map_adventure_id: map });
      calls.splice(calls.indexOf(add), 0, convert);
      write(4);
      campaign = await run<CampaignInfo>(convert);
    }
    made.campaign = campaign.id;
    const root = '/v1/campaigns/' + campaign.id;
    add.path = root + '/adventures';
    open.path = root + '/runs';
    write(5, convert, campaign);
    for (;;) {
      try {
        const added = await run(add);
        write(6, add, added);
        break;
      } catch (e) {
        if (
          !(e instanceof BxapiProblem && e.code === 'campaign_conflict' && e.body.reason === 'key_taken') ||
          keyNumber >= 100
        )
          throw e;
        keyNumber++;
        add = call('add', add.path, { ...add.body, key: key() });
        calls.splice(calls.indexOf(open), 0, add);
        write(5);
      }
    }
    const current = await ctx.bxapi.get<CampaignInfo>(root);
    open.body = { key: key(), expected_revision: current.revision };
    write(6);
    const opened = await run<OpenedRun>(open);
    const session = opened.session;
    made.session = session.id;
    write(7, open, { session: session.id, run: opened.run });
    try {
      parts = await ctx.game.readParts(session.id);
    } catch {
      throw new ApiError('session_busy', BUSY.game);
    }
    const { info, view } = parts;
    if (info.campaign?.id !== campaign.id || info.campaign.run !== opened.run || info.id !== session.id)
      throw changed();
    write(8);
    const committed = db.transaction(() => {
      if (
        !db.run(
          `UPDATE tables SET campaign_id=?,run=?,adventure_id=?,name=?,next_table_id=NULL
 WHERE id=? AND game_number=? AND session_id=? AND campaign_id IS NULL`,
          campaign.id,
          opened.run,
          destination.listing.id,
          info.adventure_name,
          table,
          number,
          sessionId,
        )
      ) {
        finish(ctx, id, 'superseded', 'revision_conflict');
        return false;
      }
      if (membership(ctx, table, user) !== membershipId) throw changed();
      const kept = { last_run: campaign.last_run, run_count: campaign.run_count, setting: campaign.setting };
      db.run(
        `INSERT INTO campaigns(id,table_id,map_hash,map_adventure_id,kept_json,next_key,state)
 VALUES (?,?,?,?,?,?,'live')`,
        campaign.id,
        table,
        destination.map,
        map,
        JSON.stringify(kept),
        keyNumber + 1,
      );
      db.run(
        'INSERT INTO campaign_visits(campaign_id,run,key,session_id,entry_json) VALUES (?,?,?,?,?)',
        campaign.id,
        opened.run,
        key(),
        info.id,
        JSON.stringify(entry),
      );
      storeAdventure(
        ctx,
        campaign.id,
        source,
        campaign.run_count ? (campaign.last_run?.key ?? null) : null,
        live,
      );
      storeAdventure(ctx, campaign.id, destination, key());
      db.run(
        'INSERT INTO table_sessions(table_id,session_id,created_at,campaign_id,run) VALUES (?,?,?,?,?)',
        table,
        info.id,
        time(),
        info.campaign?.id ?? null,
        opened.run,
      );
      copySeats(db, table, { sessionId, seatsJson: null }, info.id, view, true);
      const record: GameRecord = {
        sessions: [info.id],
        adventure_id: destination.listing.id,
        started_on: destination.listing.id,
        adventure_name: info.adventure_name,
        started_at: time(),
        mode: info.mode,
        ended: info.ended,
        progress: gameProgress(info.mode, view, undefined, time()),
      };
      db.run(
        'UPDATE tables SET session_id=?,game_json=?,game_number=game_number+1 WHERE id=?',
        info.id,
        JSON.stringify(record),
        table,
      );
      tables.notePlayed(table, user);
      if (left) {
        const events = playerEvents(left.events, left.messages, ...partyTests(live.view));
        ctx.feed.append(
          table,
          {
            userId: user,
            visibility: 'everyone',
            body: {
              kind: 'game',
              command_type: 'leave_adventure',
              session_id: sessionId,
              revision: live.revision,
              clock_rounds: live.view.clock_rounds,
              start_hour: live.view.start_hour ?? null,
              ...events,
            },
          },
          notices,
        );
      }
      ctx.feed.append(
        table,
        {
          userId: user,
          visibility: 'everyone',
          body: {
            kind: 'system',
            code: 'game_started',
            params: {
              session_id: info.id,
              adventure_name: info.adventure_name,
              adventure_description: view.adventure_description,
            },
          },
        },
        notices,
      );
      for (const name of ['declarations', 'tactical_declarations', 'previous_declarations'])
        db.run('DELETE FROM ' + name + ' WHERE table_id=?', table);
      db.run(
        "INSERT OR IGNORE INTO bxapi_garbage(kind,id,added_at) SELECT 'save',id,? FROM saves WHERE table_id=? AND autosave=1",
        time(),
        table,
      );
      db.run('DELETE FROM saves WHERE table_id=? AND autosave=1', table);
      db.run("UPDATE acts SET made_json=json_remove(made_json,'$.campaign','$.session') WHERE id=?", id);
      finish(ctx, id, 'done');
      return true;
    });
    if (!committed) throw changed();
  } catch (error) {
    const problem = refusal(error);
    const cause = error instanceof BxapiProblem ? error.code : problem.code;
    if (db.get("SELECT 1 FROM acts WHERE id=? AND status='pending'", id))
      db.transaction(() => finish(ctx, id, 'refused', cause));
    ctx.log.error({ table, act: id, campaign: made.campaign, cause }, 'party could not go on');
    throw problem;
  } finally {
    void ctx.campaigns?.cleanup
      .sweep()
      .catch((err: unknown) => ctx.log.warn({ err }, 'campaign cleanup failed'));
  }
  try {
    ctx.game.battle.forgetTable(table);
    ctx.game.tactical.forgetTable(table);
    ctx.game.hold(table, parts.info.id, tables.gameNumber(table), parts);
    for (const send of notices) send();
    ctx.game.announceStart(table, parts.info.adventure_name);
    await ctx.janitor.retireSessionsLocked(table);
    await ctx.game.pushStateLocked(table);
    tables.broadcastTable(table);
    await ctx.game.battle.pushLocked(table);
    await ctx.game.tactical.pushLocked(table);
  } catch (err) {
    ctx.log.error({ err, table, act: id }, 'could not announce the visit');
  }
}
