import type { Database } from './db';
import { str } from './db';
import { hashToken, newToken, now } from './ids';

/** How long the server remembers a retired token, in days. */
const RETIRED_TOKEN_DAYS = 90;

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
  private readonly connections = new Map<string, Set<() => void>>();
  private readonly paused = new Set<string>();

  /**
   * @param db - The database.
   * @param limit - The most browsers where one user is signed in.
   */
  constructor(
    private readonly db: Database,
    private readonly limit: number,
  ) {}

  /**
   * Signs a user in at one more browser, and out of the one that signed in first when there are too many.
   *
   * @param userId - The user ID.
   * @returns The browser's token, which the server never shows again.
   */
  add(userId: string): string {
    const token = newToken();
    this.db.run(
      'INSERT INTO user_tokens (token_hash, user_id, created_at) VALUES (?, ?, ?)',
      hashToken(token),
      userId,
      now(),
    );
    const newestFirst = this.idsOf(userId);
    for (const id of newestFirst.slice(this.limit)) this.end(id);
    return token;
  }

  /**
   * Finds the sign-in a token belongs to.
   *
   * @param token - The token.
   * @returns The sign-in, or `null` for an unknown token and for a user whose sign-ins are paused.
   */
  find(token: string): SignIn | null {
    return this.byId(hashToken(token));
  }

  /**
   * Whether a sign-in still works.
   *
   * @param id - The sign-in's ID.
   */
  isActive(id: string): boolean {
    return this.byId(id) !== null;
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
   */
  end(id: string): void {
    this.db.run('DELETE FROM user_tokens WHERE token_hash = ?', id);
    for (const close of [...(this.connections.get(id) ?? [])]) close();
  }

  /**
   * Signs a user out of every browser but one, and closes the connections those browsers opened.
   *
   * @param userId - The user ID.
   * @param keep - The ID of the sign-in that stays.
   */
  endOthers(userId: string, keep: string): void {
    for (const id of this.idsOf(userId)) if (id !== keep) this.end(id);
  }

  /** The IDs of a user's sign-ins, newest first. Sign-ins of the same second are in the order the server added them. */
  private idsOf(userId: string): string[] {
    return this.db
      .all(
        'SELECT token_hash FROM user_tokens WHERE user_id = ? ORDER BY created_at DESC, rowid DESC',
        userId,
      )
      .map((row) => str(row, 'token_hash'));
  }

  /**
   * Remembers how to close a connection that a sign-in opened, for {@link SignIns.end}.
   *
   * @param id - The sign-in's ID.
   * @param close - Closes the connection.
   * @returns A function that forgets the connection. Call it once the connection has closed.
   */
  connected(id: string, close: () => void): () => void {
    const open = this.connections.get(id) ?? new Set();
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
      this.db.run(
        "DELETE FROM retired_tokens WHERE retired_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?)",
        `-${RETIRED_TOKEN_DAYS} days`,
      );
      this.db.run(
        `INSERT OR REPLACE INTO retired_tokens (token_hash, user_id, retired_at)
          SELECT token_hash, user_id, ? FROM user_tokens WHERE user_id = ?`,
        now(),
        userId,
      );
      this.db.run('DELETE FROM user_tokens WHERE user_id = ?', userId);
      return this.add(userId);
    });
  }

  /**
   * Whether a rejoin ended a sign-in. Its token never authenticates again.
   *
   * @param id - The sign-in's ID.
   */
  isRetired(id: string): boolean {
    return this.db.get('SELECT 1 FROM retired_tokens WHERE token_hash = ?', id) !== undefined;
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
