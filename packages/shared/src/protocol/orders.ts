import type { PlayerView, Ruleset } from '../bxapi';
import type { Seat } from './game';

/** The parts of the player view that say who gives each party member's orders. */
export type OrdersView = Pick<PlayerView, 'party'> & Partial<Pick<PlayerView, 'encounter'>>;

/** The parts of the player view that list the party. */
export type MarchingView = Pick<PlayerView, 'party'> &
  Partial<Pick<PlayerView, 'companions' | 'marching_order'>>;

type Member = PlayerView['party'][number];
type Companion = PlayerView['companions'][number];

/**
 * One member of the party in marching order: a member whose sheet the players see, or a companion whom the referee
 * controls, whose entry has only what the party can observe.
 */
export type MarchingMember = { member: Member; companion: null } | { member: null; companion: Companion };

/**
 * Names the player character whose seat gives a party member's orders, or `null` when only a referee does.
 *
 * - A player character takes orders from their own seat.
 * - A retainer takes them from the employer's seat, and a companion from the seat of the player character who
 *   controls them, as `controller_id` states.
 * - A member with no controller takes them from the referee, as does everyone in the view's `companions`. A retainer
 *   who deserts has no controller either. While an encounter is open, the employer's seat still gives their orders,
 *   because the round needs them and bxapi accepts only what gets the deserter away.
 *
 * The person in the seat gives the orders. A seat with nobody in it leaves them to a referee.
 *
 * @param view - The player view.
 * @param memberId - The party member who would act.
 * @returns The player character's ID, or `null` for a member the referee orders and for an ID that isn't in `party`.
 */
export function orderSeat(view: OrdersView, memberId: string): string | null {
  const member = view.party.find((candidate) => candidate.id === memberId);
  if (member === undefined) return null;
  // A member from before osrlib 2.35.0 has no kind, and every member was a player character then.
  if ((member.kind ?? 'player_character') === 'player_character') return member.id;
  if (member.controller_id != null) return member.controller_id;
  const deserter = member.retainer?.deserting === true && view.encounter != null;
  return deserter ? (member.retainer?.employer_id ?? null) : null;
}

/**
 * The user who gives a party member's orders: the one in the seat that {@link orderSeat} names. A referee may give
 * every member's orders and isn't counted here.
 *
 * @param view - The player view.
 * @param seats - The game's seats.
 * @param memberId - The party member who would act.
 * @returns The user's ID, or `null` when only a referee gives the orders.
 */
export function orderedBy(view: OrdersView, seats: readonly Seat[], memberId: string): string | null {
  const seat = orderSeat(view, memberId);
  return seat === null ? null : (seats.find((candidate) => candidate.member_id === seat)?.user_id ?? null);
}

/**
 * The party members whose orders a user gives as a player, in marching order: the player characters in their seats,
 * and the retainers and companions who take orders from those characters.
 *
 * @param view - The player view.
 * @param seats - The game's seats.
 * @param userId - The user.
 */
export function membersOrderedBy(view: OrdersView, seats: readonly Seat[], userId: string): string[] {
  return view.party
    .filter((member) => orderedBy(view, seats, member.id) === userId)
    .map((member) => member.id);
}

/**
 * Lists the whole party in marching order, the dead included: the members in `party`, and the companions whom the
 * referee controls from `companions`. A member whom `marching_order` doesn't name comes last.
 *
 * @param view - The player view.
 */
export function marchingMembers(view: MarchingView): MarchingMember[] {
  const entries = new Map<string, MarchingMember>();
  for (const member of view.party) entries.set(member.id, { member, companion: null });
  for (const companion of view.companions ?? []) entries.set(companion.id, { member: null, companion });
  const ordered = (view.marching_order ?? []).flatMap((id) => {
    const entry = entries.get(id);
    entries.delete(id);
    return entry === undefined ? [] : [entry];
  });
  return [...ordered, ...entries.values()];
}

/**
 * Whether the party has as many members as the game allows, so nobody else can join it.
 *
 * @param game - The game state. Its `max_party_size` is `null` when the server hasn't read the limit from bxapi, and then
 *   the answer is `false`, and bxapi refuses a member too many.
 */
export function partyIsFull(game: {
  view: Pick<PlayerView, 'marching_order'>;
  max_party_size?: number | null;
}): boolean {
  return game.max_party_size != null && game.view.marching_order.length >= game.max_party_size;
}

/**
 * The members whose turns `end_tactical_turn` would end when it names nobody. bxapi ends the turn of each member who
 * may act now, and under side initiative by combatants, of each able member whose turn isn't over, because the whole
 * party's run passes. A confused member whose turn the session plays isn't one of them, because nobody ends that turn.
 *
 * @param view - The player view.
 * @param ruleset - The ruleset the game plays by.
 * @param sessionPlays - The members whose turns the session plays this round, from `TacticalState.session_plays`. The
 *   player view alone can't tell such a member from a confused one who made the round's saving throw.
 */
export function turnsEndedTogether(
  view: Pick<PlayerView, 'encounter'>,
  ruleset: Pick<Ruleset, 'tactical_side_turns'> | null | undefined,
  sessionPlays: readonly string[],
): string[] {
  const tactical = view.encounter?.tactical;
  if (tactical == null) return [];
  if (tactical.side_acting == null || ruleset?.tactical_side_turns !== 'combatants') return tactical.acting;
  return tactical.combatants
    .filter(
      (combatant) =>
        combatant.side === 'party' &&
        combatant.able &&
        !combatant.turn_over &&
        !sessionPlays.includes(combatant.id),
    )
    .map((combatant) => combatant.id);
}
