import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ProblemReason, User } from '@bxvtt/shared/protocol';
import type { TrustedProxy } from './config';
import type { Context } from './context';
import { ApiError } from './errors';
import { hashToken } from './ids';
import type { SignIns } from './sign-ins';
import type { UserStore } from './users';
import type { RateLimiter } from './util';
import { addressKey, clientAddress, isForwarded, requestPath, waitFor } from './util';

declare module 'fastify' {
  interface FastifyRequest {
    /** The user the bearer token belongs to, or `null` before authentication and on public routes. */
    user: User | null;
    /** The ID of the sign-in the bearer token belongs to, or `null` when `user` is. */
    signInId: string | null;
    /** The address of the person behind the request. */
    clientIp: string;
  }
}

/** The routes under `/api` that need no token. */
const PUBLIC_ROUTES = new Set([
  'GET /api/health',
  'HEAD /api/health',
  'GET /api/rules/license',
  'HEAD /api/rules/license',
  'GET /api/rules/tables/dungeon-design',
  'HEAD /api/rules/tables/dungeon-design',
  'POST /api/users',
  'POST /api/rejoin/lookup',
  'POST /api/rejoin',
  'POST /api/return-links/lookup',
  'POST /api/return-links/sign-in',
]);

/** The routes that answer a visitor with no token, and that check a token when the request has one. */
const OPTIONAL_ROUTES = new Set([
  'GET /api/adventures',
  'HEAD /api/adventures',
  'GET /api/adventures/:adventureId',
  'HEAD /api/adventures/:adventureId',
  'GET /api/rules/*',
  'HEAD /api/rules/*',
  'GET /api/catalogs/:catalog',
  'HEAD /api/catalogs/:catalog',
]);

/** The routes with a path parameter that need no token: a visitor's poll of a rejoin request. */
const PUBLIC_PATTERNS = [/^POST \/api\/rejoin\/[^/]+\/(?:status|cancel)$/];

/**
 * Checks bearer tokens. Every route under `/api` except the health check, the rules reference, user creation, the list of
 * the server's adventures, the rejoin requests of a visitor, and opening a return link needs one.
 * Failed attempts count against a per-address limit, and an address over the limit gets 429 for a bad token.
 */
export class Auth {
  /**
   * @param users - The user store.
   * @param signIns - The browsers where each user is signed in.
   * @param failedAuth - The limiter for failed attempts, by address.
   * @param userWrites - The limiter for requests that change something, by user.
   * @param trustedProxy - The proxy whose forwarded addresses count, or `null` for none.
   */
  constructor(
    private readonly users: UserStore,
    private readonly signIns: SignIns,
    private readonly failedAuth: RateLimiter,
    private readonly userWrites: RateLimiter,
    private readonly trustedProxy: TrustedProxy | null,
  ) {}

  /**
   * Adds the hooks that resolve `request.clientIp` and `request.user`.
   *
   * @param app - The Fastify instance.
   */
  register(app: FastifyInstance): void {
    app.decorateRequest('user', null);
    app.decorateRequest('signInId', null);
    app.decorateRequest('clientIp', '');
    let warned = this.trustedProxy !== null;
    app.addHook('onRequest', async (request) => {
      const peer = request.socket.remoteAddress;
      request.clientIp = clientAddress(peer, request.headers, this.trustedProxy);
      if (!warned && isForwarded(peer, request.headers)) {
        warned = true;
        request.log.warn(
          'A proxy on this machine forwards requests, and BXVTT_TRUSTED_PROXY names none, so every visitor behind it shares one set of limits. Set it to cloudflare or x-forwarded-for.',
        );
      }
      const path = requestPath(request);
      if (!path.startsWith('/api/') && path !== '/api') return;
      const route = `${request.method} ${path}`;
      if (PUBLIC_ROUTES.has(route) || PUBLIC_PATTERNS.some((pattern) => pattern.test(route))) return;
      if (request.headers.authorization === undefined && OPTIONAL_ROUTES.has(route)) return;
      const found = this.signedIn(request);
      const { user } = found;
      request.user = user;
      request.signInId = found.signInId;
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        const retry = this.userWrites.take(user.id);
        if (retry > 0) throw tooFast("You're making changes too quickly.", retry);
      }
    });
    // The check above runs before the body arrives, and a client can send the body as late as it likes. A sign-in that
    // ended in between must not change anything, such as make a return link after the person ended all of theirs.
    app.addHook('preHandler', async (request) => {
      const id = request.signInId;
      if (id === null || this.signIns.isActive(id)) return;
      throw this.refusal(id) ?? tokenNeeded();
    });
  }

  /**
   * Finds the user whose token a request's `Authorization` header has.
   *
   * @param request - The request.
   * @returns The user and the ID of the browser's sign-in.
   * @throws ApiError `unauthorized` with no token or an unknown one, and what {@link Auth.authenticate} throws.
   */
  private signedIn(request: FastifyRequest): { user: User; signInId: string } {
    const header = request.headers.authorization;
    const match = typeof header === 'string' ? /^Bearer\s+(\S+)$/i.exec(header) : null;
    const token = match?.[1];
    const found = token === undefined ? null : this.authenticate(token, request.clientIp);
    if (found === null) throw tokenNeeded();
    return found;
  }

  /**
   * Returns the user of a request to a public route, for a route that treats a visitor with a profile differently.
   *
   * @param request - The request.
   * @returns The user, or `null` for a request with no token.
   * @throws ApiError `unauthorized`, `token_retired`, or `signed_out_elsewhere` for a token that doesn't work.
   */
  visitor(request: FastifyRequest): User | null {
    return request.headers.authorization === undefined ? null : this.signedIn(request).user;
  }

  /**
   * The problem for a sign-in that doesn't work, or `null` for an ID that the server doesn't know. While the server deletes
   * the user, the sign-in hasn't ended yet, and a browser that hears `unauthorized` forgets its token for good.
   */
  private refusal(id: string): ApiError | null {
    if (this.signIns.isOnHold(id)) return new ApiError('session_busy', 'Wait a moment and try again.');
    return this.endedProblem(id);
  }

  /** The problem for a sign-in that something other than its own browser ended, or `null` for any other ID. */
  private endedProblem(id: string): ApiError | null {
    switch (this.signIns.endedBy(id)) {
      case 'rejoin':
        return tokenRetired();
      case 'signed_out':
        return signedOutElsewhere();
      case 'limit':
        return signedOutElsewhere(this.signIns.limit);
      case null:
        return null;
    }
  }

  /**
   * Finds the user a token belongs to, counting a failure against the address.
   *
   * @param token - The token.
   * @param address - The client's address.
   * @returns The user and the ID of the browser's sign-in, or `null` for an unknown token.
   * @throws ApiError `rate_limited` when the address has failed too often, `token_retired` or `signed_out_elsewhere`
   *   for a token that stopped working because of what happened in another browser, and `session_busy` while the server
   *   deletes the user.
   */
  authenticate(token: string, address: string): { user: User; signInId: string } | null {
    const key = addressKey(address);
    const blocked = this.failedAuth.peek(key);
    const signIn = token.length <= 200 ? this.signIns.find(token) : null;
    const user = signIn === null ? null : this.users.get(signIn.userId);
    if (signIn !== null && user !== null) return { user, signInId: signIn.id };
    const refusal = token.length <= 200 ? this.refusal(hashToken(token)) : null;
    if (refusal !== null) throw refusal;
    if (blocked > 0)
      throw rateLimited(
        // Waiting doesn't bring the sign-in back, so the sentence is the one for a sign-in that the server doesn't have.
        'This browser is signed out. Open your return link.',
        blocked,
        'unauthorized',
      );
    this.failedAuth.take(key);
    return null;
  }

  /**
   * Returns the request's user.
   *
   * @param request - The request.
   * @throws ApiError `unauthorized` on a route that skipped authentication.
   */
  user(request: FastifyRequest): User {
    if (request.user === null)
      throw new ApiError('unauthorized', 'Sign in with a valid user token to access this route.');
    return request.user;
  }
}

/** Builds the problem for a request with no token, or with one that doesn't work. */
function tokenNeeded(): ApiError {
  return new ApiError(
    'unauthorized',
    'Send your user token as Authorization: Bearer <token>.',
    {},
    { headers: { 'WWW-Authenticate': 'Bearer' } },
  );
}

/** Builds the problem for a token that a rejoin retired. */
function tokenRetired(): ApiError {
  return new ApiError(
    'token_retired',
    'A referee let this member rejoin from another browser, so this browser is signed out.',
    {},
    { headers: { 'WWW-Authenticate': 'Bearer' } },
  );
}

/**
 * Builds the problem for a token that stopped working because its user signed the browser out from another one, or signed
 * in at one browser too many.
 *
 * @param limit - The most browsers where a user can be signed in, when that ended the sign-in.
 */
export function signedOutElsewhere(limit?: number): ApiError {
  return new ApiError(
    'signed_out_elsewhere',
    limit === undefined
      ? 'Another browser signed this one out. To play here, copy a new return link there.'
      : `You can be signed in on ${limit} browsers at once, and this one had gone unused the longest. Open your return link.`,
    limit === undefined ? {} : { limit },
    { headers: { 'WWW-Authenticate': 'Bearer' } },
  );
}

/**
 * Builds a `rate_limited` problem with the `Retry-After` header.
 *
 * @param detail - What the client did too often.
 * @param retryAfter - The whole seconds until the client may try again.
 * @param reason - Which limit it is, for a limit that a client words apart from the others.
 */
export function rateLimited(detail: string, retryAfter: number, reason?: ProblemReason): ApiError {
  return new ApiError(
    'rate_limited',
    detail,
    { retry_after: retryAfter, ...(reason === undefined ? {} : { reason }) },
    { headers: { 'Retry-After': String(retryAfter) } },
  );
}

/**
 * A refusal that says what the person did too often, and then how long to wait.
 *
 * @param cause - What they did, as a sentence.
 * @param retryAfter - The whole seconds until the request can succeed.
 * @param reason - The cause that the browser words by itself, if any.
 */
export function tooFast(cause: string, retryAfter: number, reason?: ProblemReason): ApiError {
  return rateLimited(`${cause} ${waitFor(retryAfter)}`, retryAfter, reason);
}

/**
 * Counts a visitor's read of the rules reference against the limit of their address. A read by a signed-in user has no
 * limit.
 *
 * @param ctx - The server's services.
 * @param request - The request, after the token check.
 * @throws ApiError `rate_limited` when the address has read too much.
 */
export function limitVisitorRead(ctx: Context, request: FastifyRequest): void {
  if (request.user !== null) return;
  const retry = ctx.limits.visitorReads.take(addressKey(request.clientIp));
  if (retry > 0) throw tooFast('Too many tries.', retry);
}

/**
 * The refusal of a person in a game with no referee who rolls characters faster than the server allows.
 *
 * @param retryAfter - The whole seconds until the person may roll again.
 */
export function rollingTooFast(retryAfter: number): ApiError {
  return tooFast("You're rolling too quickly.", retryAfter, 'rolling_fast');
}
