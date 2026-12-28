/**
 * Which names the map draws, and where. A name never covers a mark or an earlier name. One that fits nowhere is left out,
 * and the hex's popover and the cursor's sentence still have it.
 */
import type { Point } from './geometry';
import type { Box, HexLabel } from './types';

export interface PlacedLabel {
  label: HexLabel;
  /** The baseline's anchor, in CSS pixels. */
  x: number;
  y: number;
  align: 'center' | 'left' | 'right';
  px: number;
  box: Box;
}

/** The gap that a name keeps from a marker, so that it never reads as the name of the marker beside it. */
const GAP = 4;

/** Whether two boxes share any area. */
export function overlap(a: Box, b: Box): boolean {
  return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
}

export interface PlacingInput {
  labels: readonly HexLabel[];
  /** The boxes of every mark. */
  marks: readonly Box[];
  /** The centre of a hex on screen. */
  centre: (at: string) => Point;
  /** The width of a hex on screen. */
  hexWidth: number;
  /** How far a hex's marker reaches from the centre, or `undefined` for a hex with none. */
  marker: (at: string) => number | undefined;
  /** The width of a label's text at a size, in CSS pixels. */
  measure: (label: HexLabel, px: number) => number;
}

/** The size of a name, which grows with the hexes between two limits. */
export function nameSize(hexWidth: number): number {
  return Math.min(20, Math.max(10, hexWidth * 0.125));
}

/**
 * Places the names in the order of their ranks. A name tries the foot of its hex and then the two lines under it, below
 * the marker on a hex that has one. A marker's tag tries the place below it, then its right, and then its left.
 */
export function placeLabels({
  labels,
  marks,
  centre,
  hexWidth,
  marker,
  measure,
}: PlacingInput): PlacedLabel[] {
  const taken: Box[] = [...marks];
  const placed: PlacedLabel[] = [];
  for (const label of labels.toSorted((a, b) => a.rank - b.rank)) {
    const { x, y } = centre(label.at);
    const px = label.tag ? 11 : nameSize(hexWidth);
    const reach = label.reach ?? marker(label.at);
    const width = measure(label, px) + 4;
    const foot = Math.max(y + hexWidth * 0.31, reach === undefined ? 0 : y + reach + GAP + px * 0.8);
    const below = (line: number): PlacedLabel => {
      const base = foot + line * (px + 2);
      return {
        label,
        x,
        y: base,
        align: 'center',
        px,
        box: [x - width / 2, base - px * 0.8, x + width / 2, base + px * 0.25],
      };
    };
    const beside = (side: 1 | -1): PlacedLabel => {
      const edge = x + side * ((reach ?? 0) + GAP);
      return {
        label,
        x: edge + side * 2,
        y: y + px * 0.35,
        align: side > 0 ? 'left' : 'right',
        px,
        box: [
          Math.min(edge, edge + side * width),
          y - px * 0.5,
          Math.max(edge, edge + side * width),
          y + px * 0.55,
        ],
      };
    };
    const tries =
      label.tag && reach !== undefined ? [below(0), beside(1), beside(-1)] : [below(0), below(1), below(2)];
    const spot = tries.find(({ box }) => !taken.some((other) => overlap(box, other)));
    if (spot === undefined) continue;
    placed.push(spot);
    taken.push(spot.box);
  }
  return placed;
}
