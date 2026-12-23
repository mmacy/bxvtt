/**
 * The secret of the return link that this page is opening. It stays in memory, so the address, the browser's history, and
 * its storage don't have it. A reload forgets it, and the person opens the link again.
 */
let held: string | null = null;

/** Keeps the secret for the page at `/return`. */
export function holdReturnSecret(secret: string): void {
  held = secret;
}

/** The secret of the last return link that this page opened, or `null`. Send it only in the body of a request. */
export function heldReturnSecret(): string | null {
  return held;
}
