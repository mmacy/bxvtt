import type {
  Adventure,
  CampaignInfo,
  CommandOutcome,
  OpenedRun,
  SaveInfo,
  SessionInfo,
} from '@bxvtt/shared/bxapi';
import { BxapiUnreachable, BxapiProblem, campaignReason, toApiError } from '../bxapi';
import type { Context } from '../context';
import { ApiError } from '../errors';
import { BUSY, NOT_OFFERED } from '../game-words';
import { gameProgress } from '../game/progress';
import { gameSeats, saveSeats } from './party';
import { leaveGame, announce } from './visits';
import { copySeats } from '../game/seats';
import { partyTests, playerEvents, type LiveGame, type SessionParts } from '../game/service';
import { newId, now } from '../ids';
import type { GameRecord } from '../tables';
import { departureReason, forgetPreview, type FileChoice } from './offers';
import { conversionGame, conversionRequest } from './conversion';
import { mapHash } from './maps';
import { describeRejection } from '@bxvtt/shared/text';
import { call, changed, finish, membership, perform, type Call, type Made } from './record';

export interface Approval {
  user: string;
  membershipId: string;
  authority:
    | { kind: 'referee' }
    | { kind: 'member' }
    | { kind: 'agreement'; id: string; version: string; people: string[] };
  stop?: boolean;
  character_ids?: string[];
  source: FileChoice;
  destination: FileChoice;
  version: string;
}

function handOffCodes(error: BxapiProblem): string[] {
  const reasons = error.body.rejections;
  if (error.code !== 'hand_off_refused' || !Array.isArray(reasons)) return [];
  return reasons.flatMap((r: unknown) =>
    r && typeof r === 'object' && 'code' in r && typeof r.code === 'string' ? [r.code] : [],
  );
}

const conflictText = new Map([
  ['state_invalid', "The game can't record this visit."],
  ['adventures_full', "The party's adventure list is full."],
  [
    'document_full',
    "The party's record is too large. Ask the server host to raise the game service's document size limit.",
  ],
  ['no_map', 'This party has no map.'],
  ['other_map', 'This adventure is on another map.'],
]);

export async function verify<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof BxapiUnreachable) throw error;
    throw new ApiError('campaign_busy', BUSY.campaign);
  }
}

export function refusal(error: unknown, adventure: string, reason?: string) {
  if (error instanceof BxapiUnreachable && error.maybeApplied)
    return new ApiError('bxapi_unavailable', 'The result is unknown.');
  if (error instanceof BxapiProblem) {
    if (error.code === 'campaign_conflict') {
      const reason = error.body.reason;
      if (typeof reason === 'string') {
        const text = conflictText.get(reason);
        if (text) return new ApiError(error.code, text, { reason });
      }
    }
    if (error.code === 'party_invalid') {
      const reasons = error.body.rejections;
      if (Array.isArray(reasons)) {
        for (const rejection of reasons) {
          const text = campaignReason([rejection]);
          if (text && text !== NOT_OFFERED) return new ApiError('campaign_refused', text);
        }
      }
      return new ApiError('campaign_refused', NOT_OFFERED);
    }
    if (error.code === 'hand_off_refused') {
      if (reason) return new ApiError(error.code, describeRejection({ code: reason, params: { adventure } }));
      if (
        handOffCodes(error).some((code) =>
          [
            'session.hand_off.still_playing',
            'session.start.party_fallen',
            'campaign.party.can_carry_on',
            'campaign.ruleset.field_fixed',
          ].includes(code),
        )
      )
        return new ApiError(error.code, NOT_OFFERED);
    }
    if (error.code === 'content_invalid')
      return new ApiError(error.code, campaignReason([{ code: 'session.start.placement_invalid' }]));
    if (
      ['validation_error', 'version_unsupported', 'character_invalid', 'adventure_read_only'].includes(
        error.code,
      )
    )
      return new ApiError('campaign_refused', NOT_OFFERED);
  }
  const problem = toApiError(error, { campaign: true });
  return problem instanceof ApiError ? problem : new ApiError('bxapi_error', NOT_OFFERED);
}

export function storeAdventure(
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
  const stop = approval.stop,
    ids = approval.character_ids;
  const records = await gameSeats(ctx, live);
  const entry = {
    party: live.view.party.map((m) => m.name),
    clock_rounds: live.view.clock_rounds,
    start_hour: live.view.start_hour,
    seats: { seats: records, left: [] },
  };
  const game = conversionGame(ctx, live);
  let firstNumber = 1;
  const request = () => ({ name, ...conversionRequest(game, destination, firstNumber) });
  const conversion = request();
  const { keep, map_adventure_id: map = null } = conversion;
  let nextNumber = keep === 'adventure' ? firstNumber + 1 : 1;
  const key = () => 'a' + nextNumber;
  const save = call('save', '/v1/sessions/' + sessionId + '/saves', {});
  const restore = call('restore');
  const departure = ids
    ? call('carry_on', '', { command_type: 'carry_on', character_ids: ids })
    : call('leave', '', { command_type: 'leave_adventure' });
  let convert = call('convert', '', conversion);
  let add = call('add', '', { key: key(), adventure_id: destination.bxapiId, published: true });
  const open = call('open', '', { key: key() });
  const calls = [
    save,
    restore,
    ...(live.ended && !ids ? [] : [departure]),
    convert,
    ...(stop ? [] : [add, open]),
  ];
  const subject = () =>
    JSON.stringify({
      destination: stop ? undefined : destination,
      character_ids: ids,
      keep,
      key: key(),
      map_adventure_id: map,
      entry,
      version: approval.version,
    });
  const made: Made = {};
  db.transaction(() => {
    if (
      membership(ctx, table, user) !== membershipId ||
      (!stop && destination.owner && !ctx.personalAdventures.owned(user, destination.listing.id))
    )
      throw changed();
    const inserted = db.run(
      `INSERT INTO acts(id,kind,table_id,asked_by,asked_as,authority,game_number,session_id,revision,adventure_id,subject_json,calls_json,made_json,step,status,created_at)
 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'{}',1,'pending',?)
 ON CONFLICT(table_id) WHERE status IN ('pending','failed') DO NOTHING`,
      id,
      ids ? 'carry_on' : 'go_on',
      table,
      user,
      membershipId,
      JSON.stringify(approval.authority),
      number,
      sessionId,
      live.revision,
      stop ? null : destination.listing.id,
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
  function note(update: { map: string | null } | { refusal: string }) {
    const previous = tables.game(table)?.record.conversion;
    const facts = {
      session: sessionId,
      ...(previous?.session === sessionId ? previous : {}),
      ...update,
    };
    db.run(
      "UPDATE tables SET game_json=json_set(game_json,'$.conversion',json(?)) WHERE id=? AND session_id=? AND game_number=?",
      JSON.stringify(facts),
      table,
      sessionId,
      number,
    );
    forgetPreview(live);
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
    if (!live.ended || ids) {
      left = await run<CommandOutcome>(departure);
      if (!left.accepted) {
        departure.result = 'refused';
        departure.code = left.rejections[0]?.code ?? 'campaign_refused';
        write(3);
        throw new ApiError('campaign_refused', departureReason(left.rejections[0]?.code ?? '', live.mode));
      }
      write(4, departure, { events: left.events, messages: left.messages, revision: left.revision });
    }
    let campaign: CampaignInfo;
    for (;;) {
      try {
        campaign = await run<CampaignInfo>(convert);
        break;
      } catch (error) {
        if (!(error instanceof BxapiProblem)) throw error;
        if (error.status === 404 && error.body.resource === 'adventure' && map) {
          ctx.campaigns?.maps.forget(map);
          throw changed();
        }
        const codes = handOffCodes(error);
        if (
          keep !== 'adventure' ||
          !codes.includes('session.hand_off.key_in_use') ||
          codes.includes('session.hand_off.reserved_id')
        )
          throw error;
        firstNumber++;
        nextNumber = firstNumber + 1;
        convert = call('convert', convert.path, request());
        calls.splice(stop ? calls.length : calls.indexOf(add), 0, convert);
        add.body = { ...add.body, key: key() };
        open.body = { key: key() };
        write(4);
      }
    }
    made.campaign = campaign.id;
    write(5, convert, campaign);
    const root = '/v1/campaigns/' + campaign.id;
    add.path = root + '/adventures';
    open.path = root + '/runs';
    let campaignMap = destination.map;
    if (keep === 'adventure') {
      const doc = await verify(ctx.bxapi.get<{ payload: Pick<Adventure, 'setting'> }>(root + '/document'));
      campaignMap = mapHash(doc.payload);
      if (campaignMap !== game.map)
        ctx.log.error({ table, act: id, campaign: campaign.id }, 'campaign map differs from the game');
      note({ map: campaignMap });
      await ctx.campaigns?.refresh(table, live, true);
    }
    const recordCampaign = (campaign: CampaignInfo, next: number) => {
      const kept = { last_run: campaign.last_run, run_count: campaign.run_count, setting: campaign.setting };
      db.run(
        `INSERT INTO campaigns(id,table_id,map_hash,map_adventure_id,kept_json,next_key,state)
 VALUES (?,?,?,?,?,?,'live')`,
        campaign.id,
        table,
        campaignMap,
        map,
        JSON.stringify(kept),
        next,
      );
      const last = campaign.last_run;
      if (keep === 'adventure') {
        if (
          !last ||
          campaign.run_count !== 1 ||
          last.key !== convert.body?.key ||
          last.session_id !== copy.id
        )
          throw changed();
        db.run(
          'INSERT INTO campaign_visits(campaign_id,run,key,session_id,outcome,closing_session) VALUES (?,?,?,?,?,?)',
          campaign.id,
          last.number,
          last.key,
          last.session_id,
          last.outcome,
          last.session_id,
        );
      } else if (last || campaign.run_count !== 0) throw changed();

      storeAdventure(
        ctx,
        campaign.id,
        last ? { ...source, map: campaignMap } : source,
        last?.key ?? null,
        live,
      );
    };
    if (stop) {
      db.transaction(() => {
        if (
          membership(ctx, table, user) !== membershipId ||
          !db.run(
            'UPDATE tables SET campaign_id=? WHERE id=? AND session_id=? AND game_number=? AND campaign_id IS NULL',
            campaign.id,
            table,
            sessionId,
            number,
          )
        )
          throw changed();
        recordCampaign(campaign, nextNumber);
        saveSeats(
          ctx,
          table,
          campaign.id,
          ids
            ? records
                .filter((r) => r.waits)
                .map((r) => (ids.includes(r.member_id) ? { ...r, waits: false, town: null } : r))
            : records,
        );
        if (left)
          ctx.feed.append(
            table,
            {
              userId: user,
              visibility: 'everyone',
              body: {
                kind: 'game',
                command_type: ids ? 'carry_on' : 'leave_adventure',
                session_id: sessionId,
                revision: live.revision,
                clock_rounds: live.view.clock_rounds,
                start_hour: live.view.start_hour ?? null,
                ...playerEvents(left.events, left.messages, ...partyTests(live.view)),
              },
            },
            notices,
          );
        leaveGame(ctx, table);
        db.run("UPDATE acts SET made_json=json_remove(made_json,'$.campaign') WHERE id=?", id);
        finish(ctx, id, 'done');
      });
      ctx.game.release(table);
      for (const send of notices) send();
      await announce(ctx, table).catch((err: unknown) =>
        ctx.log.warn({ err, table }, 'could not announce the party'),
      );
      return;
    }
    for (;;) {
      try {
        const added = await run(add);
        write(6, add, added);
        break;
      } catch (e) {
        if (
          e instanceof BxapiProblem &&
          e.status === 404 &&
          e.body.resource === 'adventure' &&
          destination.bxapiId
        ) {
          ctx.campaigns?.maps.forget(destination.bxapiId);
          throw changed();
        }
        if (!(e instanceof BxapiProblem && e.code === 'campaign_conflict' && e.body.reason === 'key_taken'))
          throw e;
        nextNumber++;
        add = call('add', add.path, { ...add.body, key: key() });
        calls.splice(calls.indexOf(open), 0, add);
        write(5);
      }
    }
    const current = await verify(ctx.bxapi.get<CampaignInfo>(root));
    open.body = { key: key(), expected_revision: current.revision };
    write(6);
    const opened = await run<OpenedRun>(open);
    const session = opened.session;
    made.session = session.id;
    write(7, open, { session: session.id, run: opened.run });
    try {
      parts = await ctx.game.readParts(session.id);
    } catch {
      throw new ApiError('campaign_busy', BUSY.campaign);
    }
    const { info, view } = parts;
    if (info.campaign?.id !== campaign.id || info.campaign.run !== opened.run || info.id !== session.id)
      throw changed();
    write(8);
    const committed = db.transaction(() => {
      if (
        !db.run(
          `UPDATE tables SET campaign_id=?,run=?,adventure_id=?,next_table_id=NULL
 WHERE id=? AND game_number=? AND session_id=? AND campaign_id IS NULL`,
          campaign.id,
          opened.run,
          destination.listing.id,
          table,
          number,
          sessionId,
        )
      ) {
        finish(ctx, id, 'superseded', 'revision_conflict');
        return false;
      }
      if (membership(ctx, table, user) !== membershipId) throw changed();
      recordCampaign(campaign, nextNumber + 1);
      db.run(
        'INSERT INTO campaign_visits(campaign_id,run,key,session_id,entry_json) VALUES (?,?,?,?,?)',
        campaign.id,
        opened.run,
        key(),
        info.id,
        JSON.stringify(entry),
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
      tables.setGame(table, { sessionId: info.id, record });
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
              visit: true,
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
    const codes = error instanceof BxapiProblem ? handOffCodes(error) : [];
    const reserved = 'session.hand_off.reserved_id';
    const reason = codes.includes(reserved)
      ? reserved
      : codes.find((code) =>
          [
            'campaign.game.inconsistent',
            'campaign.game.in_campaign',
            'campaign.game.earlier_runs',
            'session.start.setting_invalid',
          ].includes(code),
        );
    const problem = refusal(error, live.view.adventure_name, reason);
    const cause = error instanceof BxapiProblem ? error.code : problem.code;
    if (db.get("SELECT 1 FROM acts WHERE id=? AND status='pending'", id))
      db.transaction(() => {
        if (keep === 'adventure' && reason && reason !== reserved) note({ refusal: reason });
        finish(ctx, id, 'refused', cause);
      });
    const link =
      error instanceof BxapiProblem && error.code === 'session_in_campaign'
        ? { relation: error.body.relation, campaign_id: error.body.campaign_id }
        : {};
    ctx.log.error({ table, act: id, campaign: made.campaign, cause, ...link }, 'party could not go on');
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
