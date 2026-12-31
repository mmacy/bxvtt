import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { EventPage, GameEvent, Role, User } from '@bxvtt/shared/protocol';
import { memberTest, redactForPlayers } from '@bxvtt/shared/protocol';
import {
  AddMemberRequest,
  CommandRequest,
  EventsQuery,
  OrderQuery,
  PaymentPreviewRequest,
  RemoveMemberRequest,
  SessionSpellParams,
  StartGameRequest,
  UpdateSeatRequest,
} from '@bxvtt/shared/protocol';
import { callBxapi, toApiError, toProblem } from '../bxapi';
import type { Context } from '../context';
import { ApiError, notFound, parseBody, parseQuery } from '../errors';
import { etagMatches } from '../rules';
import { JsonBody, sendJsonBody } from '../web';
import { checkMayManage } from './authority';
import { readSeats } from './seats';

/** The path parameters of a table route. */
const TableParams = z.object({ tableId: z.string() });
/** The path parameters of a route about one party member. */
const SeatParams = z.object({ tableId: z.string(), memberId: z.string() });

/**
 * Registers the game routes under `/api/tables/{table_id}/game`: start, read, and end a game, send commands, read
 * events, the referee state and adventure, the session's spells, and seats.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerGameRoutes(app: FastifyInstance, ctx: Context): void {
  const { game, tables } = ctx;

  /**
   * Checks that a person is at a table with a referee, and returns their role. The routes that add and remove a member send
   * bxapi a referee's command for a player. In a game with no referee a person sends `roll_recruit`, `enrol_recruit`, and
   * `leave_behind` as commands of their own, so these routes refuse everyone there.
   */
  const requireRefereedMember = (tableId: string, user: User): Role => {
    const role = tables.requireMember(tableId, user);
    if (!tables.isRefereed(tableId)) tables.requireReferee(tableId, user);
    return role;
  };

  app.post('/api/tables/:tableId/game', async (request, reply) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    checkMayManage(ctx, tableId, user, 'start');
    const body = parseBody(StartGameRequest, request);
    return reply.status(201).send(await game.start(tableId, user, body));
  });

  app.get('/api/tables/:tableId/game', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const role = tables.requireMember(tableId, ctx.auth.user(request));
    const state = await game.stateFor(tableId, role);
    if (state === null) throw tables.noGame(tableId);
    return state;
  });

  app.delete('/api/tables/:tableId/game', async (request, reply) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    tables.requireReferee(tableId, user);
    await game.end(tableId, user, parseQuery(OrderQuery, request).game_number);
    return reply.status(204).send();
  });

  app.post('/api/tables/:tableId/game/payment/preview', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    tables.requireMember(tableId, user);
    if (tables.isRefereed(tableId)) notFound('game', tableId);
    const body = parseBody(PaymentPreviewRequest, request);
    return game.previewPayment(tableId, user, body);
  });

  app.post('/api/tables/:tableId/game/commands', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    const role = tables.requireMember(tableId, user);
    const body = parseBody(CommandRequest, request);
    return game.command(tableId, user, role, body, request.id, request.signInId);
  });

  app.post('/api/tables/:tableId/game/members', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    const role = requireRefereedMember(tableId, user);
    const body = parseBody(AddMemberRequest, request);
    return game.addMember(tableId, user, role, body, request.id);
  });

  app.post('/api/tables/:tableId/game/members/:memberId/remove', async (request) => {
    const { tableId, memberId } = SeatParams.parse(request.params);
    const user = ctx.auth.user(request);
    const role = requireRefereedMember(tableId, user);
    const body = parseBody(RemoveMemberRequest, request);
    return game.removeMember(tableId, user, role, memberId, body, request.id);
  });

  app.get('/api/tables/:tableId/game/events', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const role = tables.requireMember(tableId, ctx.auth.user(request));
    const query = parseQuery(EventsQuery, request);
    if (query.visibility === 'referee' && role !== 'referee') {
      throw new ApiError('referee_required', 'Only a referee can view referee events.');
    }
    const live = await game.require(tableId);
    const page = await callBxapi(() =>
      ctx.bxapi.get<EventPage>(`/v1/sessions/${encodeURIComponent(live.sessionId)}/events`, {
        after: query.after,
        limit: query.limit,
        visibility: query.visibility ?? 'player',
      }),
    );
    if (role === 'referee') return page;
    // A player sees only the outcome of a monster's attack or saving throw, as in the feed.
    const redacted = redactForPlayers(
      page.events as unknown as GameEvent[],
      page.messages,
      memberTest(live.view.party.map((member) => member.id)),
      // The page can go back to a companion who has left, so a member whose sheet isn't in the view now is hidden.
      (id) => !live.view.party.some((member) => member.id === id),
    );
    return { ...page, events: redacted.events, messages: redacted.messages };
  });

  app.get('/api/tables/:tableId/game/referee', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    tables.requireReferee(tableId, ctx.auth.user(request));
    return game.locked(tableId, async () => game.refereeFor(await game.require(tableId)));
  });

  app.get('/api/tables/:tableId/game/stocking', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    tables.requireReferee(tableId, ctx.auth.user(request));
    const current = tables.game(tableId);
    if (current === null) throw new ApiError('no_game', 'No game is in progress at this table.');
    return { stocking: ctx.adventures.stockingOf(tableId, current.record.started_on ?? null) };
  });

  // The service keeps one document per session, so each one's compressed copies live as long as it does.
  const documentBodies = new WeakMap<{ etag: string; body: string }, JsonBody>();

  app.get('/api/tables/:tableId/game/adventure', async (request, reply) => {
    const { tableId } = TableParams.parse(request.params);
    tables.requireReferee(tableId, ctx.auth.user(request));
    const document = await game.adventureDocument(tableId);
    let body = documentBodies.get(document);
    if (body === undefined) {
      body = new JsonBody(document.body);
      documentBodies.set(document, body);
    }
    return sendJsonBody(request, reply, body);
  });

  app.get('/api/tables/:tableId/game/rules/spells/:spellId', async (request, reply) => {
    const { tableId } = TableParams.parse(request.params);
    // A non-member learns nothing, not even whether the spell ID has a valid shape.
    tables.requireMember(tableId, ctx.auth.user(request));
    const params = SessionSpellParams.safeParse(request.params);
    if (!params.success) notFound('spell', String((request.params as { spellId?: unknown }).spellId));
    const { spellId } = params.data;
    const live = await game.require(tableId);
    const ifNoneMatch = request.headers['if-none-match'];
    let response;
    try {
      response = await ctx.bxapi.raw(
        'GET',
        `/v1/sessions/${encodeURIComponent(live.sessionId)}/rules/spells/${encodeURIComponent(spellId)}`,
        {
          headers: typeof ifNoneMatch === 'string' ? { 'If-None-Match': ifNoneMatch } : {},
          requestId: request.id,
        },
      );
    } catch (error) {
      throw toApiError(error);
    }
    // bxapi answers 404 with `resource: spell` for a spell the player view doesn't name, as for one that doesn't
    // exist. Any other 404, such as a session that bxapi no longer has, fails as it does on the other game routes.
    const problem = response.status === 404 ? toProblem(response) : null;
    if (problem !== null && problem.body.resource === 'spell') notFound('spell', spellId);
    if (problem !== null) throw toApiError(problem);
    const etag = response.headers.get('etag') ?? '';
    reply.header('Cache-Control', 'private, no-cache');
    if (etag !== '') reply.header('ETag', etag);
    if (response.status === 304 || (response.status === 200 && etagMatches(ifNoneMatch, etag))) {
      return reply.status(304).send();
    }
    if (response.status !== 200) throw toApiError(toProblem(response));
    return reply.type('application/json').send(JSON.stringify(response.body));
  });

  app.put('/api/tables/:tableId/game/seats/:memberId', async (request) => {
    const { tableId, memberId } = SeatParams.parse(request.params);
    const user = ctx.auth.user(request);
    if (!tables.isRefereed(tableId)) {
      tables.requireMember(tableId, user);
      const { user_id, game_number } = parseBody(UpdateSeatRequest, request);
      return { items: await game.handOver(tableId, user, memberId, user_id, game_number) };
    }
    tables.requireReferee(tableId, user);
    const body = parseBody(UpdateSeatRequest, request);
    if (body.user_id !== null && tables.roleOf(tableId, body.user_id) === null) {
      throw new ApiError('validation_error', 'You can assign a seat only to a member of this table.', {
        errors: [{ path: ['user_id'], message: 'User is not a member of this table.' }],
      });
    }
    return game.lockedOrder(tableId, user.id, body.game_number, async () => {
      const live = await game.require(tableId);
      const changed = ctx.db.run(
        'UPDATE seats SET user_id = ? WHERE table_id = ? AND session_id = ? AND member_id = ? AND player_character = 1 AND waits = 0',
        body.user_id,
        tableId,
        live.sessionId,
        memberId,
      );
      if (changed === 0) notFound('seat', memberId);
      ctx.feed.system(tableId, user.id, 'seat_changed', { member_id: memberId, user_id: body.user_id });
      await game.pushStateLocked(tableId);
      return { items: readSeats(ctx.db, tableId, live.sessionId) };
    });
  });
}
