import type { FastifyRequest } from 'fastify';
import type { ProblemAct } from '@bxvtt/shared/protocol';
import { HOST_KEY_HEADER } from '@bxvtt/shared/protocol';
import { rateLimited } from './auth';
import type { Context } from './context';
import { ApiError } from './errors';
import { secretsEqual } from './ids';
import { addressKey } from './util';

/** What needs the host key, with the sentence for a request that has none. */
const NEEDS_KEY = {
  create_table: 'Enter the host key from the server host to create a table.',
  start_game: 'Enter the host key from the server host to start a game.',
  add_adventure: 'Enter the host key from the server host to add an adventure.',
  roll_dungeon: 'Enter the host key from the server host to roll a dungeon.',
} as const satisfies Partial<Record<ProblemAct, string>>;

/**
 * Checks the host key of a request that stores something large or makes a table. It passes when the server has no key.
 *
 * @param ctx - The server's services.
 * @param request - The request, whose address counts a wrong key.
 * @param given - The key that the request holds, if any.
 * @param act - What the request would do. At a refereed table, a wrong key reads the same as none.
 * @throws ApiError `host_key_required` for a missing or wrong key, and `rate_limited` after too many wrong ones.
 */
export function requireHostKey(
  ctx: Context,
  request: FastifyRequest,
  given: string | undefined,
  act: keyof typeof NEEDS_KEY,
): void {
  if (ctx.config.hostKey === null) return;
  // The limit applies before the comparison, so an address that has guessed too often can't learn
  // whether its next guess is right.
  const key = addressKey(request.clientIp);
  const blocked = ctx.limits.failedHostKey.peek(key);
  if (blocked > 0)
    throw rateLimited('Too many incorrect host key attempts from this IP address. Try again later.', blocked);
  if (given !== undefined && secretsEqual(given, ctx.config.hostKey)) return;
  if (given !== undefined) ctx.limits.failedHostKey.take(key);
  const wrong = given !== undefined;
  throw new ApiError(
    'host_key_required',
    wrong && act !== 'create_table'
      ? "That host key isn't right. Check it with the server host."
      : NEEDS_KEY[act],
    { reason: wrong ? 'key_wrong' : 'key_missing', act },
  );
}

/**
 * The host key in a request's `X-Host-Key` header, for a route whose body has no place for it.
 *
 * @param request - The request.
 * @returns The key, or `undefined` when there is none.
 */
export function hostKeyHeader(request: FastifyRequest): string | undefined {
  const value = request.headers[HOST_KEY_HEADER];
  if (typeof value !== 'string') return undefined;
  try {
    return decodeURIComponent(value);
  } catch {
    // It isn't percent-encoded, so it's compared as it came.
    return value;
  }
}
