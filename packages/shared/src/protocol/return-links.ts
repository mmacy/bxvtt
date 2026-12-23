import { z } from 'zod';

/**
 * Return links: how a person signs in from another browser with nobody's approval.
 *
 * 1. In a browser where they're signed in, the person makes a link with `POST /api/users/me/return-links`. The server
 *    answers with a secret ({@link ReturnLink}), which it shows once, and the client builds the link with `returnLink`.
 *    The secret is after `#` in the address, so the browser never sends it when it opens the link.
 * 2. The page that the link opens reads the secret from its own address and posts it to
 *    `POST /api/return-links/lookup`, which answers with the `User` whose link it is, so the page can name them.
 * 3. When the person continues, the page posts the secret to `POST /api/return-links/sign-in`, which answers with a new
 *    token for that user (`CreateUserResponse`). Every other browser stays signed in.
 *
 * Anyone who has the link can sign in as that person until the person turns their links off with
 * `DELETE /api/users/me/return-links`. That ends every link and signs no browser out. `POST /api/users/me/sign-out-others`
 * signs out the browsers that already used one, and `POST /api/users/me/return-links/revoke` does both at once, for a link that
 * leaked. A person has at most 10 links, and
 * making another ends the oldest.
 *
 * A wrong secret, a link that has ended, and a link of a deleted user all get 404 `return_link_invalid`.
 */

/** What every return link's secret starts with. 43 URL-safe characters follow. */
export const RETURN_SECRET_PREFIX = 'bxr_';

/** Response of `POST /api/users/me/return-links`: the new link's secret, which the server shows only here. */
export const ReturnLink = z.object({ secret: z.string() });
/** Response of `POST /api/users/me/return-links`. */
export type ReturnLink = z.infer<typeof ReturnLink>;

/** Response of `POST /api/users/me/return-links/revoke`: how many other browsers the server signed out. */
export const RevokeReturnLinksResponse = z.object({ signed_out: z.number().int() });
/** Response of `POST /api/users/me/return-links/revoke`. */
export type RevokeReturnLinksResponse = z.infer<typeof RevokeReturnLinksResponse>;

/** Body of `POST /api/return-links/lookup` and `POST /api/return-links/sign-in`. Neither needs a token. */
export const ReturnLinkRequest = z.strictObject({ secret: z.string().min(1).max(200) });
/** Body of `POST /api/return-links/lookup` and `POST /api/return-links/sign-in`. */
export type ReturnLinkRequest = z.infer<typeof ReturnLinkRequest>;
