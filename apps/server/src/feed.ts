import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  DiceRollResponse,
  EntryNames,
  FeedEntry,
  FeedPage,
  FeedVisibility,
  GameEvent,
  IsMember,
  Role,
  SystemNoticeCode,
  User,
} from '@bxvtt/shared/protocol';
import {
  FeedQuery,
  LIMITS,
  memberTest,
  parseRollCommand,
  PostFeedRequest,
  redactForPlayers,
} from '@bxvtt/shared/protocol';
import type { RecordedRejection } from '@bxvtt/shared/text';
import { initiativeWin } from '@bxvtt/shared/text';
import { callBxapi } from './bxapi';
import type { Context } from './context';
import type { Row } from './db';
import { json, num, str, strOrNull } from './db';
import { ApiError, parseBody, parseQuery } from './errors';
import { now } from './ids';
import { tooFast } from './auth';

/** The fields every feed entry has, which the store fills in. */
type BaseField = 'seq' | 'created_at' | 'user_id' | 'visibility' | 'to';
/** The kind-specific fields of a feed entry, without the fields every entry has. */
export type EntryBody = FeedEntry extends infer Entry
  ? Entry extends FeedEntry
    ? Omit<Entry, BaseField>
    : never
  : never;

/** A new feed entry. `referee` is a fuller copy that referees read instead of `body`. */
export interface NewFeedEntry {
  userId: string | null;
  visibility: FeedVisibility;
  to?: string[];
  body: EntryBody;
  referee?: EntryBody;
}

/**
 * Puts the side that won each side initiative roll into a player's copy that was stored without the monsters' total, as
 * older releases did. The winner comes from the referee's copy of the same roll, and nothing else does. A copy that lists no monster that
 * rolled gets none, so it never says that something the party couldn't see did.
 *
 * @param events - The player's copy of an entry's events.
 * @param refereeJson - The referee's copy of the entry, as stored, or `null` when the server has none.
 * @param isMember - Whether an ID is a party member's.
 * @returns The events, with the winners that the referee's copy states.
 */
function withWinners(events: GameEvent[], refereeJson: string | null, isMember: IsMember): GameEvent[] {
  const rolls = (from: GameEvent[]) =>
    from.flatMap((event) =>
      event.event_type === 'initiative_rolled' || event.event_type === 'tactical_initiative_rolled'
        ? [event]
        : [],
    );
  const lacksWinner = (event: ReturnType<typeof rolls>[number]) =>
    event.mode === 'side' &&
    event.winner === undefined &&
    event.entries.find((entry) => entry.key === 'monsters')?.total === undefined;
  const ours = rolls(events);
  if (refereeJson === null || !ours.some(lacksWinner)) return events;
  const referee = JSON.parse(refereeJson) as EntryBody;
  if (referee.kind !== 'game') return events;
  const theirs = rolls(referee.events.filter((event) => event.visibility === 'player'));
  // Without a roll for each roll, nothing says which is which.
  if (theirs.length !== ours.length) return events;
  const found = new Map<GameEvent, GameEvent>();
  ours.forEach((event, index) => {
    const whole = theirs[index];
    if (!lacksWinner(event) || whole === undefined) return;
    const winner = initiativeWin(whole, isMember)?.side;
    const copy = { ...event, ...(winner === undefined ? {} : { winner }) };
    if (initiativeWin(copy, isMember) !== null) found.set(event, copy);
  });
  return events.map((event) => found.get(event) ?? event);
}

/** The path parameters of a feed route. */
const TableParams = z.object({ tableId: z.string() });

/**
 * Whether a reader may see a feed entry.
 *
 * @param visibility - The entry's visibility.
 * @param to - The whisper recipients.
 * @param authorId - The entry's author.
 * @param userId - The reader.
 * @param role - The reader's role.
 */
export function canSeeEntry(
  visibility: FeedVisibility,
  to: string[],
  authorId: string | null,
  userId: string,
  role: Role,
): boolean {
  if (visibility === 'everyone') return true;
  if (visibility === 'referees') return role === 'referee';
  return authorId === userId || to.includes(userId);
}

/**
 * The table's feed: one persisted, chronological log of chat, whispers, dice rolls, game results, and system
 * notices. It stores a player copy and a referee copy of each game entry, and serves each reader the copy their
 * role may read.
 */
export class FeedStore {
  /**
   * @param ctx - The server's services.
   */
  constructor(private readonly ctx: Context) {}

  /**
   * Stores an entry and sends it to every connection that may read it.
   *
   * @param tableId - The table ID.
   * @param entry - The entry.
   * @param afterCommit - Queue the notice until the caller commits the transaction.
   * @returns The stored entry's `seq`.
   */
  append(tableId: string, entry: NewFeedEntry, afterCommit?: Array<() => void>): number {
    const to = entry.to ?? [];
    const createdAt = now();
    // Nobody in a game with no referee may read a referee's copy, so the server doesn't keep one.
    const referee = this.ctx.tables.isRefereed(tableId) ? entry.referee : undefined;
    this.ctx.db.run(
      `INSERT INTO feed (table_id, kind, user_id, visibility, to_json, created_at, data_json, referee_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      tableId,
      entry.body.kind,
      entry.userId,
      entry.visibility,
      JSON.stringify(to),
      createdAt,
      JSON.stringify(entry.body),
      referee === undefined ? null : JSON.stringify(referee),
    );
    const seq = num(this.ctx.db.get('SELECT last_insert_rowid() AS seq') ?? { seq: 0 }, 'seq');
    const base = { seq, created_at: createdAt, user_id: entry.userId, visibility: entry.visibility, to };
    const push = () =>
      this.ctx.hub.send(tableId, ({ userId, role }) => {
        if (!canSeeEntry(entry.visibility, to, entry.userId, userId, role)) return null;
        const body = role === 'referee' && referee !== undefined ? referee : entry.body;
        return { type: 'feed', entry: { ...base, ...body } as FeedEntry };
      });
    if (afterCommit) afterCommit.push(push);
    else push();
    return seq;
  }

  /**
   * The `seq` of a table's newest entry, or 0 when it has none.
   *
   * @param tableId - The table ID.
   */
  newest(tableId: string): number {
    const row = this.ctx.db.get('SELECT coalesce(max(seq), 0) AS seq FROM feed WHERE table_id = ?', tableId);
    return num(row ?? { seq: 0 }, 'seq');
  }

  /**
   * Adds a system notice that everyone at the table sees.
   *
   * @param tableId - The table ID.
   * @param userId - The user whose action caused it, or `null`.
   * @param code - What happened.
   * @param params - IDs and labels for the client's sentence.
   */
  system(
    tableId: string,
    userId: string | null,
    code: SystemNoticeCode,
    params: Record<string, string | number | boolean | null>,
  ): void {
    this.append(tableId, { userId, visibility: 'everyone', body: { kind: 'system', code, params } });
  }

  /**
   * Adds a notice that the game refused something a person tried for the party.
   *
   * @param tableId - The table ID.
   * @param userId - The person.
   * @param commandType - What they tried.
   * @param rejections - Why the game refused it, from `recordRejections`.
   * @param names - The names for the IDs in the rejections.
   */
  refused(
    tableId: string,
    userId: string,
    commandType: string,
    rejections: RecordedRejection[],
    names: EntryNames,
  ): void {
    const params = { command_type: commandType };
    const body = { kind: 'system', code: 'action_refused', params, rejections, names } as const;
    this.append(tableId, { userId, visibility: 'everyone', body });
  }

  /**
   * Adds a system notice that only referees see, for what the players shouldn't know before the referee plays it.
   *
   * @param tableId - The table ID.
   * @param userId - The user whose action caused it, or `null`.
   * @param code - What happened.
   * @param params - IDs and labels for the client's sentence.
   */
  refereeNotice(
    tableId: string,
    userId: string | null,
    code: SystemNoticeCode,
    params: Record<string, string | number | boolean | null>,
  ): void {
    this.append(tableId, { userId, visibility: 'referees', body: { kind: 'system', code, params } });
  }

  /**
   * Reads a page of the feed for one reader.
   *
   * @param tableId - The table ID.
   * @param userId - The reader.
   * @param role - The reader's role.
   * @param query - `after` or `before`, and `limit`.
   */
  page(tableId: string, userId: string, role: Role, query: FeedQuery): FeedPage {
    const limit = query.limit ?? 50;
    // A notice that names an adventure is for referees. The server stored one for everyone until it kept them back,
    // so a player's read leaves out any that are still stored that way.
    const visible = `((f.visibility = 'everyone'
        AND NOT (:is_referee = 0 AND f.kind = 'system'
          AND json_extract(f.data_json, '$.code') = 'adventure_uploaded'))
      OR (f.visibility = 'referees' AND :is_referee = 1)
      OR (f.visibility = 'users' AND (f.user_id = :user_id
          OR EXISTS (SELECT 1 FROM json_each(f.to_json) WHERE value = :user_id))))`;
    const params = {
      table_id: tableId,
      user_id: userId,
      is_referee: role === 'referee' ? 1 : 0,
      limit: limit + 1,
    };
    let rows: Row[];
    if (query.after !== undefined) {
      rows = this.ctx.db.allNamed(
        `SELECT * FROM feed f WHERE f.table_id = :table_id AND f.seq > :after AND ${visible}
         ORDER BY f.seq LIMIT :limit`,
        { ...params, after: query.after },
      );
    } else {
      rows = this.ctx.db
        .allNamed(
          `SELECT * FROM feed f WHERE f.table_id = :table_id AND f.seq < :before AND ${visible}
           ORDER BY f.seq DESC LIMIT :limit`,
          { ...params, before: query.before ?? Number.MAX_SAFE_INTEGER },
        )
        .reverse();
    }
    const hasMore = rows.length > limit;
    if (hasMore) {
      if (query.after !== undefined) rows = rows.slice(0, limit);
      else rows = rows.slice(1);
    }
    return { entries: rows.map((row) => this.toEntry(row, role)), has_more: hasMore };
  }

  private toEntry(row: Row, role: Role): FeedEntry {
    const refereeJson = strOrNull(row, 'referee_json');
    const body = (
      role === 'referee' && refereeJson !== null ? JSON.parse(refereeJson) : json(row, 'data_json')
    ) as EntryBody;
    if (body.kind === 'game' && body.clock_rounds === undefined) {
      // An entry from before the server recorded clocks. The server knows the clock of its current revision.
      body.clock_rounds = this.ctx.game.clockAt(str(row, 'table_id'), body.session_id, body.revision);
    }
    if (body.kind === 'game' && body.start_hour === undefined) {
      // An entry from before the server recorded start hours. An entry of the table's game takes the game's start
      // hour, which never changes. An entry of another game has none known and reads the elapsed clock.
      const startHour = this.ctx.game.startHourFor(str(row, 'table_id'), body.session_id);
      if (startHour !== null) body.start_hour = startHour;
    }
    if (body.kind === 'game' && body.names === undefined) {
      // An entry from before the server recorded names. Fill in what the server knows of its session now.
      const names = this.ctx.game.namesFor(str(row, 'table_id'), body.session_id, body.events);
      if (names !== undefined) body.names = names;
    }
    if (body.kind === 'game' && body.names !== undefined && body.names.levels === undefined) {
      // An entry from before the server recorded level names. An entry of the table's current game takes them from
      // the player view the server holds, because a level's name never changes during a game. The entry's own
      // events choose the levels, and only the levels on the party's map have a name. An entry of an earlier game
      // gets none, and an arrival is never filled in.
      const levels = this.ctx.game.levelNamesFor(str(row, 'table_id'), body.session_id, body.events);
      if (levels !== undefined) body.names.levels = levels;
    }
    if (body.kind === 'game' && body.names === undefined) {
      // An entry with no names, of an earlier session of the current game, such as one a restore replaced. The
      // server no longer knows that session's labels, but it still knows its levels' names.
      const levels = this.ctx.game.levelNamesFor(str(row, 'table_id'), body.session_id, body.events);
      if (levels !== undefined) body.names = { members: {}, groups: {}, monsters: {}, items: {}, levels };
    }
    if (body.kind === 'game' && role !== 'referee') {
      // A player's copy is redacted when it's written. An entry stored before the server left out the numbers
      // behind a monster's roll still holds them, so they come out again as the entry is read.
      const isMember = memberTest(Object.keys(body.names?.members ?? {}));
      const redacted = redactForPlayers(
        withWinners(body.events, refereeJson, isMember),
        body.messages ?? body.events.map(() => ''),
        isMember,
      );
      body.events = redacted.events;
      if (body.messages !== undefined) body.messages = redacted.messages;
    }
    return {
      seq: num(row, 'seq'),
      created_at: str(row, 'created_at'),
      user_id: strOrNull(row, 'user_id'),
      visibility: str(row, 'visibility') as FeedVisibility,
      to: json<string[]>(row, 'to_json'),
      ...body,
    } as FeedEntry;
  }

  /**
   * Posts a message from a member: chat, a whisper, or a dice roll.
   *
   * @param tableId - The table ID.
   * @param user - The author.
   * @param role - The author's role.
   * @param request - The parsed body.
   * @param requestId - The request ID, for bxapi's log.
   * @returns The stored entry, as the author sees it.
   */
  async post(
    tableId: string,
    user: User,
    role: Role,
    request: PostFeedRequest,
    requestId: string,
  ): Promise<FeedEntry> {
    const to = request.to === undefined ? [] : [...new Set(request.to)].filter((id) => id !== user.id);
    for (const recipient of to) {
      if (this.ctx.tables.roleOf(tableId, recipient) === null) {
        const detail = this.ctx.tables.words(
          tableId,
          'You can whisper only to members of this table.',
          'You can whisper only to friends in this game.',
        );
        const message = this.ctx.tables.words(tableId, 'Recipient is not a member of this table.', detail);
        throw new ApiError('validation_error', detail, { errors: [{ path: ['to'], message }] });
      }
    }
    if (request.to !== undefined && to.length === 0) {
      const detail = this.ctx.tables.words(
        tableId,
        'Choose at least one other table member to whisper to.',
        'Choose at least one friend to whisper to.',
      );
      throw new ApiError('validation_error', detail, {
        errors: [{ path: ['to'], message: 'Choose at least one other member.' }],
      });
    }
    const roll = parseRollCommand(request.text);
    const secret = request.secret === true || roll?.secret === true;
    if (secret && roll === null) {
      throw new ApiError('validation_error', 'Only dice rolls can be rolled in secret.', {
        errors: [{ path: ['secret'], message: 'Only a /roll message can be secret.' }],
      });
    }
    if (secret && role !== 'referee') {
      throw new ApiError(
        'referee_required',
        this.ctx.tables.words(
          tableId,
          'Only a referee can make a secret roll.',
          'Every roll in this game is open.',
        ),
      );
    }
    const visibility: FeedVisibility = to.length > 0 ? 'users' : secret ? 'referees' : 'everyone';
    let body: EntryBody;
    if (roll !== null) {
      const result = await callBxapi(() =>
        this.ctx.bxapi.post<DiceRollResponse>(
          '/v1/dice/roll',
          { expression: roll.expression },
          { requestId },
        ),
      );
      const first = result.rolls[0];
      body = {
        kind: 'roll',
        expression: result.expression,
        comment: roll.comment.slice(0, LIMITS.feedText),
        total: first?.total ?? 0,
        rolls: result.rolls,
        seed: result.seed,
        secret,
      };
    } else {
      body = { kind: 'chat', text: request.text };
    }
    const seq = this.append(tableId, { userId: user.id, visibility, to, body });
    const entry = this.page(tableId, user.id, role, { after: seq - 1, limit: 1 }).entries[0];
    if (entry === undefined) throw new Error('The feed entry just written is missing.');
    return entry;
  }
}

/**
 * Registers the feed routes: `GET` and `POST /api/tables/{table_id}/feed`.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerFeedRoutes(app: FastifyInstance, ctx: Context): void {
  app.get('/api/tables/:tableId/feed', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    const role = ctx.tables.requireMember(tableId, user);
    return ctx.feed.page(tableId, user.id, role, parseQuery(FeedQuery, request));
  });

  app.post('/api/tables/:tableId/feed', async (request, reply) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    const role = ctx.tables.requireMember(tableId, user);
    const body = parseBody(PostFeedRequest, request);
    const retry = ctx.limits.userPosts.take(user.id);
    if (retry > 0) throw tooFast("You're sending messages too quickly.", retry);
    return reply.status(201).send(await ctx.feed.post(tableId, user, role, body, request.id));
  });
}
