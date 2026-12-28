/**
 * The map's small ink drawings: a sign for each terrain, so that terrains differ without colour, and the marks of a
 * town, an entrance, and a pile. Each path is drawn around `(0, 0)` for a hex 92 px wide, and scales with the hex.
 */
import type { Terrain } from '@bxvtt/shared/bxapi';

/** The hex width that the paths are drawn for, in CSS pixels. */
export const SIGN_WIDTH = 92;

const trees = (
  [
    [-13, 4],
    [0, -8],
    [13, 5],
    [-1, 12],
  ] as const
)
  .map(([x, y]) => `M${x + 6},${y} a6,6 0 1 1 -12,0 a6,6 0 1 1 12,0 M${x},${y + 6} v4`)
  .join(' ');

const palms = (
  [
    [-11, 8],
    [11, 4],
  ] as const
)
  .map(
    ([x, y]) =>
      `M${x},${y + 7} q-1,-7 1,-13 M${x + 1},${y - 6} q-8,-6 -12,2 M${x + 1},${y - 6} q8,-6 12,2 ` +
      `M${x + 1},${y - 6} q-4,-9 -10,-7 M${x + 1},${y - 6} q4,-9 10,-7`,
  )
  .join(' ');

const reeds = (
  [
    [-12, 2],
    [4, -6],
    [10, 10],
  ] as const
)
  .map(
    ([x, y]) =>
      `M${x - 7},${y + 4} h14 M${x},${y + 4} v-9 M${x - 4},${y + 4} l-2,-6 M${x + 4},${y + 4} l2,-6`,
  )
  .join(' ');

const tufts = (
  [
    [-12, 4],
    [2, -6],
    [12, 8],
  ] as const
)
  .map(([x, y]) => `M${x - 3},${y} l-2,-6 M${x},${y} v-8 M${x + 3},${y} l2,-6`)
  .join(' ');

const stones = (
  [
    [-15, 5, 4],
    [-3, -6, 3],
    [5, 9, 5],
    [15, -2, 3],
    [-7, 13, 2],
  ] as const
)
  .map(([x, y, r]) => `M${x - r},${y} l${r * 0.6},${-r} h${r * 0.9} l${r * 0.5},${r} z`)
  .join(' ');

const waves = [-8, 2, 12].map((y) => `M-16,${y} q4,-5 8,0 t8,0 t8,0 t8,0`).join(' ');

/** A terrain's sign, as an SVG path. */
export const TERRAIN_SIGN: Record<Terrain, string> = {
  clear: 'M-14,4 h10 M3,10 h11',
  grassland: tufts,
  settled: 'M-18,10 h13 M-18,5 h13 M-18,0 h13 M3,11 v-9 l7,-6 l7,6 v9 z',
  city: 'M-20,11 v-14 h3 v-4 h7 v4 h20 v-4 h7 v4 h3 v14 z M-4,11 v-6 a4,4 0 0 1 8,0 v6 M-20,-3 h40',
  forest: trees,
  hills: 'M-20,12 q9,-17 18,0 M-2,14 q10,-19 20,0 M-10,-3 q8,-14 16,0',
  barren: stones,
  desert: 'M-21,3 q9,-12 19,0 q-6,-1 -9,4 M0,12 q10,-13 21,0 q-7,-1 -10,4 M-20,14 h12 M6,-3 h12',
  jungle: palms,
  swamp: reeds,
  mountains: 'M-22,14 l11,-24 l8,15 M-11,-10 l3,9 M-5,1 l9,-20 l17,33 M4,-19 l-2,10 l5,-2',
  water: waves,
};

/**
 * How far each terrain's ink reaches from the point that its sign is drawn around: left, up, right, and down, with half of
 * the line's width.
 */
export const SIGN_REACH: Record<Terrain, readonly [left: number, up: number, right: number, down: number]> = {
  clear: [14.7, -3.3, 14.7, 10.7],
  grassland: [17.7, 14.7, 17.7, 8.7],
  settled: [18.7, 4.7, 17.7, 11.7],
  city: [20.7, 7.7, 20.7, 11.7],
  forest: [19.7, 14.7, 19.7, 22.7],
  hills: [20.7, 10.7, 18.7, 14.7],
  barren: [19.7, 9.7, 18.7, 13.7],
  desert: [21.7, 3.7, 21.7, 16.7],
  jungle: [22.7, 10.1, 24.7, 15.7],
  swamp: [19.7, 11.7, 17.7, 14.7],
  mountains: [22.7, 19.7, 21.7, 14.7],
  water: [16.7, 11.2, 16.7, 15.2],
};
/** How far below the middle of its hex a terrain's sign is drawn around, in widths of a hex. */
export const SIGN_DROP = 0.04;

/** Three roofs, for a town. */
export const TOWN_MARK = (
  [
    [-13, 0],
    [-3, -5],
    [7, 0],
  ] as const
)
  .map(([x, y]) => `M${x},${y + 10} v-7 l4,-5 l4,5 v7 z`)
  .join(' ');
/** How far a town's mark reaches from the centre of its hex: left, up, right, and down. */
export const TOWN_REACH = [16, 11, 16, 13] as const;

/** The outside of an arch, for an entrance. */
export const ARCH = 'M-8,8 v-9 a8,8 0 0 1 16,0 v9 z';
/** The way through it. */
export const ARCH_DOOR = 'M-3,8 v-7 a3,3 0 0 1 6,0 v7 z';

/** Two small triangles, for a pile. */
export const PILE_MARK = 'M-9,4 l5,-8 l5,8 z M0,4 l4.5,-6 l4.5,6 z';
