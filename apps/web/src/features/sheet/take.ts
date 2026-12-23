/**
 * Who can take goods from a member, read from bxapi's `PlayerView.take_items_rejections`. The map is keyed by the
 * member the goods come from and then by the member who would take them, and an empty list means bxapi accepts
 * that pair now. Nothing here decides who may take from whom.
 */
import type { MemberView, Rejection } from '@bxvtt/shared/bxapi';
import { itemLabel, resolveItemNoun, type TextContext } from '@bxvtt/shared/text';
import { equippedEntries, readInventory } from './model';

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

/**
 * The members to offer as the one whose goods are taken, in marching order: those bxapi accepts for the taker, or
 * for anyone when no taker is chosen. When it accepts none, everyone but the taker, so its refusal says why.
 *
 * @param party - `PlayerView.party`.
 * @param rejections - `PlayerView.take_items_rejections`, which a view from a stored game lacks.
 * @param takerId - The member who takes the goods, or `null` before one is chosen.
 */
export function takeSources(
  party: readonly MemberView[],
  rejections: Readonly<Record<string, Readonly<Record<string, readonly Rejection[]>>>> | undefined,
  takerId: string | null,
): MemberView[] {
  const others = party.filter((member) => member.id !== takerId);
  const accepted = others.filter((member) => {
    const takers = rejections?.[member.id] ?? {};
    return takerId === null
      ? Object.values(takers).some((list) => list.length === 0)
      : takers[takerId]?.length === 0;
  });
  return accepted.length > 0 ? accepted : others;
}

/** One kind of thing a member carries, as a form that hands goods over lists it. */
export interface Goods {
  /** The ID that `give_items` and `take_items` take. */
  id: string;
  /** What the row shows, which states the whole stack, such as `2 torches`. */
  name: string;
  /** What one unit is called in the plural, for a count control: "torches". */
  units: string;
  /** How many units change hands one at a time: 1 for a magic item, a gem, or a piece of jewellery. */
  quantity: number;
  /** Whether a curse holds the item to the member now. */
  stuck: boolean;
}

/**
 * Everything a member carries, worn and wielded items first, with one row for each ID. bxapi reads a mundane item's ID
 * once for each unit. The ID of a magic item, a gem, or a piece of jewellery names the whole thing, a bundle of magic
 * arrows included, and bxapi refuses a command that names it twice.
 *
 * @param member - A member of `PlayerView.party`.
 * @param ctx - The table's text context.
 */
export function goodsOf(member: MemberView, ctx: TextContext): Goods[] {
  const inventory = readInventory(member.inventory, ctx);
  const goods = new Map<string, Goods>();
  for (const entry of [...equippedEntries(inventory), ...inventory.pack, ...inventory.valuables]) {
    const { commandId: id, units, stuck } = entry;
    const single = entry.kind !== 'item';
    const quantity = single ? 1 : (goods.get(id)?.quantity ?? 0) + entry.quantity;
    const template = entry.template?.name;
    const noun = resolveItemNoun(id, ctx, { name: typeof template === 'string' ? template : undefined });
    goods.set(id, { id, name: single ? entry.name : itemLabel(noun, quantity), units, quantity, stuck });
  }
  return [...goods.values()];
}

/**
 * Why no one can take an item off a member while its curse holds them, or `null` for an item the curse doesn't hold.
 * It shows under the item's name, and the taker is a choice on the same screen, so the line names neither.
 */
export function stuckReason(item: { stuck: boolean }): string | null {
  return item.stuck ? 'No one can take it until the curse is lifted.' : null;
}
