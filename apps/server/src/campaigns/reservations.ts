import type { CampaignAdventureInfo, PageCampaignAdventureInfo } from '@bxvtt/shared/bxapi';
import type { Context } from '../context';
import { BxapiProblem } from '../bxapi';
import { ApiError } from '../errors';
import { BUSY } from '../game-words';
import { json, str, type Row } from '../db';
import { call, changed, KEY_LIFETIME, perform, type Call } from './record';
import type { Act } from './act';
import type { FileChoice } from './offers';

export function listEntries(ctx: Context, campaign: string) {
  return ctx.bxapi
    .get<PageCampaignAdventureInfo>('/v1/campaigns/' + campaign + '/adventures', { limit: 100 })
    .then((list) => list.items);
}
function release(ctx: Context, id: string) {
  ctx.db.run('DELETE FROM campaign_adventures WHERE reserved_by=? AND starts_over=0', id);
  ctx.db.run('UPDATE campaign_adventures SET state=NULL,key=NULL,reserved_by=NULL WHERE reserved_by=?', id);
}
function accept(ctx: Context, id: string, entry: CampaignAdventureInfo) {
  ctx.db.run(
    "UPDATE campaign_adventures SET state='added',reserved_by=NULL,published=? WHERE reserved_by=? AND key=?",
    entry.published ? 1 : 0,
    id,
    entry.key,
  );
}
export function reconcileReservation(ctx: Context, row: Row, entries: CampaignAdventureInfo[]) {
  const id = str(row, 'reserved_by');
  const found = entries.find((e) => e.key === row.key && e.adventure_id === row.bxapi_id);
  if (found) {
    accept(ctx, id, found);
    return;
  }
  const calls = json<Call[]>(ctx.db.get('SELECT calls_json FROM acts WHERE id=?', id) ?? {}, 'calls_json');
  const add = calls.findLast((c) => c.kind === 'add');
  if (
    !add ||
    add.result === 'unsent' ||
    add.result === 'refused' ||
    add.firstSend === undefined ||
    ctx.config.clock.now() >= add.firstSend + KEY_LIFETIME
  ) {
    release(ctx, id);
    return;
  }
  return { id, calls, add };
}
export async function settle(ctx: Context, campaign: string, file: string) {
  const row = ctx.db.get(
    "SELECT * FROM campaign_adventures WHERE campaign_id=? AND adventure_id=? AND state='reserved'",
    campaign,
    file,
  );
  if (!row) return;
  const pending = reconcileReservation(ctx, row, await listEntries(ctx, campaign));
  if (!pending) return;
  const { id, calls, add } = pending;
  try {
    const entry = await perform<CampaignAdventureInfo>(ctx, id, calls, add);
    accept(ctx, id, entry);
  } catch (e) {
    if (add.result === 'refused' && e instanceof BxapiProblem && e.body.reason !== 'key_taken') {
      release(ctx, id);
      return;
    }
    add.result = 'sent';
    ctx.db.run('UPDATE acts SET calls_json=? WHERE id=?', JSON.stringify(calls), id);
    throw new ApiError('campaign_busy', BUSY.campaign);
  }
}
export async function addDestination(act: Act<object>, file: FileChoice) {
  const { ctx, campaign, id } = act;
  let add = act.find('add');
  if (!add) return file.stored?.key;
  if (!campaign || !file.bxapiId) throw changed();
  for (;;) {
    const c = add;
    ctx.db.transaction(() => {
      const key = 'a' + Number(ctx.db.get('SELECT next_key FROM campaigns WHERE id=?', campaign)?.next_key);
      ctx.db.run('UPDATE campaigns SET next_key=next_key+1 WHERE id=?', campaign);
      if (
        !ctx.db.run(
          `INSERT INTO campaign_adventures(campaign_id,adventure_id,key,bxapi_id,document_version,state,listing_json,added_by_json,starts_over,map_hash,reserved_by)
 VALUES(?,?,?,?,?,'reserved',?,?,0,?,?) ON CONFLICT(campaign_id,adventure_id) DO UPDATE SET key=excluded.key,state='reserved',reserved_by=excluded.reserved_by WHERE state IS NULL`,
          campaign,
          file.listing.id,
          key,
          file.bxapiId,
          file.listing.document_version,
          JSON.stringify(file.listing),
          JSON.stringify(file.addedBy),
          file.map,
          id,
        )
      )
        throw changed();
      c.path = '/v1/campaigns/' + campaign + '/adventures';
      c.body = { published: true, ...c.body, key, adventure_id: file.bxapiId };
      act.write(act.step);
    });
    try {
      const added = await act.run<CampaignAdventureInfo>(c);
      ctx.db.transaction(() => {
        accept(ctx, id, added);
        act.write(act.step, c, added);
      });
      return added.key;
    } catch (e) {
      if (c.result === 'refused') release(ctx, id);
      if (e instanceof BxapiProblem && e.status === 404 && e.body.resource === 'adventure') {
        ctx.campaigns?.maps.forget(file.bxapiId);
        throw changed();
      }
      if (!(e instanceof BxapiProblem && e.body.reason === 'key_taken')) throw e;
      add = call('add', c.path, c.body);
      act.calls.splice(act.calls.indexOf(c) + 1, 0, add);
    }
  }
}
