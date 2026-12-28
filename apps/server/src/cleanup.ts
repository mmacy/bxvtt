import { BxapiProblem, isMissingSession, isUnreadableSession } from './bxapi';
import type { Context } from './context';
import { str } from './db';
import { now } from './ids';

/** A kind of bxapi resource the server may have to delete later. */
export type BxapiResourceKind = 'session' | 'save' | 'adventure' | 'character';

/** The bxapi path of each kind of resource. */
const PATHS: Record<BxapiResourceKind, string> = {
  session: '/v1/sessions/',
  save: '/v1/saves/',
  adventure: '/v1/adventures/',
  character: '/v1/characters/',
};

/**
 * Deletes what bxvtt no longer needs in bxapi, so bxapi's per-client storage doesn't fill with it:
 *
 * - Sessions that no table plays any more: the session a restore replaced, and the session of a game a referee
 *   ended. A bxapi save is a document of its own, and deleting its session leaves it, so every save still
 *   restores.
 * - Resources whose deletion failed while bxapi was down, such as the saves, sessions, and uploads of a deleted
 *   table. The server remembers each one and tries again.
 * - A person's own adventure that the person removed, once no game refers to it.
 *
 * It keeps a session that bxapi has but can't read until its table is deleted, so the host can still recover it.
 *
 * It never deletes what a table, a save, or a user can still reach: a table's current session, a save in the
 * table's list, an uploaded adventure of a table that still exists, a person's own adventure that the person keeps or
 * a game refers to, or a character its owner keeps.
 */
export class BxapiJanitor {
  /** The resources from {@link BxapiJanitor.hold} that something still uses. */
  private readonly held = new Set<string>();

  /**
   * @param ctx - The server's services.
   */
  constructor(private readonly ctx: Context) {}

  /**
   * Deletes a resource in bxapi, or remembers it to try again later. A resource bxapi no longer has counts as
   * deleted.
   *
   * @param kind - The kind of resource.
   * @param id - Its ID.
   * @returns Whether it's gone.
   */
  async remove(kind: BxapiResourceKind, id: string): Promise<boolean> {
    if (this.needsMap(kind, id)) {
      this.remember(kind, id);
      return false;
    }
    try {
      await this.ctx.bxapi.request('DELETE', `${PATHS[kind]}${encodeURIComponent(id)}`);
      return true;
    } catch (error) {
      if (error instanceof BxapiProblem && error.code === 'not_found') return true;
      this.ctx.log.warn({ err: error, kind, id }, 'could not delete a bxapi resource; will try again');
      this.remember(kind, id);
      return false;
    }
  }

  /**
   * Remembers a resource that is needed only for a moment, so the first sweep after the server stops in that moment deletes
   * it. Call {@link BxapiJanitor.release} when the moment is over.
   *
   * @param kind - The kind of resource.
   * @param id - Its ID.
   */
  hold(kind: BxapiResourceKind, id: string): void {
    this.held.add(id);
    this.remember(kind, id);
  }

  /**
   * Ends a {@link BxapiJanitor.hold}. It deletes the resource, unless something in bxvtt now refers to it.
   *
   * @param kind - The kind of resource.
   * @param id - Its ID.
   */
  async release(kind: BxapiResourceKind, id: string): Promise<void> {
    this.held.delete(id);
    if (this.stillReachable(kind, id) || (await this.remove(kind, id))) this.unremember(kind, id);
  }

  private needsMap(kind: BxapiResourceKind, id: string) {
    return kind === 'adventure' && !!this.ctx.db.get('SELECT 1 FROM leftovers WHERE map_adventure_id=?', id);
  }

  private remember(kind: BxapiResourceKind, id: string): void {
    this.ctx.db.run(
      'INSERT OR IGNORE INTO bxapi_garbage (kind, id, added_at) VALUES (?, ?, ?)',
      kind,
      id,
      now(),
    );
  }

  private unremember(kind: BxapiResourceKind, id: string): void {
    this.ctx.db.run('DELETE FROM bxapi_garbage WHERE kind = ? AND id = ?', kind, id);
  }

  /**
   * Deletes the sessions of a table that its game no longer plays, except the ones that bxapi can't read. The caller
   * holds the table's lock.
   *
   * @param tableId - The table ID.
   */
  async retireSessionsLocked(tableId: string): Promise<void> {
    const current = this.ctx.tables.game(tableId)?.sessionId ?? null;
    const readable = 'SELECT session_id FROM table_sessions WHERE table_id = ? AND unreadable = 0';
    for (const row of this.ctx.db.all(readable, tableId)) {
      const sessionId = str(row, 'session_id');
      if (sessionId === current || !(await this.mayDelete(tableId, sessionId))) continue;
      if (await this.remove('session', sessionId)) {
        this.ctx.db.run(
          'DELETE FROM table_sessions WHERE table_id = ? AND session_id = ?',
          tableId,
          sessionId,
        );
        this.unremember('session', sessionId);
      }
    }
  }

  /**
   * Whether the server may delete a session that a game no longer plays. It reads the session first, because the server may
   * have replaced it without a read since the last update of bxapi. It marks a session that bxapi can't read, and leaves
   * one that it couldn't check to the next {@link BxapiJanitor.sweep}.
   */
  async mayDelete(tableId: string, sessionId: string): Promise<boolean> {
    try {
      // bxapi answers for the session itself without loading it, and for its view only once it has.
      await this.ctx.bxapi.get(`${PATHS.session}${encodeURIComponent(sessionId)}/view`);
      return true;
    } catch (error) {
      if (isMissingSession(error)) return true;
      if (isUnreadableSession(error)) {
        this.ctx.tables.markUnreadable(tableId, sessionId, true);
        this.ctx.log.error(
          { err: error, table: tableId, session: sessionId },
          'bxapi cannot read the session',
        );
      } else {
        this.ctx.log.warn(
          { err: error, table: tableId, session: sessionId },
          'could not check a session before its deletion; will try again',
        );
      }
      return false;
    }
  }

  /**
   * Cleans up everything it can: the games with no referee that nobody used for a day, the sessions every table no longer
   * plays, and the deletions that failed before. It also brings the copies of the adventures' info up to date. The
   * server runs it at startup and every hour.
   *
   * @returns How many bxapi resources it deleted.
   */
  async sweep(): Promise<number> {
    await this.ctx.campaigns?.cleanup.sweep();
    if (this.ctx.campaigns)
      for (const row of this.ctx.db.all(
        "SELECT id FROM tables WHERE game_json->>'$.carry_on.answer.status'='unknown'",
      )) {
        const table = str(row, 'id');
        await this.ctx.game.locked(table, async () => {
          if (this.ctx.tables.row(table)) await this.ctx.campaigns?.load(table);
        });
      }
    await this.ctx.tables.removeUnused();
    let deleted = await this.ctx.personalAdventures.purge();
    await this.ctx.personalAdventures.refreshInfo({ again: true });
    const stale = this.ctx.db.all(
      `SELECT DISTINCT ts.table_id FROM table_sessions ts JOIN tables t ON t.id = ts.table_id
       WHERE ts.unreadable = 0 AND (t.session_id IS NULL OR t.session_id <> ts.session_id)`,
    );
    for (const row of stale) {
      const tableId = str(row, 'table_id');
      const before = this.countSessions(tableId);
      await this.ctx.game.locked(tableId, () => this.retireSessionsLocked(tableId));
      deleted += before - this.countSessions(tableId);
    }
    for (const row of this.ctx.db.all('SELECT kind, id FROM bxapi_garbage')) {
      const kind = str(row, 'kind') as BxapiResourceKind;
      const id = str(row, 'id');
      if (this.held.has(id) || this.needsMap(kind, id)) continue;
      this.unremember(kind, id);
      if (this.stillReachable(kind, id)) continue;
      if (await this.remove(kind, id)) deleted += 1;
    }
    return deleted;
  }

  private countSessions(tableId: string): number {
    return this.ctx.db.all('SELECT session_id FROM table_sessions WHERE table_id = ?', tableId).length;
  }

  /** Whether something in bxvtt still refers to a resource, so it must stay. */
  private stillReachable(kind: BxapiResourceKind, id: string): boolean {
    switch (kind) {
      case 'session':
        return (
          this.ctx.db.get('SELECT 1 FROM tables WHERE session_id = ?', id) !== undefined ||
          // An earlier deletion failed, and bxapi can't read the session since.
          this.ctx.db.get('SELECT 1 FROM table_sessions WHERE session_id = ? AND unreadable = 1', id) !==
            undefined
        );
      case 'save':
        return this.ctx.db.get('SELECT 1 FROM saves WHERE id = ?', id) !== undefined;
      case 'adventure':
        return (
          this.ctx.db.get('SELECT 1 FROM adventures WHERE id = ?', id) !== undefined ||
          this.ctx.db.get('SELECT 1 FROM samples WHERE adventure_id = ?', id) !== undefined ||
          this.ctx.db.get('SELECT 1 FROM personal_adventures WHERE id = ?', id) !== undefined
        );
      case 'character':
        return this.ctx.db.get('SELECT 1 FROM characters WHERE id = ?', id) !== undefined;
    }
  }
}
