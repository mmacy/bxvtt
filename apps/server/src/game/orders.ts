import type { Command, PlayerView, Seat } from '@bxvtt/shared/protocol';
import { orderSeat, orderedBy } from '@bxvtt/shared/protocol';
import type { Rejection } from '@bxvtt/shared/bxapi';
import type { Ruleset } from '@bxvtt/shared/bxapi';
import { ApiError } from '../errors';

/** What a player asked a member to do, for the sentence that refuses it. */
export type OrderVerb = 'act' | 'declare';

/**
 * The name of a party member as the players see it: a player character, a retainer, or a companion.
 *
 * @param view - The player view.
 * @param memberId - The member.
 * @returns The name, or the ID when nobody in the party has it.
 */
export function memberName(view: PlayerView, memberId: string): string {
  return [...view.party, ...view.companions].find((member) => member.id === memberId)?.name ?? memberId;
}

/**
 * Checks that a player gives a party member's orders: they're in the seat of the player character that `orderSeat`
 * names. The server calls bxapi as a referee, so bxapi accepts an order to any member, and this is the only check that
 * keeps a player from ordering another player's retainer or a companion of the referee's.
 *
 * @param view - The player view.
 * @param seats - The game's seats.
 * @param userId - The player.
 * @param memberId - The member who would act.
 * @param verb - What the member would do.
 * @throws ApiError `forbidden` when someone else gives the member's orders.
 */
export function checkOrders(
  view: PlayerView,
  seats: readonly Seat[],
  userId: string,
  memberId: string,
  verb: OrderVerb,
): void {
  if (orderedBy(view, seats, memberId) === userId) return;
  const name = memberName(view, memberId);
  const seat = orderSeat(view, memberId);
  // An ID that nobody in the party has reads as a member the player doesn't play.
  if (seat === null && name !== memberId) throw refereeOrders(name, verb);
  const player = seat === null ? name : memberName(view, seat);
  throw new ApiError(
    'forbidden',
    `Only the player in ${player}'s seat or a referee can ${verb} for ${name}.`,
  );
}

/**
 * Checks that a player may give a member a part in something the whole party does, such as the search or the talk. The
 * party's caller chooses among the members whom any player orders, and never one whose orders only a referee gives.
 *
 * @param view - The player view.
 * @param memberId - The member.
 * @throws ApiError `forbidden` for a member the referee orders.
 */
export function checkHelper(view: PlayerView, memberId: string): void {
  const name = memberName(view, memberId);
  // bxapi refuses an ID that nobody in the party has.
  if (orderSeat(view, memberId) === null && name !== memberId) throw refereeOrders(name, 'act');
}

function refereeOrders(name: string, verb: OrderVerb): ApiError {
  // STRINGS-PENDING (strings-shared.md): a player gives an order to a member whose orders only a referee gives.
  return new ApiError('forbidden', `Only a referee can ${verb} for ${name}.`);
}

/**
 * The members whose turns `end_tactical_turn` would end when it names nobody. bxapi ends the turn of each member who
 * may act now, and under side initiative by combatants, of each able member whose turn isn't over, because the whole
 * party's run passes.
 *
 * @param view - The player view.
 * @param ruleset - The ruleset the game plays by.
 */
export function turnsEndedTogether(view: PlayerView, ruleset: Ruleset): string[] {
  const tactical = view.encounter?.tactical;
  if (tactical == null) return [];
  if (tactical.side_acting == null || ruleset.tactical_side_turns !== 'combatants') return tactical.acting;
  return tactical.combatants
    .filter((combatant) => combatant.side === 'party' && combatant.able && !combatant.turn_over)
    .map((combatant) => combatant.id);
}

/** Adds every `instance_id` in a JSON value to a set. */
function instanceIds(value: unknown, into: Set<string>): Set<string> {
  if (Array.isArray(value)) for (const entry of value) instanceIds(entry, into);
  else if (typeof value === 'object' && value !== null) {
    for (const [key, entry] of Object.entries(value)) {
      if (key === 'instance_id' && typeof entry === 'string') into.add(entry);
      else instanceIds(entry, into);
    }
  }
  return into;
}

/**
 * Refuses a player's `sell_treasure` that names something no member shows. `sell_treasure` sells from any member's
 * pack, so an ID that a player guessed could sell what a companion of the referee's carries, or say that the companion
 * carries it. The server answers with osrlib's own rejection for an item nobody has, and doesn't send the command.
 *
 * @param command - The command.
 * @param view - The player view.
 * @returns The rejection, or `null` to send the command to bxapi.
 */
export function unseenGoods(command: Command, view: PlayerView): Rejection | null {
  if (command.command_type !== 'sell_treasure' || view.companions.length === 0) return null;
  if (!Array.isArray(command.item_ids)) return null;
  const shown = instanceIds(
    view.party.map((member) => member.inventory),
    new Set(),
  );
  for (const itemId of command.item_ids as unknown[]) {
    if (typeof itemId === 'string' && !shown.has(itemId))
      return { code: 'exploration.item.not_carried', params: { item: itemId } };
  }
  return null;
}
