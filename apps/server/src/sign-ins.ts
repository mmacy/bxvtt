import type { Database } from './db';
import { str } from './db';
import { hashToken, newToken, now } from './ids';
import type { Clock } from './util';

/** How long the server remembers why a token stopped working, in days. */
const RETIRED_TOKEN_DAYS = 90;
/** How old the time of a sign-in's last use gets before the server writes a new one. */
const USE_GAP_MS = 60 * 60_000;

/**
 * What ended a sign-in, when it wasn't its own browser: `rejoin` for a referee's approval of a rejoin request, `signed_out`
 * for the user's request from another browser, and `limit` for one sign-in too many.
 */
export type EndedBy = 'rejoin' | 'signed_out' | 'limit';

/** One browser's sign-in. */
export interface SignIn {
  /** Identifies the sign-in: the hash of its token. */
  id: string;
  userId: string;
}

/**
 * The browsers where each user is signed in. Each one has a token of its own, of which the database keeps only a hash,
 * so signing one out leaves the others signed in.
 */
export class SignIns {
  /** What ends the open connections of each sign-in. */
  private readonly connections = new Map<string, Set<(endedBy: EndedBy | null) => void>>();
  private readonly paused = new Set<string>();

  /**
   * @param db - The database.
   * @param limit - The most browsers where one user is signed in.
   * @param clock - The clock that says when a sign-in was last used.
   */
  constructor(
    private readonly db: Database,
    readonly limit: number,
    private readonly clock: Clock,
  ) {}

  /**
   * Signs a user in at one more browser, and out of the one that was unused longest when there are too many. A browser
   * with an open connection is in use.
   *
   * @param userId - The user ID.
   * @returns The browser's token, which the server never shows again.
   */
  add(userId: string): string {
    const token = newToken();
    const added = hashToken(token);
    this.db.run(
      'INSERT INTO user_tokens (token_hash, user_id, created_at, last_used_at) VALUES (?, ?, ?, ?)',
      added,
      userId,
      now(),
      now(this.clock.now()),
    );
    const others = this.idsOf(userId).filter((id) => id !== added);
    const inUseFirst = [
      ...others.filter((id) => this.connections.has(id)),
      ...others.filter((id) => !this.connections.has(id)),
    ];
    for (const id of inUseFirst.slice(Math.max(0, this.limit - 1))) this.end(id, 'limit');
    return token;
  }

  /**
   * Notes that a browser uses its sign-in now. The server writes the time at most once in {@link USE_GAP_MS}.
   *
   * @param id - The sign-in's ID.
   */
  used(id: string): void {
    const at = this.clock.now();
    this.db.run(
      'UPDATE user_tokens SET last_used_at = ? WHERE token_hash = ? AND last_used_at < ?',
      now(at),
      id,
      now(at - USE_GAP_MS),
    );
  }

  /**
   * Finds the sign-in a token belongs to, and notes that it was used.
   *
   * @param token - The token.
   * @returns The sign-in, or `null` for an unknown token and for a user whose sign-ins are paused.
   */
  find(token: string): SignIn | null {
    const found = this.byId(hashToken(token));
    if (found !== null) this.used(found.id);
    return found;
  }

  /**
   * Whether a sign-in still works.
   *
   * @param id - The sign-in's ID.
   */
  isActive(id: string): boolean {
    return this.byId(id) !== null;
  }

  /**
   * Whether a sign-in is refused only while the server deletes its user. It works again if the deletion fails.
   *
   * @param id - The sign-in's ID.
   */
  isOnHold(id: string): boolean {
    const row = this.db.get('SELECT user_id FROM user_tokens WHERE token_hash = ?', id);
    return row !== undefined && this.paused.has(str(row, 'user_id'));
  }

  private byId(id: string): SignIn | null {
    const row = this.db.get('SELECT user_id FROM user_tokens WHERE token_hash = ?', id);
    if (row === undefined) return null;
    const userId = str(row, 'user_id');
    return this.paused.has(userId) ? null : { id, userId };
  }

  /**
   * Signs one browser out: its token stops working, and its connections close. The user stays signed in everywhere else.
   *
   * @param id - The sign-in's ID.
   * @param endedBy - What ended it when it wasn't its own browser. The server remembers it for a while, so the browser
   *   learns why its token stopped working.
   */
  end(id: string, endedBy: EndedBy | null = null): void {
    if (endedBy !== null) this.remember('token_hash', id, endedBy);
    this.db.run('DELETE FROM user_tokens WHERE token_hash = ?', id);
    for (const close of [...(this.connections.get(id) ?? [])]) close(endedBy);
  }

  /** Records what is about to end some sign-ins, and forgets what ended others long ago. */
  private remember(column: 'token_hash' | 'user_id', value: string, endedBy: EndedBy): void {
    this.db.run(
      "DELETE FROM retired_tokens WHERE retired_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?)",
      `-${RETIRED_TOKEN_DAYS} days`,
    );
    this.db.run(
      `INSERT OR REPLACE INTO retired_tokens (token_hash, user_id, retired_at, ended_by)
        SELECT token_hash, user_id, ?, ? FROM user_tokens WHERE ${column} = ?`,
      now(),
      endedBy,
      value,
    );
  }

  /**
   * Signs a user out of every browser but one, and closes the connections those browsers opened.
   *
   * @param userId - The user ID.
   * @param keep - The ID of the sign-in that stays.
   * @returns How many browsers it signed out.
   */
  endOthers(userId: string, keep: string): number {
    const others = this.idsOf(userId).filter((id) => id !== keep);
    for (const id of others) this.end(id, 'signed_out');
    return others.length;
  }

  /**
   * The IDs of a user's sign-ins, last used first. Those last used in the same second are in the order that the server
   * added them, newest first.
   */
  private idsOf(userId: string): string[] {
    return this.db
      .all(
        'SELECT token_hash FROM user_tokens WHERE user_id = ? ORDER BY last_used_at DESC, rowid DESC',
        userId,
      )
      .map((row) => str(row, 'token_hash'));
  }

  /**
   * Remembers how to close a connection that a sign-in opened, for {@link SignIns.end}.
   *
   * @param id - The sign-in's ID.
   * @param close - Closes the connection. It receives what ended the sign-in, or `null` when its own browser did.
   * @returns A function that forgets the connection. Call it once the connection has closed.
   */
  connected(id: string, close: (endedBy: EndedBy | null) => void): () => void {
    const open = this.connections.get(id) ?? new Set<(endedBy: EndedBy | null) => void>();
    open.add(close);
    this.connections.set(id, open);
    return () => {
      open.delete(close);
      if (open.size === 0 && this.connections.get(id) === open) this.connections.delete(id);
    };
  }

  /**
   * Signs a user in at one browser and out of every other, for a rejoin request that a referee approved. The server
   * remembers the old tokens for a while, so a browser that still has one learns why it stopped working.
   *
   * @param userId - The user ID.
   * @returns The new token, which the server never shows again.
   */
  replaceAll(userId: string): string {
    return this.db.transaction(() => {
      this.remember('user_id', userId, 'rejoin');
      this.db.run('DELETE FROM user_tokens WHERE user_id = ?', userId);
      return this.add(userId);
    });
  }

  /**
   * What ended a sign-in from outside its own browser. Its token never authenticates again.
   *
   * @param id - The sign-in's ID.
   * @returns What ended it, or `null` for an ID that the server doesn't remember.
   */
  endedBy(id: string): EndedBy | null {
    const row = this.db.get('SELECT ended_by FROM retired_tokens WHERE token_hash = ?', id);
    if (row === undefined) return null;
    const endedBy = str(row, 'ended_by');
    return endedBy === 'signed_out' || endedBy === 'limit' ? endedBy : 'rejoin';
  }

  /**
   * Refuses a user's tokens while the server deletes the user. The rows stay, so a deletion that fails signs nobody out.
   *
   * @param userId - The user ID.
   * @returns A function that accepts the tokens again.
   */
  pause(userId: string): () => void {
    this.paused.add(userId);
    return () => {
      this.paused.delete(userId);
    };
  }

  /**
   * Whether the server is refusing a user's tokens now.
   *
   * @param userId - The user ID.
   */
  isPaused(userId: string): boolean {
    return this.paused.has(userId);
  }
}
