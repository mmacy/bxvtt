import type { ActedFirst, CatalogOrder, Command, PlayerView, Rejection } from '@bxvtt/shared/protocol';
import { commandOrders, membersOrdered } from '@bxvtt/shared/protocol';
import { contextFromPlayerView, recordRejections } from '@bxvtt/shared/text';
import type { Context } from '../context';
import { num, str, strOrNull } from '../db';
import { RateLimiter } from '../util';
import type { CommandCatalog } from './classify';
import { dungeonNames, entryNames, itemNames } from './labels';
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
  schemaWords: ReadonlySet<string>,
): boolean {
  const known = addStrings(view, new Set());
  const { command_type: _type, ...fields } = command;
  const written = [...addStrings(Object.values(fields), new Set())].filter(
    (text) => text !== '' && !known.has(text) && !schemaWords.has(text),
  );
  if (written.length === 0) return false;
  const refused = [...addStrings(rejections, new Set())];
  return written.some((text) => refused.some((each) => each.includes(text)));
}

/** Tells everyone in a game with no referee when the game refuses something that a person tried for the party. */
export class SharedRefusals {
  private readonly limiter = new RateLimiter(REFUSALS_PER_PERSON);
  /** The refusals that the feed took from each person in one state of the game, so that a repeated one adds nothing. */
  private readonly told = new Map<string, { state: string; refusals: Set<string> }>();

  /**
   * @param ctx - The server's services.
   * @param catalog - bxapi's command catalog.
   */
  constructor(
    private readonly ctx: Context,
    private readonly catalog: CommandCatalog,
  ) {}

  /**
   * Adds a refused decision of the party to the feed, as codes and names that each browser words. A refused order for one
   * member stays with its sender, unless a friend asked for it, and so does every refusal at a refereed table and in a game that a person plays alone.
   *
   * @param live - The game, which the refusal left as it was.
   * @param userId - Who tried.
   * @param command - The command.
   * @param entry - The command's entry in bxapi's catalog.
   * @param rejections - Why bxapi refused it.
   * @param asked - Whether the command answers a friend's question.
   */
  async share(
    live: LiveGame,
    userId: string,
    command: Command,
    entry: CatalogOrder,
    rejections: readonly Rejection[],
    asked: boolean,
  ): Promise<void> {
    const { tableId } = live;
    if (rejections.length === 0 || this.ctx.tables.isRefereed(tableId)) return;
    const partys =
      commandOrders(entry, false).class === 'party' && membersOrdered(entry, command, live.view).length === 0;
    if (!partys && !asked) return;
    if (this.ctx.db.all('SELECT user_id FROM members WHERE table_id = ? LIMIT 2', tableId).length < 2) return;
    // Without the schema the server can't tell the sender's own text, so the refusal stays with the sender.
    const words = await this.catalog.schemaWords(entry.command_type).catch(() => null);
    if (words === null || repeatsSender(rejections, command, live.view, words)) return;
    const commandType = command.command_type;
    const ctx = { ...contextFromPlayerView(live.view), noReferee: true };
    const recorded = recordRejections(rejections, ctx, { command: commandType });
    // Only the person who tried can use any of the reasons, and they read them where they tried.
    if (recorded.length === 0) return;
    const person = `${tableId} ${userId}`;
    const state = `${live.sessionId} ${live.revision}`;
    let told = this.told.get(person);
    if (told?.state !== state) {
      told = { state, refusals: new Set() };
      this.told.set(person, told);
    }
    const refusal = JSON.stringify([commandType, recorded]);
    if (told.refusals.has(refusal) || this.limiter.take(person) > 0) return;
    told.refusals.add(refusal);
    const names = entryNames(recorded, live.labels, itemNames(live.view), {
      view: live.view,
      dungeons: dungeonNames(live.view),
    });
    this.ctx.feed.refused(tableId, userId, commandType, recorded, names);
  }

  /**
   * Forgets a table that was deleted.
   *
   * @param tableId - The table.
   */
  forgetTable(tableId: string): void {
    for (const key of this.told.keys()) if (key.startsWith(`${tableId} `)) this.told.delete(key);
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
 * @returns Who sent the command and its feed entry, or `null` when nobody else moved the game on, and when so much has
 *   happened since that the search doesn't reach the first command.
 */
export function firstToAct(
  ctx: Context,
  live: Pick<LiveGame, 'tableId' | 'sessionId'>,
  expected: number,
  userId: string,
): ActedFirst | null {
  const since = ctx.db
    .all(
      `SELECT seq, user_id, json_extract(data_json, '$.session_id') AS session_id,
         json_extract(data_json, '$.revision') AS revision
       FROM feed WHERE table_id = ? AND kind = 'game' AND visibility = 'everyone' ORDER BY seq DESC LIMIT ?`,
      live.tableId,
      ENTRIES_SEARCHED,
    )
    .filter((row) => str(row, 'session_id') === live.sessionId && num(row, 'revision') > expected);
  if (since.length === ENTRIES_SEARCHED) return null;
  for (const row of since.reverse()) {
    const actor = strOrNull(row, 'user_id');
    if (actor !== null && actor !== userId) return { user_id: actor, seq: num(row, 'seq') };
  }
  return null;
}
