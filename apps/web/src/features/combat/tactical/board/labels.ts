/**
 * Where a figure's hit point bar and its name go, as pure rules. A figure stands in the lower part of its square and
 * reaches into the square above, so anything drawn over its head lands on the figure in the square above. The bar
 * therefore sits against the figure's own feet, and the name moves under the figure when another figure stands above.
 */
import type { Point } from './types';

/** How far above a figure's feet the top of its hit point bar sits, in units of the art. */
export const BAR_ABOVE_FEET = 4;

/** How far above a figure's head its name floats, in units of the art, when nothing stands above. */
export const NAME_ABOVE_HEAD = 6.5;

/** How far under a figure's feet its name starts, in units of the art, when another figure stands above. */
export const NAME_BELOW_FEET = 3;

/** Where a name goes: over the head, or under the feet. */
export type NameSide = 'above' | 'below';

/** The top row of a figure's hit point bar, given the row its feet stand on. */
export function barTop(feetY: number): number {
  return Math.round(feetY) - BAR_ABOVE_FEET;
}

/**
 * Whether another figure stands in the square directly above the figure at `at`. Figures move between squares in a
 * walk, so a position counts as the square it is nearest to.
 *
 * @param at - Where the figure is drawn, in squares.
 * @param others - The figures that count as standing there, not including the one at `at`.
 */
export function figureAbove(at: Point, others: Iterable<{ pos: Point }>): boolean {
  const x = Math.round(at[0]);
  const y = Math.round(at[1]) - 1;
  for (const other of others) {
    if (Math.round(other.pos[0]) === x && Math.round(other.pos[1]) === y) return true;
  }
  return false;
}

/** Which side of its figure a name takes: under it when the square above is taken, and over it otherwise. */
export function nameSide(at: Point, others: Iterable<{ pos: Point }>): NameSide {
  return figureAbove(at, others) ? 'below' : 'above';
}
