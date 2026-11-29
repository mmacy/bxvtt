/**
 * What a member carries against what the member can carry, read from `MemberView.encumbrance`, and the warning
 * before a sale that would leave a member unable to move.
 *
 * Every number comes from a view field. A member is overloaded when the engine gives them a movement rate of 0,
 * which `exploration_rate` documents as meaning exactly that for a living member. The one piece of arithmetic is
 * the sale's: the engine's guide for the views states that a sale moves `carried_coins` by `value_gp` minus
 * `weight_coins` for each valuable it sells. A view from a game stored before osrlib 2.15.0 has no
 * `encumbrance`, and then every reader here gives `null` or nothing.
 */
import type { MemberView } from '@bxvtt/shared/bxapi';
import type { Valuable } from './inventory';

/** What a member needs to be judged overloaded: the rate the engine gives and the conditions. */
export type LoadMember = Pick<MemberView, 'movement_rate_feet' | 'conditions'>;

/**
 * Whether a living member can't move because of what they carry.
 *
 * @param member - A member of `PlayerView.party`.
 */
export function isOverloaded(member: LoadMember): boolean {
  return member.movement_rate_feet === 0 && !member.conditions.includes('dead');
}

/** The members who can't move, in marching order. */
export function overloadedMembers(party: readonly MemberView[]): MemberView[] {
  return party.filter(isOverloaded);
}

/** One weight band under detailed encumbrance. */
export interface LoadBand {
  upToCoins: number;
  feet: number;
}

/** The load figures the view states for a member, when it states a limit. */
export interface LoadFigures {
  mode: 'basic' | 'detailed';
  carried: number;
  max: number;
  /** The weight bands, lightest first. Empty except under detailed encumbrance. */
  bands: LoadBand[];
  /** The referee's judgment, which only basic encumbrance reads. */
  carryingTreasure: boolean;
}

/**
 * Reads a member's load.
 *
 * @param member - A member of `PlayerView.party`.
 * @returns The figures, or `null` under no encumbrance, when the view states no limit, or for a stored game
 * whose view has no `encumbrance`.
 */
export function readLoad(member: MemberView): LoadFigures | null {
  const load = member.encumbrance;
  if (load === undefined || load === null) return null;
  if (load.mode === 'none') return null;
  const max = load.max_load_coins;
  if (typeof max !== 'number') return null;
  return {
    mode: load.mode,
    carried: load.carried_coins,
    max,
    bands: load.movement_bands.map((band) => ({
      upToCoins: band.up_to_coins,
      feet: band.movement_rate_feet,
    })),
    carryingTreasure: load.carrying_treasure,
  };
}

/**
 * The index of the band the member moves in: the first band whose `up_to_coins` is at least `carried`, which is
 * the rule the engine's guide states.
 *
 * @param bands - The bands, lightest first.
 * @param carried - The member's `carried_coins`.
 * @returns The index, or `null` when `carried` is above every band.
 */
export function currentBandIndex(bands: readonly LoadBand[], carried: number): number | null {
  const index = bands.findIndex((band) => band.upToCoins >= carried);
  return index === -1 ? null : index;
}

/** One member's valuables, for the sale warning. */
export interface Holding {
  id: string;
  valuables: readonly Valuable[];
}

/**
 * The living members who can move now and could not after selling these valuables.
 *
 * For each member with a valuable in the set, `after = carried_coins + sum(value_gp - weight_coins)` over their
 * valuables in the set. The member is named when the view states `max_load_coins`, `carried_coins` is at most that
 * limit, and `after` is above it. A member whose valuable lacks `value_gp` or `weight_coins`, a member under no
 * encumbrance, and a member already over the limit are never named. With a bag of holding the figure is an upper
 * bound, so the warning can be a false alarm and never misses an overload.
 *
 * @param party - The party in marching order.
 * @param holdings - Each member's valuables.
 * @param selected - The instance IDs being sold, or `null` for every valuable.
 * @returns The names of the warned members, in marching order.
 */
export function membersOverloadedBySale(
  party: readonly MemberView[],
  holdings: readonly Holding[],
  selected: ReadonlySet<string> | null,
): string[] {
  const names: string[] = [];
  for (const member of party) {
    if (member.conditions.includes('dead')) continue;
    const load = readLoad(member);
    if (load === null || load.carried > load.max) continue;
    const sold = (holdings.find((holding) => holding.id === member.id)?.valuables ?? []).filter(
      (valuable) => selected === null || selected.has(valuable.instanceId),
    );
    if (sold.length === 0) continue;
    if (sold.some((valuable) => !valuable.valueStated || valuable.weightCoins === null)) continue;
    const change = sold.reduce((sum, valuable) => sum + valuable.valueGp - (valuable.weightCoins ?? 0), 0);
    if (load.carried + change > load.max) names.push(member.name);
  }
  return names;
}

/**
 * Whether granting coins to a member could leave them unable to move: they can move now, the view states a limit,
 * and the coins they carry plus the coins granted come to more than it. Each coin weighs 1, whatever its metal,
 * so a grant adds exactly the number of coins named.
 *
 * @param member - The receiver.
 * @param coins - The coins to grant, by metal.
 */
export function grantOverloads(member: MemberView, coins: Readonly<Record<string, number>>): boolean {
  if (member.conditions.includes('dead')) return false;
  const load = readLoad(member);
  if (load === null || load.carried > load.max) return false;
  const given = Object.values(coins).reduce((sum, amount) => sum + (Number.isFinite(amount) ? amount : 0), 0);
  return load.carried + given > load.max;
}
