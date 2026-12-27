/**
 * The engine's rolls in the feed's Rolls view, and whose they are. The events are the reader's: a referee with
 * the lens off reads them as a player does, through the same redaction the server applies.
 */
import type { GameEntry, Seat } from '@bxvtt/shared/protocol';
import {
  advanceGroupCounts,
  describeRoll,
  type DetailLine,
  entryGroupCounts,
  extendContextWithEntryNames,
  type RollOwner,
  type RollRow,
  type TextContext,
  withGroupCounts,
} from '@bxvtt/shared/text';
import { readerEntry } from './narrate';

/** Whose rolls the Rolls view lists. */
export type RollsWhose = 'everyone' | 'yours';

/** One engine roll row, with a key that is stable across renders. */
export interface EngineRoll extends RollRow {
  key: string;
  /** The lines of the combatants who aren't the reader's, when "Yours" lists `detailLines` apart from them. */
  otherLines?: readonly DetailLine[];
}

/**
 * The engine rolls of a game entry, in the order they happened. Each row names a group as it stood at its roll, as the
 * story does.
 *
 * @param entry - The game entry.
 * @param base - The text context. The entry's recorded names are added to it.
 * @param lens - Whether the reader is a referee with the lens on.
 */
export function engineRolls(entry: GameEntry, base: TextContext, lens: boolean): EngineRoll[] {
  const ctx = extendContextWithEntryNames(base, entry.names);
  // As in the story, the entry's own groups count, and not those of another encounter that the context still knows.
  if (entry.names !== undefined) ctx.audienceGroups = Object.keys(entry.names.groups);
  const rolls: EngineRoll[] = [];
  let counts = entryGroupCounts(entry.names);
  readerEntry(entry, lens, ctx).events.forEach((event, index) => {
    const before = counts;
    counts = before && advanceGroupCounts(before, [event]);
    if (!lens && (event as { visibility?: string }).visibility === 'referee') return;
    const row = describeRoll(event, before === undefined ? ctx : withGroupCounts(ctx, before));
    if (row !== null) rolls.push({ ...row, key: `${entry.seq}-r${index}` });
  });
  return rolls;
}

/** Who is reading, for the "Yours" filter. */
export interface RollReader {
  userId: string | null;
  /** Whether the reader is a referee with the lens on, whose rolls include the monsters'. */
  referee: boolean;
  /**
   * Whether the reader plays the characters nobody plays: a referee, with the lens on or off. Defaults to
   * `referee`.
   */
  playsEmptySeats?: boolean;
  /** The table's seats now. */
  seats: readonly Pick<Seat, 'member_id' | 'user_id'>[];
}

/**
 * Whether an engine roll is the reader's. A player's are the rolls for a character in a seat they hold now, and the
 * initiative of a battle when they hold a seat. A referee's are the rolls for a monster or an NPC, for a character
 * in a seat the referee holds or nobody holds, the initiative, and every roll only the referee sees. A referee with
 * the lens off keeps the characters in seats they hold or nobody holds, as a player keeps theirs.
 *
 * @param owner - The roll's owner.
 * @param reader - The reader and the seats.
 */
export function isReadersRoll(owner: RollOwner, reader: RollReader): boolean {
  if (owner.kind === 'referee') return reader.referee;
  const playsEmpty = reader.playsEmptySeats ?? reader.referee;
  const held = reader.seats.some(
    (seat) =>
      (seat.user_id !== null && seat.user_id === reader.userId) || (playsEmpty && seat.user_id === null),
  );
  if (owner.kind === 'initiative') return reader.referee || held;
  const seat = reader.seats.find((candidate) => candidate.member_id === owner.id);
  // A monster's or an NPC's roll is the referee's.
  if (seat === undefined) return reader.referee;
  // A roll for a character nobody plays belongs to whoever plays the empty seats.
  if (seat.user_id === null) return playsEmpty;
  return seat.user_id === reader.userId;
}

/** An initiative roll with the lines of the reader's own combatants apart from the others. Any other roll stays as it is. */
function readersFirst(roll: EngineRoll, reader: RollReader): EngineRoll {
  if (roll.owner.kind !== 'initiative' || roll.detailLines === undefined) return roll;
  const own = ({ id }: DetailLine) => isReadersRoll({ kind: 'creature', id }, reader);
  return {
    ...roll,
    detailLines: roll.detailLines.filter(own),
    otherLines: roll.detailLines.filter((line) => !own(line)),
  };
}

/**
 * A function that lists the engine rolls of a game entry for one reader, narrowed to the reader's for "Yours". It
 * works out each entry once, so the feed can call it on every render.
 *
 * @param ctx - The text context.
 * @param lens - Whether the reader is a referee with the lens on.
 * @param whose - Whose rolls to list.
 * @param reader - The reader and the seats.
 */
export function rollLister(
  ctx: TextContext,
  lens: boolean,
  whose: RollsWhose,
  reader: RollReader,
): (entry: GameEntry) => readonly EngineRoll[] {
  const cache = new WeakMap<GameEntry, readonly EngineRoll[]>();
  return (entry) => {
    let rolls = cache.get(entry);
    if (rolls === undefined) {
      const all = engineRolls(entry, ctx, lens);
      rolls =
        whose === 'yours'
          ? all.filter((roll) => isReadersRoll(roll.owner, reader)).map((roll) => readersFirst(roll, reader))
          : all;
      cache.set(entry, rolls);
    }
    return rolls;
  };
}
