/**
 * Who can take goods from a member, read from bxapi's `PlayerView.take_items_rejections`. The map is keyed by the
 * member the goods come from and then by the member who would take them, and an empty list means bxapi accepts
 * that pair now. Nothing here decides who may take from whom.
 */
import type { Rejection } from '@bxvtt/shared/bxapi';

/**
 * The codes that state a fact about the member the goods come from, and so mean the member can't hand them over.
 * Any other code, such as `exploration.take.source_able` (a member who can act, so Give applies) or a taker's own
 * refusal, says nothing about the member. A code this list lacks counts as no fact, so a newer engine's code about
 * the taker never puts Take on every sheet.
 */
const SOURCE_FACTS: ReadonlySet<string> = new Set(['exploration.take.source_petrified']);

/** What the map says about taking from one member. */
export interface TakeStanding {
  /**
   * Whether the member can't hand goods over, so the sheet offers Take in place of Give: some taker is accepted, or
   * refused for a known reason about the member, such as turned to stone.
   */
  helpless: boolean;
  /** The members bxapi accepts as the taker now, in the order of `order`. */
  accepted: string[];
  /** The first refusal about the member that bxapi gave a taker, such as `exploration.take.source_petrified`. */
  refusal: Rejection | null;
}

/**
 * Reads the map for one member the goods would come from.
 *
 * @param entry - `take_items_rejections[member.id]`, which a view from a stored game or a battle lacks.
 * @param order - The party's member IDs in marching order.
 */
export function takeStanding(
  entry: Readonly<Record<string, readonly Rejection[]>> | undefined,
  order: readonly string[],
): TakeStanding {
  if (entry === undefined) return { helpless: false, accepted: [], refusal: null };
  const about = (rejections: readonly Rejection[]) =>
    rejections.find((rejection) => SOURCE_FACTS.has(rejection.code));
  const lists = Object.values(entry);
  const accepted = order.filter((id) => entry[id]?.length === 0);
  const refusal = lists.flatMap((rejections) => about(rejections) ?? []).at(0) ?? null;
  return {
    helpless: lists.some((rejections) => rejections.length === 0) || refusal !== null,
    accepted,
    refusal,
  };
}
