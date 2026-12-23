import type { ActedFirst, Command, PlayerView, Rejection } from '@bxvtt/shared/protocol';
import { contextFromPlayerView, describeRejectionsText } from '@bxvtt/shared/text';
import type { Context } from '../context';
import { num, str } from '../db';
import { RateLimiter } from '../util';
import { type CommandInfo, memberOf } from './classify';
import type { LiveGame } from './service';

/** The most refusals of one person that the feed takes, for a person who tries a stuck door again and again. */
const REFUSALS_PER_PERSON = { capacity: 10, windowMs: 60_000 };
/** How many of the newest feed entries the server searches for the command that came first. */
const ENTRIES_SEARCHED = 50;

/** Adds every string in a value to a set, with the keys of its objects. */
function addStrings(value: unknown, found: Set<string>): Set<string> {
  if (typeof value === 'string') found.add(value);
  else if (Array.isArray(value)) for (const each of value) addStrings(each, found);
  else if (typeof value === 'object' && value !== null) {
    for (const [key, each] of Object.entries(value)) addStrings(each, addStrings(key, found));
  }
  return found;
}

/**
 * Whether a refusal repeats something that the sender wrote. A rejection can hold an ID from the command, and an ID
 * that is neither in the players' view nor a word of the command's schema can be any text.
 */
function repeatsSender(
  rejections: readonly Rejection[],
  command: Command,
  view: PlayerView,
  info: CommandInfo,
): boolean {
  const known = addStrings(view, new Set());
  const { command_type: _type, ...fields } = command;
  const written = [...addStrings(Object.values(fields), new Set())].filter(
    (text) => text !== '' && !known.has(text) && !info.schemaWords.has(text),
  );
  if (written.length === 0) return false;
  const refused = [...addStrings(rejections, new Set())];
  return written.some((text) => refused.some((each) => each.includes(text)));
}

/** Tells everyone in a game with no referee when the game refuses something that a person tried for the party. */
export class SharedRefusals {
  private readonly limiter = new RateLimiter(REFUSALS_PER_PERSON);
  /** The last refusal that the feed took from each person, so that one repeated at the same revision adds nothing. */
  private readonly last = new Map<string, string>();

  /**
   * @param ctx - The server's services.
   */
  constructor(private readonly ctx: Context) {}

  /**
   * Adds a refused decision of the party to the feed. A refused order for one member stays with its sender, and so does
   * every refusal at a refereed table.
   *
   * @param live - The game, which the refusal left as it was.
   * @param userId - Who tried.
   * @param command - The command.
   * @param info - The command's class.
   * @param rejections - Why bxapi refused it.
   */
  share(
    live: LiveGame,
    userId: string,
    command: Command,
    info: CommandInfo,
    rejections: readonly Rejection[],
  ): void {
    const { tableId } = live;
    if (info.class !== 'party' || memberOf(command, info.memberField) !== undefined) return;
    if (rejections.length === 0 || this.ctx.tables.isRefereed(tableId)) return;
    if (repeatsSender(rejections, command, live.view, info)) return;
    const refusal = describeRejectionsText(rejections, contextFromPlayerView(live.view), {
      command: command.command_type,
    });
    const person = `${tableId} ${userId}`;
    const said = JSON.stringify([live.sessionId, live.revision, command.command_type, refusal]);
    if (this.last.get(person) === said || this.limiter.take(person) > 0) return;
    this.last.set(person, said);
    this.ctx.feed.system(tableId, userId, 'action_refused', { command_type: command.command_type, refusal });
  }

  /**
   * Forgets a table that was deleted.
   *
   * @param tableId - The table.
   */
  forgetTable(tableId: string): void {
    for (const key of this.last.keys()) if (key.startsWith(`${tableId} `)) this.last.delete(key);
  }
}

/**
 * The first command that someone else sent after the state a person acted on, so the person's screen can say who came
 * first.
 *
 * @param ctx - The server's services.
 * @param live - The game now.
 * @param expected - The revision the person acted on.
 * @param userId - The person.
 * @returns Who sent the command and its feed entry, or `null` when nobody else moved the game on.
 */
export function firstToAct(
  ctx: Context,
  live: Pick<LiveGame, 'tableId' | 'sessionId'>,
  expected: number,
  userId: string,
): ActedFirst | null {
  const rows = ctx.db.all(
    `SELECT seq, user_id FROM (
       SELECT seq, user_id, data_json FROM feed
       WHERE table_id = ? AND kind = 'game' AND visibility = 'everyone' ORDER BY seq DESC LIMIT ?)
     WHERE user_id IS NOT NULL AND user_id <> ?
       AND json_extract(data_json, '$.session_id') = ? AND json_extract(data_json, '$.revision') > ?
     ORDER BY seq LIMIT 1`,
    live.tableId,
    ENTRIES_SEARCHED,
    userId,
    live.sessionId,
    expected,
  );
  const [row] = rows;
  return row === undefined ? null : { user_id: str(row, 'user_id'), seq: num(row, 'seq') };
}
