import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { RawData, WebSocket } from 'ws';
import type { AuthMessage, ServerMessage, ServerMessageOf, User } from '@bxvtt/shared/protocol';
import { ClientMessage, LIMITS, WS_CLOSE_CODES, WS_PATH } from '@bxvtt/shared/protocol';
import { actingTooFast } from './activities';
import { levelAnnotations } from './annotations';
import { signedOutElsewhere } from './auth';
import type { Config } from './config';
import type { Context } from './context';
import { ApiError } from './errors';
import type { Connection } from './hub';
import { now } from './ids';
import { readNotes } from './notes';
import { checkProtocol, isOrderFrame } from './protocol-version';
import { addressKey, RateLimiter } from './util';

/** How long a client has to send its `auth` message after the socket opens. */
const AUTH_TIMEOUT_MS = 10_000;
/** The close code of a socket that ended with no close frame from the browser. */
const LOST = 1006;
/** How often the server pings each socket. The answers say that the person's browser is still there. */
const PING_INTERVAL_MS = 10_000;
/** The server drops a socket that answered no ping over this many of them. */
const PINGS_BEFORE_DROP = 3;

/**
 * Decides whether a WebSocket handshake's `Origin` may connect: the server's own origin, any `localhost` or
 * loopback origin, and the origins in `BXVTT_PUBLIC_ORIGINS`. A request with no `Origin` comes from a program
 * rather than a browser page, and it still has to authenticate.
 *
 * @param origin - The `Origin` header.
 * @param host - The `Host` header.
 * @param config - The server's settings.
 */
export function originAllowed(origin: string | undefined, host: string | undefined, config: Config): boolean {
  if (origin === undefined) return true;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (host !== undefined && url.host.toLowerCase() === host.toLowerCase()) return true;
  if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase())) return true;
  return config.publicOrigins.includes(url.origin);
}

/**
 * Builds the snapshot of a table for one user: the table, presence, the game and declarations for the user's
 * role, the feed since `feedAfter` (or its newest page), the annotations of the party's level, and the notes.
 *
 * @param ctx - The server's services.
 * @param tableId - The table ID.
 * @param user - The user.
 * @param feedAfter - The `seq` of the last feed entry the client has.
 */
export async function buildSnapshot(
  ctx: Context,
  tableId: string,
  user: User,
  feedAfter: number | undefined,
): Promise<ServerMessage> {
  return ctx.game.locked(tableId, async () => {
    const role = ctx.tables.roleOf(tableId, user.id);
    if (role === null) throw new ApiError('not_found', "You aren't in this game.");
    if (ctx.campaigns && ctx.tables.row(tableId)?.campaign_id) await ctx.campaigns.recover(tableId);
    const refereed = ctx.tables.isRefereed(tableId);
    const live = await ctx.game.current(tableId).catch((error: unknown) => {
      // The people in a game that bxapi lost or can't read stay together here, to agree on a save to restore.
      if (
        (!refereed || !!ctx.tables.row(tableId)?.campaign_id) &&
        error instanceof ApiError &&
        (error.code === 'game_missing' || error.code === 'game_unreadable')
      )
        return null;
      throw error;
    });
    const game = live === null ? null : await ctx.game.project(live, role);
    if (ctx.campaigns && (live || ctx.tables.row(tableId)?.campaign_id))
      await ctx.campaigns.prepare(tableId, live);
    const table = ctx.tables.detailFor(tableId, user.id);
    const location = live?.view.location;

    return {
      type: 'snapshot',
      ...(table.campaign ? { campaign: table.campaign } : {}),
      user,
      role,
      table,
      presence: ctx.away.presence(tableId),
      game,
      declarations: live === null ? null : await ctx.game.battle.state(live, role),
      tactical: live === null ? null : await ctx.game.tactical.state(live, role),
      feed: ctx.feed.page(
        tableId,
        user.id,
        role,
        feedAfter === undefined ? { limit: 50 } : { after: feedAfter, limit: LIMITS.feedPage },
      ),
      annotations:
        location?.kind === 'dungeon' && location.dungeon_id != null && location.level_number != null
          ? levelAnnotations(
              ctx,
              tableId,
              { dungeon_id: location.dungeon_id, level_number: location.level_number },
              role,
            )
          : null,
      notes: {
        party: readNotes(ctx, tableId, 'party'),
        referee: role === 'referee' ? readNotes(ctx, tableId, 'referee') : null,
      },
      server_time: now(),
      ...(role === 'referee' || !refereed ? { rejoin_requests: ctx.rejoin.pending(tableId) } : {}),
      ...(refereed ? {} : { activities: ctx.activities.seenBy(tableId, user.id) }),
      ...(refereed ? {} : { restore_question: ctx.game.restores.question(tableId) }),
      ...(refereed ? {} : { order_questions: ctx.game.orderQuestions.forPerson(tableId, user.id) }),
    };
  });
}

/**
 * Registers the WebSocket endpoint at `/ws`. The client authenticates with its first message, then receives a
 * snapshot and a message for each change. The server checks the handshake's `Origin`, limits message sizes and
 * rates, and pings each socket to find dead connections.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerWebSocket(app: FastifyInstance, ctx: Context): void {
  const alive = new WeakMap<WebSocket, boolean>();
  const sockets = new Set<WebSocket>();
  let pings = 0;
  const pinger = setInterval(() => {
    const check = pings % PINGS_BEFORE_DROP === 0;
    pings += 1;
    for (const socket of sockets) {
      if (check && alive.get(socket) === false) {
        socket.terminate();
        continue;
      }
      if (check) alive.set(socket, false);
      socket.ping();
    }
  }, PING_INTERVAL_MS);
  pinger.unref();
  app.addHook('onClose', async () => clearInterval(pinger));

  const checkOrigin = async (request: FastifyRequest) => {
    if (!originAllowed(request.headers.origin, request.headers.host, ctx.config)) {
      request.log.warn({ origin: request.headers.origin }, 'WebSocket origin refused');
      throw new ApiError('forbidden', 'WebSocket connections from this origin are not allowed.');
    }
  };

  // Sockets that haven't authenticated yet, by address key.
  const pendingByAddress = new Map<string, number>();

  app.get(WS_PATH, { websocket: true, preValidation: checkOrigin }, (socket, request) => {
    sockets.add(socket);
    alive.set(socket, true);
    let connection: Connection | null = null;
    socket.on('pong', () => {
      alive.set(socket, true);
      if (connection !== null) ctx.away.heard(connection.tableId, connection.userId, socket);
    });
    let user: User | null = null;
    let forgetConnection: (() => void) | null = null;
    let signInId: string | null = null;
    const messages = new RateLimiter({ capacity: 40, windowMs: 2000 }, ctx.config.clock.now);
    const pings = new RateLimiter({ capacity: 5, windowMs: 2000 });
    const resyncs = new RateLimiter({ capacity: 3, windowMs: 10_000 });
    const addressId = addressKey(request.clientIp);
    let pending = true;
    const settle = () => {
      if (!pending) return;
      pending = false;
      const left = (pendingByAddress.get(addressId) ?? 1) - 1;
      if (left <= 0) pendingByAddress.delete(addressId);
      else pendingByAddress.set(addressId, left);
    };
    const waiting = (pendingByAddress.get(addressId) ?? 0) + 1;
    pendingByAddress.set(addressId, waiting);
    if (waiting > ctx.config.quotas.pendingSocketsPerAddress) {
      settle();
      socket.close(WS_CLOSE_CODES.rate_limited, 'too many sockets waiting to authenticate');
      sockets.delete(socket);
      return;
    }
    const authTimer = setTimeout(
      () => socket.close(WS_CLOSE_CODES.auth_failed, 'no auth message'),
      AUTH_TIMEOUT_MS,
    );
    const send = (message: ServerMessage) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
    };
    const fail = (
      code: string,
      detail: string,
      more: Omit<ServerMessageOf<'error'>, 'type' | 'code' | 'detail'> = {},
    ) => send({ type: 'error', code, detail, ...more });

    const authenticate = async ({ token, table_id: tableId, feed_after: feedAfter, report }: AuthMessage) => {
      let signedIn: ReturnType<typeof ctx.auth.authenticate>;
      try {
        signedIn = ctx.auth.authenticate(token, request.clientIp);
      } catch (error) {
        if (
          error instanceof ApiError &&
          (error.code === 'token_retired' || error.code === 'signed_out_elsewhere')
        ) {
          fail(error.code, error.message);
          socket.close(WS_CLOSE_CODES.auth_failed, 'token retired');
          return;
        }
        const limited = error instanceof ApiError && error.code === 'rate_limited' ? error.extras : {};
        fail('rate_limited', error instanceof Error ? error.message : 'Too many tries.', {
          ...(limited.reason === 'unauthorized' ? { reason: limited.reason } : {}),
          ...(typeof limited.retry_after === 'number' ? { retry_after: limited.retry_after } : {}),
        });
        socket.close(WS_CLOSE_CODES.rate_limited, 'rate limited');
        return;
      }
      const found = signedIn?.user ?? null;
      // A browser that was closed or asleep when its place in the game moved learns it here.
      if (found !== null && ctx.places.claim(tableId, found.id) !== null) {
        send({ type: 'removed', reason: 'moved' });
        socket.close(WS_CLOSE_CODES.removed, 'moved');
        return;
      }
      if (signedIn === null || found === null || ctx.tables.roleOf(tableId, found.id) === null) {
        fail('unauthorized', "You aren't in this game.");
        socket.close(WS_CLOSE_CODES.auth_failed, 'auth failed');
        return;
      }
      if (ctx.hub.connectionsOf(tableId, found.id) >= ctx.config.quotas.connectionsPerUser) {
        const detail = ctx.tables.words(
          tableId,
          'You have this table open in too many tabs. Close one.',
          'You have this game open in too many tabs. Close one.',
        );
        fail('rate_limited', detail);
        socket.close(WS_CLOSE_CODES.rate_limited, 'too many connections');
        return;
      }
      user = found;
      signInId = signedIn.signInId;
      // Before the hub tells the others, so they hear that the person is back, and before the server decides anything about
      // the person, so what the last connection lost still counts.
      ctx.away.connected(tableId, found.id, socket, report);
      const added = ctx.hub.add(socket, tableId, found.id, signedIn.signInId);
      connection = added;
      // The report can end an absence while the person has another page open. A check asks the new page.
      ctx.away.update(tableId);
      // Signing this browser out closes the connection, as if the token were wrong.
      forgetConnection = ctx.signIns.connected(signedIn.signInId, (endedBy) => {
        if (endedBy === 'signed_out' || endedBy === 'limit') {
          const { code, message } = signedOutElsewhere(endedBy === 'limit' ? ctx.signIns.limit : undefined);
          fail(code, message);
        }
        socket.close(WS_CLOSE_CODES.auth_failed, 'signed out');
        ctx.hub.remove(added);
        // The browser may take its time to answer the close frame.
        ctx.activities.disconnected(added);
      });
      ctx.rejoin.memberOnline(tableId, found.id);
      await deliverSnapshot(added, found, feedAfter);
    };

    const deliverSnapshot = async (target: Connection, owner: User, feedAfter: number | undefined) => {
      ctx.hub.hold(target);
      try {
        ctx.hub.activate(target, await buildSnapshot(ctx, target.tableId, owner, feedAfter));
      } catch (error) {
        request.log.warn({ err: error, table: target.tableId }, 'could not build a snapshot');
        // An engine that is too old stays too old until the host updates it, and a game bxapi no longer has never
        // comes back, so the browser learns those causes. Every other failure ends by itself.
        if (error instanceof ApiError && (error.code === 'bxapi_outdated' || error.code === 'game_missing'))
          fail(error.code, error.message);
        else fail('bxapi_unavailable', "Couldn't load the game. Reconnecting.");
        // Waiting never brings a missing game back, so the client stops and offers the way out.
        if (error instanceof ApiError && error.code === 'game_missing')
          socket.close(WS_CLOSE_CODES.game_missing, 'game missing');
        else socket.close(WS_CLOSE_CODES.try_again_later, 'snapshot failed');
      }
    };

    socket.on('message', (data: RawData, isBinary: boolean) => {
      // A client that ignores the server's close frame can go on sending for a while, for example after it was signed out.
      if (socket.readyState !== socket.OPEN) return;
      const size = Array.isArray(data) ? data.reduce((sum, part) => sum + part.length, 0) : data.byteLength;
      if (isBinary || size > LIMITS.wsMessageBytes) {
        socket.close(WS_CLOSE_CODES.message_too_large, 'message too large or binary');
        return;
      }
      if (messages.take('socket') > 0) {
        socket.close(WS_CLOSE_CODES.rate_limited, 'too many messages');
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(Buffer.isBuffer(data) ? data.toString('utf8') : String(data));
      } catch {
        fail('bad_request', 'Each WebSocket message must be a JSON object.');
        return;
      }
      if (connection !== null && isOrderFrame(parsed)) {
        try {
          checkProtocol(parsed.protocol);
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          fail(error.code, error.message);
          // A page of 0.28.0 or earlier shows nothing for an error frame, and only games with no referee have these frames.
          // In such a game it shows the detail of this notice as it is.
          if (parsed.protocol === undefined)
            send({ type: 'notice', code: 'game_restored', detail: 'Reload the page.' });
          return;
        }
      }
      const result = ClientMessage.safeParse(parsed);
      if (!result.success) {
        fail('validation_error', 'Invalid WebSocket message format.');
        return;
      }
      const message = result.data;
      if (connection === null || user === null) {
        if (message.type !== 'auth') {
          fail('unauthorized', 'Send an auth message first.');
          socket.close(WS_CLOSE_CODES.auth_failed, 'auth expected');
          return;
        }
        clearTimeout(authTimer);
        settle();
        void authenticate(message);
        return;
      }
      const current = connection;
      // A member removed a moment ago may still have frames in flight. They go nowhere.
      const role = ctx.tables.roleOf(current.tableId, current.userId);
      if (role === null) return;
      switch (message.type) {
        case 'auth':
          fail('bad_request', 'The connection is already authenticated.');
          return;
        case 'heartbeat':
          if (signInId !== null) ctx.signIns.used(signInId);
          ctx.away.reported(current.tableId, current.userId, socket, message);
          send({ type: 'heartbeat', server_time: now() });
          return;
        case 'resync': {
          // Each snapshot reads the game under the table's lock, so a client may ask only now and then.
          const wait = resyncs.take('socket');
          if (wait > 0) {
            const detail = ctx.tables.words(
              current.tableId,
              'This page is reloading the table too often. Wait a moment.',
              'This page is reloading the game too often. Wait a moment.',
            );
            fail('rate_limited', detail, { refused: 'resync', retry_after: wait });
            return;
          }
          void deliverSnapshot(current, user, message.feed_after);
          return;
        }
        case 'ping': {
          const wait = pings.take('socket');
          if (wait > 0) {
            fail('rate_limited', "You're pinging the map too often. Wait a moment.", {
              refused: 'ping',
              retry_after: wait,
            });
            return;
          }
          const { type: _type, ...ping } = message;
          const out = { type: 'ping' as const, ...ping, user_id: current.userId, at: now() };
          // A player sees a ping only on a level the party has mapped, like the annotations there.
          const known = ctx.game.levelKnown(current.tableId, ping);
          ctx.hub.send(current.tableId, (recipient) => (recipient.role === 'referee' || known ? out : null));
          return;
        }
        case 'activity':
        case 'stop_walk': {
          const wait = ctx.activities.limit(current.tableId, current.userId);
          if (wait > 0) {
            const detail = ctx.tables.words(
              current.tableId,
              'Too many tries. Wait a moment.',
              actingTooFast(wait),
            );
            fail('rate_limited', detail, { refused: message.type, retry_after: wait });
            return;
          }
          if (message.type === 'activity')
            ctx.activities.report(current, message.activity, message.take_over_from, message.walk_id);
          else ctx.activities.stop(current.tableId, current.userId, message.user_id, message.walk_id);
          return;
        }
      }
    });

    socket.on('close', (code) => {
      settle();
      clearTimeout(authTimer);
      sockets.delete(socket);
      forgetConnection?.();
      if (connection === null) return;
      // A socket that closed with no close frame was lost, perhaps some time ago.
      ctx.away.disconnected(connection.tableId, connection.userId, socket, code !== LOST);
      ctx.hub.remove(connection);
      ctx.activities.disconnected(connection);
    });
  });
}
