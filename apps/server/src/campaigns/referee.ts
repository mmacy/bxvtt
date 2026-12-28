import type { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { isDeepStrictEqual } from 'node:util';
import type { CampaignInfo, Ruleset, AdventurePlacement } from '@bxvtt/shared/bxapi';
import { CampaignOrder, CampaignFileRequest, UpdateSeatRequest } from '@bxvtt/shared/protocol';
import type { Context } from '../context';
import { ApiError, parseBody, notFound } from '../errors';
import { str, json } from '../db';
import { NOT_OFFERED } from '../game-words';
import { Act } from './act';
import { refusal, verify } from './go-on';
import { Offers } from './offers';
import { addDestination, listEntries } from './reservations';
import { call, changed, membership, requireIdle } from './record';
import { cached, exists, readParty, seats } from './party';
import type { TableQuestions } from './questions';

function campaign(ctx: Context, table: string, number: number) {
  requireIdle(ctx, table);
  ctx.game.checkNumber(table, number);
  const row = ctx.tables.row(table);
  if (!row?.campaign_id) throw changed();
  return str(row, 'campaign_id');
}
export async function changeRules(ctx: Context, table: string, number: number, patch: Partial<Ruleset>) {
  const id = campaign(ctx, table, number);
  if (ctx.tables.phase(table) !== 'between' || !exists(ctx, id)) throw changed();
  const root = '/v1/campaigns/' + id;
  const current = await verify(ctx.bxapi.get<CampaignInfo>(root));
  const { xp_award_timing, deprivation_penalties } = current.ruleset;
  const ruleset = {
    ...current.ruleset,
    ...patch,
    xp_award_timing,
    deprivation_penalties,
    referee: current.ruleset.referee,
  };
  let updated: CampaignInfo;
  try {
    updated = await ctx.bxapi.request<CampaignInfo>('PATCH', root, {
      body: { ruleset, expected_revision: current.revision },
    });
  } catch (e) {
    updated = await verify(ctx.bxapi.get<CampaignInfo>(root));
    if (updated.revision === current.revision) throw refusal(e, '');
    if (updated.revision !== current.revision + 1 || !isDeepStrictEqual(updated.ruleset, ruleset))
      throw changed();
  }
  ctx.db.run(
    "UPDATE campaigns SET read_json=json_set(read_json,'$.info',json(?)) WHERE id=?",
    JSON.stringify(updated),
    id,
  );
  return updated.ruleset;
}
function normalized(p: Partial<AdventurePlacement>) {
  return {
    ...p,
    flags: p.flags ?? {},
    guided_when: p.guided_when ?? [],
    dungeons: Object.fromEntries(
      Object.entries(p.dungeons ?? {}).map(([key, d]) => [
        key,
        { ...d, charted: d.charted ?? true, shown_when: d.shown_when ?? null },
      ]),
    ),
  };
}
async function patchFile(
  ctx: Context,
  id: string,
  key: string,
  update: Omit<z.infer<typeof CampaignFileRequest>, 'game_number'>,
) {
  const root = '/v1/campaigns/' + id;
  const before = await verify(ctx.bxapi.get<CampaignInfo>(root));
  try {
    await ctx.bxapi.request('PATCH', root + '/adventures/' + encodeURIComponent(key), {
      body: { ...update, expected_revision: before.revision },
    });
  } catch (e) {
    const after = await verify(ctx.bxapi.get<CampaignInfo>(root));
    if (after.revision === before.revision) throw refusal(e, '');
    if (after.revision !== before.revision + 1) throw changed();
    const entry = (await verify(listEntries(ctx, id))).find((item) => item.key === key);
    if (!entry || (update.published !== undefined && entry.published !== update.published)) throw changed();
    if (update.placement != null) {
      const doc = await verify(
        ctx.bxapi.get<{ payload: { adventures: Record<string, { placement?: AdventurePlacement | null }> } }>(
          root + '/document',
        ),
      );
      const placement = doc.payload.adventures[key]?.placement;
      if (!isDeepStrictEqual(placement ?? null, normalized(update.placement))) throw changed();
    }
  }
}
export function registerPartyRoutes(app: FastifyInstance, ctx: Context, questions: TableQuestions) {
  const base = '/api/tables/:tableId/campaign';
  app.delete(base, async (request) => {
    const { tableId: table } = request.params as { tableId: string };
    const user = ctx.auth.user(request);
    return ctx.game.locked(table, async () => {
      ctx.tables.requireReferee(table, user);
      const body = parseBody(CampaignOrder, request);
      const id = campaign(ctx, table, body.game_number);
      if (ctx.tables.phase(table) !== 'between') throw changed();
      ctx.db.transaction(() => {
        ctx.db.run('UPDATE tables SET campaign_id=NULL,game_number=game_number+1 WHERE id=?', table);
        ctx.db.run("UPDATE campaigns SET state='deleting' WHERE id=?", id);
        ctx.db.run('DELETE FROM campaign_seats WHERE campaign_id=?', id);
      });
      questions.forget(table);
      ctx.tables.broadcastTable(table);
      void questions.cleanup.sweep();
      return ctx.tables.detailFor(table, user.id);
    });
  });
  app.get(base + '/adventures/:adventure/journal', async (request) => {
    const { tableId: table, adventure } = request.params as { tableId: string; adventure: string };
    const user = ctx.auth.user(request);
    return ctx.game.locked(table, async () => {
      ctx.tables.requireMember(table, user);
      const row = ctx.db.get(
        `SELECT a.journal_json FROM campaign_adventures a JOIN tables t ON t.campaign_id=a.campaign_id
 WHERE t.id=? AND a.adventure_id=? AND (a.state='opened' OR a.starts_over=1) AND (t.session_id IS NULL OR t.game_json->>'adventure_id' IS NOT a.adventure_id)`,
        table,
        adventure,
      );
      if (!row?.journal_json) notFound('adventure', adventure);
      return { journal: json(row, 'journal_json') };
    });
  });
  app.put(base + '/seats/:memberId', async (request) => {
    const { tableId: table, memberId } = request.params as { tableId: string; memberId: string };
    const user = ctx.auth.user(request);
    return ctx.game.locked(table, async () => {
      const role = ctx.tables.requireMember(table, user);
      const body = parseBody(UpdateSeatRequest, request);
      const id = campaign(ctx, table, body.game_number);
      if (ctx.tables.phase(table) !== 'between' || !exists(ctx, id)) throw changed();
      const seat = seats(ctx, id).find((s) => s.member_id === memberId && s.player_character);
      if (!seat) throw changed();
      if (body.user_id && ctx.tables.roleOf(table, body.user_id) !== 'player') throw changed();
      if (role !== 'referee' && (body.user_id !== user.id || seat.user_id))
        throw new ApiError('forbidden', NOT_OFFERED);
      ctx.db.run(
        'UPDATE campaign_seats SET user_id=? WHERE campaign_id=? AND member_id=?',
        body.user_id,
        id,
        memberId,
      );
      const party = cached(ctx, id)?.view.party;
      const character = party && [...party.members, ...party.away].find((m) => m.id === memberId);
      if (character)
        ctx.feed.system(table, user.id, 'seat_changed', {
          visit: true,
          name: character.name,
          member_id: memberId,
          user_id: body.user_id,
        });
      ctx.tables.broadcastTable(table);
      return ctx.tables.detailFor(table, user.id);
    });
  });
  app.put(base + '/adventures/:adventure', async (request) => {
    const { tableId: table, adventure } = request.params as { tableId: string; adventure: string };
    const user = ctx.auth.user(request);
    return ctx.game.locked(table, async () => {
      ctx.tables.requireReferee(table, user);
      const { game_number, ...update } = parseBody(CampaignFileRequest, request);
      const id = campaign(ctx, table, game_number);
      if (!exists(ctx, id)) throw changed();
      const offers = new Offers(ctx, table, questions.maps);
      await verify(offers.read(ctx.game.held(table), adventure));
      const file = offers.file(adventure);
      const membershipId = membership(ctx, table, user.id);
      if (!file || !membershipId || file.owner) throw changed();
      try {
        if (file.stored?.key) {
          await patchFile(ctx, id, file.stored.key, update);
          if (update.published !== undefined)
            ctx.db.run(
              'UPDATE campaign_adventures SET published=? WHERE campaign_id=? AND key=?',
              update.published ? 1 : 0,
              id,
              file.stored.key,
            );
        } else {
          const act = Act.start(
            ctx,
            table,
            { user: user.id, membershipId, authority: { kind: 'referee' } },
            'add',
            { destination: file },
            [call('add', '', { published: false, ...update })],
            file,
          );
          try {
            await addDestination(act, file);
            act.end();
          } catch (e) {
            act.end('refused');
            throw refusal(e, '');
          }
        }
      } finally {
        if (ctx.tables.phase(table) === 'between') await verify(readParty(ctx, id));
        await questions.refresh(table, ctx.game.held(table), true);
      }
      return ctx.tables.detailFor(table, user.id);
    });
  });
}
