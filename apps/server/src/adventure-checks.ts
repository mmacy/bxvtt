import type { ReviewSummary } from '@bxvtt/shared/bxapi';
import type { AdventureCheck } from '@bxvtt/shared/protocol';
import { BxapiProblem, BxapiUnreachable } from './bxapi';
import type { Context } from './context';
import type { Row } from './db';
import { num, str } from './db';
import { checkHealth } from './health';

/** How the battles of a game run, which is the one rule of a new game that bxapi's review reads. */
type CombatMode = 'abstract' | 'tactical';

/** The query of every bxapi route that reviews an adventure for a game with no referee. */
export interface ReviewQuery {
  referee: 'absent';
  combat_mode: CombatMode;
}

/** The start of the key of an adventure file that comes with the server. The file's hash follows. */
const SAMPLE_KEY = 'sample:';

/** How long the server waits before it asks again about an adventure whose review failed. */
const RETRY_MS = 10 * 60_000;

/**
 * The key of a file that comes with the server. bxapi has no copy of the file until a table plays it, and the check of
 * a file that the host changes starts over.
 *
 * @param hash - The SHA-256 hash of the file.
 */
export function sampleKey(hash: string): string {
  return SAMPLE_KEY + hash;
}

/** What a browser may know of a review: its worst case, and how many things need a referee where the page says so. */
function verdictOf(row: Row): AdventureCheck | null {
  const needs_referee = num(row, 'needs_referee');
  if (num(row, 'unfinishable') > 0) return { verdict: 'unfinishable' };
  if (num(row, 'not_checked') > 0) return { verdict: 'not_checked', needs_referee };
  return needs_referee > 0 ? { verdict: 'some_gaps', needs_referee } : null;
}

/**
 * Whether each adventure can be played to its end with no referee, from bxapi's review of it. The server keeps the four
 * counts of a review and never its findings, which name rooms and creatures.
 *
 * Nobody waits for a review. A read answers with what the server has, and when that is missing or another version of the
 * engine made it, the server asks bxapi for the next reader, one adventure at a time. An adventure that nobody looks at is
 * never reviewed, so an update of the engine starts no burst of requests.
 *
 * When bxapi answers that it has no such adventure, the server doesn't ask again until it restarts. The mark stays in
 * memory, because a host can put bxapi's database back from a copy, which brings the adventure back.
 */
export class AdventureChecks {
  private readonly waiting = new Map<string, { key: string; mode: CombatMode }>();
  private readonly retryAt = new Map<string, number>();
  private readonly gone = new Set<string>();
  private readonly logged = new Set<string>();
  private running: Promise<void> | null = null;
  private closed = false;

  /**
   * @param ctx - The server's services.
   */
  constructor(private readonly ctx: Context) {}

  /**
   * The query for a review of an adventure that a person could start a game of.
   *
   * @param userId - The person, whose default settings a new game takes, or `null` for a visitor.
   */
  query(userId: string | null): ReviewQuery {
    return { referee: 'absent', combat_mode: this.ctx.tables.newGameSettings(userId).ruleset.combat_mode };
  }

  /**
   * What the server knows about an adventure. It asks bxapi in the background when it knows nothing, or only what another
   * version of the engine found.
   *
   * @param key - bxapi's ID of the adventure, or {@link sampleKey}.
   * @param mode - How the battles of the person's games run.
   * @param refresh - Whether to request a missing or stale review.
   * @returns The verdict, or `null` for an adventure with nothing to say, or with no review yet.
   */
  read(key: string, mode: CombatMode, refresh = true): AdventureCheck | null {
    const row = this.ctx.db.get(
      'SELECT * FROM adventure_checks WHERE adventure_key = ? AND combat_mode = ?',
      key,
      mode,
    );
    const { version } = this.ctx.engine;
    const current = row !== undefined && (version === null || str(row, 'engine_version') === version);
    if (!current && refresh) this.ask(key, mode);
    return row === undefined ? null : verdictOf(row);
  }

  /**
   * Keeps the counts of a review.
   *
   * @param key - bxapi's ID of the adventure, or {@link sampleKey}.
   * @param mode - The `combat_mode` of the review.
   * @param summary - The review's counts.
   * @returns False for an incomplete review. The upload still succeeds and the next read asks again.
   */
  keep(key: string, mode: CombatMode, summary: ReviewSummary): boolean {
    if (!summary) return false;
    const counts = [summary.unfinishable, summary.not_checked, summary.never_happens, summary.needs_referee];
    if (!counts.every((count) => Number.isSafeInteger(count) && count >= 0)) return false;
    this.ctx.db.run(
      `INSERT OR REPLACE INTO adventure_checks
         (adventure_key, combat_mode, engine_version, unfinishable, not_checked, never_happens, needs_referee)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      key,
      mode,
      this.ctx.engine.version ?? '',
      ...counts,
    );
    return true;
  }

  /** Waits until the server has asked for every review that it was going to ask for. */
  async settled(): Promise<void> {
    while (this.running !== null) await this.running;
  }

  /** Stops asking, before the database closes. */
  close(): void {
    this.closed = true;
    this.waiting.clear();
  }

  private ask(key: string, mode: CombatMode): void {
    const id = `${mode} ${key}`;
    if (this.closed || this.gone.has(id) || (this.retryAt.get(id) ?? 0) > this.ctx.config.clock.now()) return;
    this.waiting.set(id, { key, mode });
    this.running ??= this.run();
  }

  private async run(): Promise<void> {
    // Later than the read that asked, so the read answers first.
    await Promise.resolve();
    try {
      if (this.ctx.engine.version === null) await checkHealth(this.ctx);
      if (this.ctx.engine.version === null || this.ctx.engine.tooOld) this.waiting.clear();
      for (const [id, { key, mode }] of this.waiting) {
        try {
          const summary = await this.review(key, { referee: 'absent', combat_mode: mode });
          if (this.closed) break;
          if (summary !== null && !this.keep(key, mode, summary)) {
            throw new Error('bxapi returned an incomplete adventure review.');
          }
          this.retryAt.delete(id);
        } catch (error) {
          if (this.closed) break;
          this.failed(id, key, error);
        }
        this.waiting.delete(id);
      }
    } catch (error) {
      this.waiting.clear();
      this.ctx.log.warn({ err: error }, 'could not check the adventures');
    } finally {
      // In the same turn as the last look at `waiting`, so no read adds to a run that has ended.
      this.running = null;
    }
  }

  /** Asks bxapi for a review. `null` when the server no longer has the file. */
  private async review(key: string, query: ReviewQuery): Promise<ReviewSummary | null> {
    const { adventures, bxapi } = this.ctx;
    if (!key.startsWith(SAMPLE_KEY)) {
      const path = `/v1/adventures/${encodeURIComponent(key)}/review`;
      return (await bxapi.get<{ summary: ReviewSummary }>(path, { ...query })).summary;
    }
    const rawBody = await adventures.sampleText(key.slice(SAMPLE_KEY.length));
    if (rawBody === null) return null;
    const { review } = await bxapi.request<{ review?: { summary: ReviewSummary } | null }>(
      'POST',
      '/v1/adventures/validate',
      { rawBody, query: { ...query } },
    );
    if (!review) throw new Error('bxapi refused a file that comes with the server.');
    return review.summary;
  }

  private failed(id: string, key: string, error: unknown): void {
    const problem = error instanceof BxapiProblem ? error : null;
    if (problem?.code === 'not_found') {
      // What an earlier review found stays.
      this.gone.add(id);
      return;
    }
    this.retryAt.set(id, this.ctx.config.clock.now() + RETRY_MS);
    // A bxapi that is away or busy would fail the rest too. The next read asks for them again.
    if (error instanceof BxapiUnreachable || problem?.status === 429 || (problem?.status ?? 0) >= 500) {
      this.waiting.clear();
      return;
    }
    if (this.logged.has(id)) return;
    this.logged.add(id);
    // bxapi's message about a document can name its rooms, so the log has the code alone.
    const cause = problem === null ? { err: error } : { status: problem.status, code: problem.code };
    this.ctx.log.warn({ ...cause, adventure: key }, 'could not check an adventure; will try again');
  }
}
