import type { CampaignInfo, PageSessionInfo, SessionInfo } from '@bxvtt/shared/bxapi';
import { BxapiProblem } from '../bxapi';
import type { Context } from '../context';
import { json, str } from '../db';
import { now } from '../ids';
import { free } from './party';
import { KeyedMutex } from '../util';
import { KEY_LIFETIME, send, type Call, type Made } from './record';

function missing(error: unknown) {
  return error instanceof BxapiProblem && error.status === 404;
}
async function remove(ctx: Context, path: string) {
  try {
    await ctx.bxapi.request('DELETE', path);
  } catch (e) {
    if (!missing(e)) throw e;
  }
}

async function deleteCampaign(ctx: Context, table: string, id: string) {
  const inUse = (session: string) =>
    ctx.db.get(
      `SELECT 1 FROM tables WHERE session_id=?
       UNION ALL SELECT 1 FROM acts WHERE status IN ('pending','failed')
       AND ? IN (made_json->>'copy', made_json->>'session') LIMIT 1`,
      session,
      session,
    );
  const sessions = async () => {
    const ids = new Set<string>();
    for (let offset = 0; ;) {
      const page = await ctx.bxapi.get<PageSessionInfo>('/v1/sessions', { campaign_id: id, offset });
      for (const session of page.items) ids.add(session.id);
      offset += page.items.length;
      if (offset >= page.total || !page.items.length) break;
    }
    for (const session of ids) {
      if (inUse(session)) continue;
      if (!(await ctx.janitor.mayDelete(table, session))) return false;
      if (inUse(session)) continue;
      await remove(ctx, '/v1/sessions/' + session);
    }
    return true;
  };
  if (!(await sessions())) return false;
  await remove(ctx, '/v1/campaigns/' + id);
  const descendants = ctx.db.transaction(() => {
    ctx.db.run('UPDATE campaigns SET lost=1 WHERE id=?', id);
    return free(ctx, id);
  });
  for (const t of descendants) ctx.campaigns?.changed(t);
  return sessions();
}

async function learnCampaign(ctx: Context, id: string, copy: string, c: Call): Promise<string | undefined> {
  try {
    const info = await ctx.bxapi.get<SessionInfo>('/v1/sessions/' + copy);
    if (info.promoted_to !== null) return info.promoted_to;
  } catch (error) {
    if (missing(error)) return;
    throw error;
  }
  return repeatConversion(ctx, id, c);
}

async function repeatConversion(ctx: Context, id: string, c: Call): Promise<string | undefined> {
  try {
    return (await send<CampaignInfo>(ctx, c, false)).id;
  } catch (error) {
    if (!(error instanceof BxapiProblem)) throw error;
    const { status, code, body } = error;
    if (status === 404 && body.resource === 'session') return;
    if (status === 404 && body.resource === 'adventure' && c.body?.map_adventure_id) {
      const request = { ...c.body };
      delete request.map_adventure_id;
      return repeatConversion(ctx, id, { ...c, body: request });
    }
    if (status === 422 || code === 'version_unsupported') {
      ctx.log.error({ act: id, code }, 'bxapi refused the conversion during cleanup');
      return;
    }
    if (code === 'hand_off_refused') return;
    if (code !== 'session_in_campaign' || typeof body.campaign_id !== 'string') throw error;
    if (body.relation === 'promoted') return body.campaign_id;
    ctx.log.error(
      { act: id, campaign: body.campaign_id, relation: body.relation },
      'campaign belongs to another game',
    );
  }
}

async function clean(ctx: Context, id: string) {
  const { db } = ctx;
  const row = db.get(
    'SELECT l.*,a.table_id,a.session_id FROM leftovers l JOIN acts a ON a.id=l.act_id WHERE l.act_id=?',
    id,
  );
  if (!row) return;
  const table = str(row, 'table_id');
  const calls = json<Call[]>(row, 'calls_json');
  const made = json<Made>(row, 'made_json');
  let map = row.map_adventure_id ?? null;
  const save = () =>
    db.run(
      'UPDATE leftovers SET map_adventure_id=?,calls_json=?,made_json=? WHERE act_id=?',
      map,
      JSON.stringify(calls),
      JSON.stringify(made),
      id,
    );
  async function deleteSave() {
    if (!made.save) return;
    await remove(ctx, '/v1/saves/' + made.save);
    delete made.save;
    save();
  }
  for (const c of calls) {
    if (c.result !== 'sent' || c.firstSend === undefined) continue;
    if (c.kind === 'save' || c.kind === 'restore') {
      if (c.kind === 'restore') await deleteSave();
      if (ctx.config.clock.now() >= c.firstSend + KEY_LIFETIME) {
        ctx.log.error(
          {
            act: id,
            table,
            session: row.session_id,
            call: c.kind,
            path: c.path,
            firstSend: c.firstSend,
            possible: c.kind === 'save' ? 'save' : 'session',
          },
          'bxapi may still have a save or restored session',
        );
      } else {
        try {
          made[c.kind === 'save' ? 'save' : 'copy'] = (await send<{ id: string }>(ctx, c)).id;
        } catch (e) {
          if (!missing(e)) throw e;
        }
      }
    } else if (c.kind === 'convert') {
      if (!made.copy) throw Error('Missing copy for a pending conversion');
      const campaign = await learnCampaign(ctx, id, made.copy, c);
      if (campaign) made.campaign = campaign;
      map = null;
    }
    c.result = 'answered';
    save();
  }
  if (made.copy) {
    const path = '/v1/sessions/' + made.copy;
    await remove(ctx, path);
    try {
      await ctx.bxapi.get(path);
      return;
    } catch (e) {
      if (!missing(e)) throw e;
    }
    delete made.copy;
    save();
  }
  if (made.campaign) {
    if (db.get('SELECT 1 FROM campaigns WHERE id=?', made.campaign)) return;
    if (!(await deleteCampaign(ctx, table, made.campaign))) return;
    delete made.campaign;
    delete made.session;
    save();
  }
  await deleteSave();
  db.run('DELETE FROM leftovers WHERE act_id=?', id);
}

export class CampaignCleanup {
  private readonly mutex = new KeyedMutex();
  constructor(private readonly ctx: Context) {}
  sweep() {
    const ctx = this.ctx;
    return this.mutex.run('cleanup', async () => {
      for (const row of ctx.db.all('SELECT act_id FROM leftovers')) {
        const act = str(row, 'act_id');
        try {
          await clean(ctx, act);
        } catch (err) {
          ctx.log.warn({ act, err }, 'campaign cleanup waits for the next sweep');
        }
      }
      ctx.db.run(
        `UPDATE campaigns SET state='deleting' WHERE state='live' AND NOT EXISTS(SELECT 1 FROM tables WHERE campaign_id=campaigns.id) AND NOT EXISTS(SELECT 1 FROM saves s JOIN campaign_visits v ON v.campaign_id=s.campaign_id AND v.run=s.run WHERE s.campaign_id=campaigns.id AND v.outcome IS NULL AND campaigns.lost=0)`,
      );
      for (const row of ctx.db.all("SELECT id,table_id FROM campaigns WHERE state='deleting'")) {
        const id = str(row, 'id');
        try {
          if (await deleteCampaign(ctx, str(row, 'table_id'), id)) {
            ctx.db.run('DELETE FROM campaigns WHERE id=?', id);
          }
        } catch (err) {
          ctx.log.warn({ campaign: id, err }, 'campaign deletion waits for the next sweep');
        }
      }
      ctx.db.run(
        'DELETE FROM acts WHERE ended_at<=? AND id NOT IN (SELECT act_id FROM leftovers) AND id NOT IN (SELECT reserved_by FROM campaign_adventures WHERE reserved_by IS NOT NULL)',
        now(ctx.config.clock.now() - 30 * 86400000),
      );
    });
  }
}
