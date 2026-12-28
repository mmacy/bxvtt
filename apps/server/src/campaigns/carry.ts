import type { CommandPreview } from '@bxvtt/shared/bxapi';
import type { CarryLookup } from '@bxvtt/shared/protocol';
import { BxapiProblem, campaignReason } from '../bxapi';
import type { Context } from '../context';
import type { LiveGame } from '../game/service';
import { ApiError } from '../errors';
import { BUSY, NOT_OFFERED } from '../game-words';
import { apart } from './party';
import { changed } from './record';
import type { Offers } from './offers';

export function leaving(live: LiveGame) {
  return [...live.view.party, ...live.view.companions].map((m) => m.name);
}
async function preview(ctx: Context, live: LiveGame, character_ids: string[]) {
  try {
    const reply = await ctx.bxapi.post<CommandPreview>(
      '/v1/sessions/' + live.sessionId + '/commands/preview',
      { command_type: 'carry_on', character_ids },
    );
    if (reply.revision !== live.revision) throw changed();
    return reply.rejections.map((r) => campaignReason([r]));
  } catch (e) {
    if (e instanceof BxapiProblem && e.code === 'party_invalid') return [campaignReason(e.body.rejections)];
    throw new ApiError('campaign_busy', BUSY.campaign);
  }
}
export async function selection(
  ctx: Context,
  live: LiveGame,
  offers: Offers,
  ids: string[],
  revision: number,
) {
  if (!live.ended || !live.view.party_fallen || live.revision !== revision) throw changed();
  if (apart(ctx, live.tableId, live)) throw new ApiError('campaign_refused', NOT_OFFERED);
  if (ids.some((id) => !live.view.away.some((m) => m.id === id))) throw changed();
  const rejections = await preview(ctx, live, ids);
  return {
    character_ids: ids,
    revision,
    rejections,
    ...(rejections.length ? {} : await offers.selection(live, ids)),
  };
}
export async function lookup(ctx: Context, live: LiveGame, retry: boolean) {
  const { tableId: table, revision, sessionId: session } = live;
  const previous = ctx.tables.game(table)?.record.carry_on;
  if (!live.ended || !live.view.party_fallen) {
    if (previous)
      ctx.db.run("UPDATE tables SET game_json=json_remove(game_json,'$.carry_on') WHERE id=?", table);
    return null;
  }
  if (
    previous?.session === session &&
    previous.answer.revision === revision &&
    (!retry || previous.answer.status !== 'unknown')
  )
    return previous.answer;
  const answer: CarryLookup = {
    status: 'nobody',
    revision,
    looking: false,
    groups: [],
    leaving: leaving(live),
  };
  if (!apart(ctx, table, live) && live.view.away.length) {
    try {
      const away = live.source?.map ? (await ctx.game.refereeFor(live)).away : [];
      for (const m of live.view.away) {
        const starter = !(await preview(ctx, live, [m.id])).length;
        const key = away.find((a) => a.character.id === m.id)?.town;
        const town = live.source?.towns.find((t) => t.key === key)?.name ?? null;
        let group = town || !live.source?.map ? answer.groups.find((g) => g.town === town) : undefined;
        if (!group) {
          group = { town, candidates: [] };
          answer.groups.push(group);
        }
        group.candidates.push({ id: m.id, name: m.name, starter });
        if (starter) answer.status = 'ready';
      }
    } catch {
      answer.status = 'unknown';
    }
  }
  if (answer.status !== 'ready') answer.groups = [];
  const record = { session, answer };
  if (JSON.stringify(previous) !== JSON.stringify(record)) {
    ctx.db.run(
      "UPDATE tables SET game_json=json_set(game_json,'$.carry_on',json(?)) WHERE id=? AND session_id=?",
      JSON.stringify(record),
      table,
      session,
    );
    ctx.tables.broadcastTable(table);
  }
  return answer;
}
