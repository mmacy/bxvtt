import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { CreateUserResponse, ReturnLink, RevokeReturnLinksResponse, User } from '@bxvtt/shared/protocol';
import { RETURN_SECRET_PREFIX, ReturnLinkRequest } from '@bxvtt/shared/protocol';
import { rateLimited } from './auth';
import type { Context } from './context';
import { str } from './db';
import { ApiError, parseBody } from './errors';
import { hashToken, now, secretsEqual } from './ids';
import { addressKey } from './util';

/** How many characters of a hash find its row. The rest is compared in constant time. */
const LOOKUP_LENGTH = 16;

/**
 * Return links: secrets that sign their maker in from another browser, with nobody's approval. See the protocol's
 * `return-links.ts` for the flow. The database keeps only a hash of each secret.
 *
 * Everything about return links is in this module, its protocol file, and the `return_links` table. The browsers where a
 * user is signed in are in `sign-ins.ts`, which knows nothing about links.
 */
export class ReturnLinks {
  /**
   * @param ctx - The server's services.
   */
  constructor(private readonly ctx: Context) {}

  /**
   * Makes a link for a user, and ends the user's oldest one when there are too many.
   *
   * @param userId - The user ID.
   * @returns The secret, which the server never shows again.
   */
  create(userId: string): string {
    const { db, config } = this.ctx;
    const secret = `${RETURN_SECRET_PREFIX}${randomBytes(32).toString('base64url')}`;
    const hash = hashToken(secret);
    db.transaction(() => {
      db.run(
        'INSERT INTO return_links (user_id, lookup, secret_hash, created_at) VALUES (?, ?, ?, ?)',
        userId,
        hash.slice(0, LOOKUP_LENGTH),
        hash,
        now(),
      );
      db.run(
        `DELETE FROM return_links WHERE user_id = ? AND id NOT IN
          (SELECT id FROM return_links WHERE user_id = ? ORDER BY id DESC LIMIT ?)`,
        userId,
        userId,
        config.quotas.returnLinksPerUser,
      );
    });
    return secret;
  }

  /**
   * Ends every link of a user. The browsers where the user is signed in stay signed in.
   *
   * @param userId - The user ID.
   */
  turnOff(userId: string): void {
    this.ctx.db.run('DELETE FROM return_links WHERE user_id = ?', userId);
  }

  /**
   * Ends every link of a user and every sign-in but one, for a person whose link leaked. Nothing runs between the two, so
   * nobody can sign in with a link, or make one, in between.
   *
   * @param userId - The user ID.
   * @param keep - The ID of the sign-in that stays.
   * @returns How many browsers it signed out.
   */
  revoke(userId: string, keep: string): number {
    this.turnOff(userId);
    return this.ctx.signIns.endOthers(userId, keep);
  }

  /**
   * Finds the user whose link a request's body has, counting a link that doesn't work against the address. A link that
   * works opens even from an address that is over the limit: many people can share one address, and one of them must not
   * keep the others out. The secret is too long to guess, so this tells a guesser nothing.
   *
   * @param request - The request.
   * @returns The user.
   * @throws ApiError `return_link_invalid` for every link that doesn't work, whatever the reason, and `rate_limited`
   *   instead after too many of them.
   */
  open(request: FastifyRequest): User {
    const { secret } = parseBody(ReturnLinkRequest, request);
    const hash = hashToken(secret);
    const row = this.ctx.db
      .all('SELECT user_id, secret_hash FROM return_links WHERE lookup = ?', hash.slice(0, LOOKUP_LENGTH))
      .find((candidate) => secretsEqual(str(candidate, 'secret_hash'), hash));
    const userId = row === undefined ? null : str(row, 'user_id');
    const user = userId === null || this.ctx.signIns.isPaused(userId) ? null : this.ctx.users.get(userId);
    if (user === null) {
      const detail = "That return link doesn't work. Copy a new one in a browser where you still play.";
      const retry = this.ctx.limits.returnLinks.take(addressKey(request.clientIp));
      // The wait changes nothing for the person, whose link will still not work after it.
      if (retry > 0) throw rateLimited(detail, retry, 'return_link_invalid');
      throw new ApiError('return_link_invalid', detail);
    }
    return user;
  }

  /**
   * Signs a request's sender in as the user whose link its body has.
   *
   * @param request - The request.
   * @returns The user and the browser's new token.
   * @throws ApiError what {@link ReturnLinks.open} throws, and `rate_limited` after too many sign-ins of the user.
   */
  signIn(request: FastifyRequest): CreateUserResponse {
    const user = this.open(request);
    const retry = this.ctx.limits.returnLinks.take(user.id);
    if (retry > 0) {
      const minutes = Math.ceil(retry / 60);
      throw rateLimited(
        `Too many sign-ins in a short while. Wait ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, then open your return link again.`,
        retry,
        'return_link_fast',
      );
    }
    return { user, token: this.ctx.signIns.add(user.id) };
  }
}

/**
 * Registers the return link routes: `POST` and `DELETE /api/users/me/return-links` and
 * `POST /api/users/me/return-links/revoke` for the links' maker, and `POST /api/return-links/lookup` and
 * `POST /api/return-links/sign-in`, which need no token.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerReturnLinkRoutes(app: FastifyInstance, ctx: Context): void {
  app.post('/api/users/me/return-links', async (request, reply) => {
    const secret = ctx.returnLinks.create(ctx.auth.user(request).id);
    return reply.status(201).send({ secret } satisfies ReturnLink);
  });

  app.delete('/api/users/me/return-links', async (request, reply) => {
    ctx.returnLinks.turnOff(ctx.auth.user(request).id);
    return reply.status(204).send();
  });

  app.post('/api/users/me/return-links/revoke', async (request) => {
    const user = ctx.auth.user(request);
    const signedOut = request.signInId === null ? 0 : ctx.returnLinks.revoke(user.id, request.signInId);
    request.log.info({ user: user.id, signedOut }, 'return links off, and signed out of the other browsers');
    return { signed_out: signedOut } satisfies RevokeReturnLinksResponse;
  });

  app.post('/api/return-links/lookup', async (request) => ctx.returnLinks.open(request));

  app.post('/api/return-links/sign-in', async (request, reply) => {
    const signedIn = ctx.returnLinks.signIn(request);
    request.log.info({ user: signedIn.user.id }, 'signed in with a return link');
    return reply.status(201).send(signedIn);
  });
}
