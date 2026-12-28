/**
 * Which names the map draws, and where. A name stays at its own hex, so it never reads as the name of the hex below. It
 * covers no number, no mark, and no earlier name. One that fits nowhere is left out, and the hex's popover and the cursor's
 * sentence still have it.
 */
import { APOTHEM, type Point } from './geometry';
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

/**
 * Whether a rectangle keeps to the hex around a centre: no wider than the hex, and not above or below it. At the foot of the
 * hex it can cross the slanted sides, where the hexes beside it have neither a number nor a sign.
 */
export function keepsToHex([left, top, right, bottom]: Box, { x, y }: Point, hexWidth: number): boolean {
  const half = hexWidth / 2;
  const tall = APOTHEM * hexWidth;
  return left >= x - half && right <= x + half && top >= y - tall && bottom <= y + tall;
}

export interface PlacingInput {
  labels: readonly HexLabel[];
  /** The boxes of every number and every mark. */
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

/** How far apart the lines are that a name tries, in CSS pixels. */
const STEP = 2;

/**
 * Places the names in the order of their ranks. A name tries the foot of its hex, then each line down to the lower side,
 * and then each line up to the middle of the hex or the marker. A marker's tag then tries the marker's right and its left.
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
    const width = measure(label, px);
    const ascent = px * 0.8;
    const highest = y + (reach === undefined ? 0 : reach + GAP) + ascent;
    const lowest = y + APOTHEM * hexWidth - px * 0.25;
    const foot = Math.max(highest, Math.min(y + hexWidth * 0.31, lowest));
    const below = (base: number): PlacedLabel => ({
      label,
      x,
      y: base,
      align: 'center',
      px,
      box: [x - width / 2, base - ascent, x + width / 2, base + px * 0.25],
    });
    const beside = (side: 1 | -1): PlacedLabel => {
      const edge = x + side * ((reach ?? 0) + GAP);
      return {
        label,
        x: edge,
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
    const tries: PlacedLabel[] = [];
    for (let base = foot; base < lowest; base += STEP) tries.push(below(base));
    tries.push(below(lowest));
    for (let base = foot - STEP; base >= highest; base -= STEP) tries.push(below(base));
    if (label.tag && reach !== undefined) tries.push(beside(1), beside(-1));
    const spot = tries.find(
      ({ box }) => keepsToHex(box, { x, y }, hexWidth) && !taken.some((other) => overlap(box, other)),
    );
    if (spot === undefined) continue;
    placed.push(spot);
    taken.push(spot.box);
  }
  return placed;
}
