/** The check that every order comes from a client that gives orders as this server expects. */
import { PROTOCOL_HEADER, PROTOCOL_VERSION } from '@bxvtt/shared/protocol';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiError } from './errors';

declare module 'fastify' {
  interface FastifyContextConfig {
    /**
     * Whether the route's requests are orders: they change, start, end, or replace a game. A function says it of one
     * request, whose body is parsed and not validated.
     */
    order?: true | ((request: FastifyRequest) => boolean);
  }
}

/** The options of a route whose every request is an order. */
export const ORDER = { config: { order: true } } as const;

/**
 * Refuses an order from a client of another version than the server's, such as a page that was open during an upgrade. Such
 * a page can name the game that is on for a choice that its person made in the one before, so the game's number proves
 * nothing there.
 *
 * @param version - The version that the client sent: the header's value, or a frame's `protocol`.
 * @throws ApiError `bad_request`, because the text for it has told people to reload the page since before orders had a
 *   version.
 */
export function checkProtocol(version: unknown): void {
  if (String(version) === String(PROTOCOL_VERSION)) return;
  throw new ApiError(
    'bad_request',
    `This page is from another version of bxvtt. Reload it. An order needs protocol version ${PROTOCOL_VERSION}.`,
  );
}

/**
 * Adds the hook that checks the version of each order over HTTP, before its route reads anything else.
 *
 * @param app - The Fastify instance.
 */
export function registerProtocolCheck(app: FastifyInstance): void {
  app.addHook('preHandler', async (request) => {
    const { order } = request.routeOptions.config;
    if (order === true || order?.(request) === true) checkProtocol(request.headers[PROTOCOL_HEADER]);
  });
}

/** Whether a WebSocket frame takes someone's orders or stops their walk. The frame isn't validated. */
export function isOrderFrame(frame: unknown): frame is { protocol?: unknown } {
  if (typeof frame !== 'object' || frame === null || !('type' in frame)) return false;
  if (frame.type === 'stop_walk') return true;
  const activity = frame.type === 'activity' && 'activity' in frame ? frame.activity : null;
  return (
    typeof activity === 'object' && activity !== null && 'kind' in activity && activity.kind === 'orders'
  );
}
