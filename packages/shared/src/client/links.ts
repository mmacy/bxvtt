import { RETURN_SECRET_PREFIX } from '../protocol';

/** What a person pasted into the field that takes an invite link or a return link. */
export type PastedLink =
  | { kind: 'return'; secret: string }
  | { kind: 'invite'; code: string }
  | { kind: 'empty' }
  | { kind: 'unknown' };

/** A return link's secret, with no other character of a secret on either side. */
const RETURN_SECRET = new RegExp(`(?<![\\w-])${RETURN_SECRET_PREFIX}[\\w-]{43}(?![\\w-])`);
/** The code in an invite link. */
const INVITE_PATH = /\/join\/([0-9A-Za-z-]+)/;
/** An invite code with no dashes or spaces. The server reads I and L as 1, and O as 0. */
const INVITE_CODE = /^[0-9A-TV-Z]{20}$/i;

/**
 * Builds a return link. The secret goes after `#`, so no request, log, or `Referer` header has it.
 *
 * @param origin - The server's address as this browser knows it, such as `https://table.example`.
 * @param secret - The secret from {@link BxvttClient.createReturnLink}.
 */
export function returnLink(origin: string, secret: string): string {
  return `${origin}/return#${secret}`;
}

/**
 * Tells an invite link from a return link, and reads what each one is for. The link's address doesn't matter, so a link
 * copied before the server's address changed still works. The text may also be an invite code or a secret alone.
 *
 * ```ts
 * const link = readPastedLink(field.value);
 * if (link.kind === 'return') await client.signInWithReturnLink(link.secret);
 * if (link.kind === 'invite') openInvite(link.code);
 * ```
 *
 * @param text - What the person pasted.
 */
export function readPastedLink(text: string): PastedLink {
  const pasted = text.trim();
  if (pasted === '') return { kind: 'empty' };
  const secret = RETURN_SECRET.exec(pasted)?.[0];
  if (secret !== undefined) return { kind: 'return', secret };
  const code = INVITE_PATH.exec(pasted)?.[1];
  if (code !== undefined) return { kind: 'invite', code };
  if (INVITE_CODE.test(pasted.replace(/[\s-]/g, ''))) return { kind: 'invite', code: pasted };
  return { kind: 'unknown' };
}
