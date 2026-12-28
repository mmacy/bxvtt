import { setTimeout as wait } from 'node:timers/promises';
import type { Context } from '../context';
import { BxapiProblem, BxapiUnreachable } from '../bxapi';
import { ApiError } from '../errors';
import { BUSY, CHANGED_BEFORE } from '../game-words';
import { newId, now } from '../ids';
import { str } from '../db';

export const KEY_LIFETIME = 23 * 60 * 60 * 1000;
export interface Call {
  kind: 'save' | 'restore' | 'leave' | 'convert' | 'add' | 'open' | 'close' | 'undo' | 'resume' | 'carry_on';
  method: 'POST';
  path: string;
  body?: Record<string, unknown>;
  query?: Record<string, number | string>;
  key: string;
  firstSend?: number;
  result: 'unsent' | 'sent' | 'answered' | 'refused';
  answer?: unknown;
  code?: string;
}
export interface Made {
  save?: string;
  copy?: string;
  campaign?: string;
  session?: string;
}
export function call(kind: Call['kind'], path = '', body?: Call['body']): Call {
  return { kind, path, body, method: 'POST', key: newId('call'), result: 'unsent' };
}
export function changed(): ApiError {
  return new ApiError('revision_conflict', CHANGED_BEFORE);
}
export function unresolved(ctx: Context, table: string) {
  return ctx.db.get("SELECT * FROM acts WHERE table_id=? AND status IN ('pending','failed')", table);
}
export function requireIdle(ctx: Context, table: string) {
  if (unresolved(ctx, table)) throw new ApiError('campaign_busy', BUSY.campaign);
}
export function membership(ctx: Context, table: string, user: string) {
  const row = ctx.db.get('SELECT membership_id FROM members WHERE table_id=? AND user_id=?', table, user);
  return row && str(row, 'membership_id');
}

export function finish(
  ctx: Context,
  id: string,
  status: 'done' | 'refused' | 'cancelled' | 'superseded',
  cause: string | null = null,
) {
  const { db } = ctx;
  db.run(
    `UPDATE acts SET status=?,cause=?,ended_at=?,recovered=?,step=CASE WHEN ?='done' THEN 9 ELSE step END
 WHERE id=? AND status IN ('pending','failed')`,
    status,
    cause,
    now(ctx.config.clock.now()),
    status === 'cancelled' ? 1 : 0,
    status,
    id,
  );
  db.run(
    `INSERT INTO leftovers(act_id,map_adventure_id,calls_json,made_json)
 SELECT id,(SELECT value->>'$.body.map_adventure_id' FROM json_each(calls_json)
 WHERE value->>'kind'='convert' AND value->>'result'='sent'),calls_json,made_json FROM acts WHERE id=? AND
 (made_json <> '{}' OR EXISTS(SELECT 1 FROM json_each(calls_json) WHERE value->>'result'='sent' AND value->>'kind' IN ('save','restore','convert')))`,
    id,
  );
}

export function recover(ctx: Context) {
  ctx.db.transaction(() => {
    for (const row of ctx.db.all(
      "SELECT id FROM acts WHERE status='pending' AND NOT EXISTS (SELECT 1 FROM json_each(calls_json) WHERE value->>'kind' IN ('close','open','undo') AND value->>'result' IN ('sent','answered') AND acts.campaign_id IS NOT NULL)",
    )) {
      finish(ctx, str(row, 'id'), 'cancelled', 'restart');
    }
    ctx.db.run(
      'DELETE FROM tables WHERE session_id IS NULL AND game_number=0 AND id IN (SELECT destination FROM games_from_saves)',
    );
    ctx.db.run("UPDATE acts SET status='failed',attempt=attempt+1 WHERE status='pending' AND recovered=1");
  });
}

const busy = new Set([
  'rate_limited',
  'idempotency_key_in_progress',
  'campaign_busy',
  'session_busy',
  'database_busy',
]);
export function classify(error: unknown) {
  if (
    !(error instanceof BxapiProblem) ||
    error.code === 'unknown' ||
    error.code === 'idempotency_key_interrupted'
  )
    return 'unknown';
  if (busy.has(error.code)) return 'busy';
  return error.status < 500 || error.status === 507 ? 'refused' : 'unknown';
}
export function send<T>(ctx: Context, c: Call, keyed = true) {
  return ctx.bxapi.request<T>(c.method, c.path, {
    body: c.body,
    query: c.query,
    idempotencyKey: keyed && c.kind !== 'close' && c.kind !== 'undo' ? c.key : undefined,
  });
}

/** Record the send before crossing the process boundary. The caller decides how to settle an unknown result. */
export async function perform<T>(ctx: Context, id: string, calls: Call[], c: Call): Promise<T> {
  const save = () => ctx.db.run('UPDATE acts SET calls_json=? WHERE id=?', JSON.stringify(calls), id);
  const previousSend = c.result === 'sent';
  c.result = 'sent';
  c.firstSend ??= ctx.config.clock.now();
  save();
  let inProgress = false;
  for (let n = 0; ; n++) {
    try {
      return await send<T>(ctx, c);
    } catch (error) {
      const result = classify(error);
      if (result === 'unknown' && error instanceof BxapiProblem) {
        c.code = error.code;
        save();
      }
      if (result === 'unknown')
        throw error instanceof BxapiUnreachable ? error : new BxapiUnreachable('unknown', true);
      if (error instanceof BxapiProblem && error.code === 'idempotency_key_in_progress') inProgress = true;
      if (result === 'busy' && error instanceof BxapiProblem && n < 3) {
        const delay = (error.retryAfter ?? 1) * 1000;
        if (ctx.config.clock.now() + delay < c.firstSend + KEY_LIFETIME) {
          await wait(delay);
          if (ctx.config.clock.now() < c.firstSend + KEY_LIFETIME) continue;
        }
      }
      if (result !== 'busy' || (!inProgress && !previousSend)) c.result = 'refused';
      c.code = error instanceof BxapiProblem ? error.code : 'unknown';
      save();
      if (result === 'busy') throw new ApiError('campaign_busy', BUSY.campaign);
      throw error;
    }
  }
}
