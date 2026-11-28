/**
 * The engine's rolls in the feed's Rolls view, and whose they are. The events are the reader's: a referee with
 * the lens off reads them as a player does, through the same redaction the server applies.
 */
import type { GameEntry, Seat } from '@bxvtt/shared/protocol';
import {
  describeRoll,
  extendContextWithEntryNames,
  type RollOwner,
  type RollRow,
  type TextContext,
} from '@bxvtt/shared/text';
import { readerEntry } from './narrate';

/** Whose rolls the Rolls view lists. */
export type RollsWhose = 'everyone' | 'yours';

/** One engine roll row, with a key that is stable across renders. */
export interface EngineRoll extends RollRow {
  key: string;
}

/**
 * The engine rolls of a game entry, in the order they happened.
 *
 * @param entry - The game entry.
 * @param base - The text context. The entry's recorded names are added to it.
 * @param lens - Whether the reader is a referee with the lens on.
 */
export function engineRolls(entry: GameEntry, base: TextContext, lens: boolean): EngineRoll[] {
  const ctx = extendContextWithEntryNames(base, entry.names);
  const rolls: EngineRoll[] = [];
  readerEntry(entry, lens, ctx).events.forEach((event, index) => {
    if (!lens && (event as { visibility?: string }).visibility === 'referee') return;
    const row = describeRoll(event, ctx);
    if (row !== null) rolls.push({ ...row, key: `${entry.seq}-r${index}` });
  });
  return rolls;
}

/** Who is reading, for the "Yours" filter. */
export interface RollReader {
  userId: string | null;
  referee: boolean;
  /** The table's seats now. */
  seats: readonly Pick<Seat, 'member_id' | 'user_id'>[];
}

/**
 * Whether an engine roll is the reader's. A player's are the rolls for a character in a seat they hold now, and the
 * initiative of a battle when they hold a seat. A referee's are the rolls for a monster or an NPC, for a character
 * in a seat the referee holds or nobody holds, the initiative, and every roll only the referee sees.
 *
 * @param owner - The roll's owner.
 * @param reader - The reader and the seats.
 */
export function isReadersRoll(owner: RollOwner, reader: RollReader): boolean {
  if (owner.kind === 'referee') return reader.referee;
  const held = reader.seats.some((seat) => seat.user_id !== null && seat.user_id === reader.userId);
  if (owner.kind === 'initiative') return reader.referee || held;
  const seat = reader.seats.find((candidate) => candidate.member_id === owner.id);
  // A monster's or an NPC's roll is the referee's, and so is a roll for a character nobody plays.
  if (seat === undefined || seat.user_id === null) return reader.referee;
  return seat.user_id === reader.userId;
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
      rolls = whose === 'yours' ? all.filter((roll) => isReadersRoll(roll.owner, reader)) : all;
      cache.set(entry, rolls);
    }
    return rolls;
  };
}
