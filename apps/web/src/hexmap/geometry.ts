/**
 * Where the hexes of a map lie. Every function is pure, and none works out where a march leads, which is `moves[].to`
 * of the player view.
 *
 * Hexes are flat-topped. An address is four digits, the column and then the row, each from 01: `"0302"` is column 3,
 * row 2 from the top. An even column sits half a hex lower than an odd one. bxapi's `ChartView` doesn't state this
 * layout, and its answers show it: `moves[].to` is always the hex that lies that way here.
 *
 * World space has the corner of the sheet's hexes at `(0, 0)`, and a hex is 1 wide, so the camera's zoom is the width
 * of a hex on screen in CSS pixels.
 */
import type { HexDirection } from '@bxvtt/shared/bxapi';

export type { HexDirection };

export interface Point {
  x: number;
  y: number;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** The size of a sheet, in hexes. */
export interface SheetSize {
  width: number;
  height: number;
}

/** The six directions, clockwise from north, as bxapi lists the moves. */
export const HEX_DIRECTIONS: readonly HexDirection[] = [
  'north',
  'northeast',
  'southeast',
  'south',
  'southwest',
  'northwest',
];

/** The radius of a hex: from its centre to a corner. */
export const RADIUS = 0.5;
/** From a hex's centre to the middle of a side. */
export const APOTHEM = (Math.sqrt(3) / 2) * RADIUS;

/** The direction of each side from the centre, in degrees clockwise from east. */
const SIDE_ANGLE: Record<HexDirection, number> = {
  north: 270,
  northeast: 330,
  southeast: 30,
  south: 90,
  southwest: 150,
  northwest: 210,
};

/** The column and the row of an address, each from 1. */
export function columnAndRow(at: string): [column: number, row: number] {
  return [Number(at.slice(0, 2)), Number(at.slice(2, 4))];
}

/** The address of a column and a row, such as `"0302"`. */
export function addressOf(column: number, row: number): string {
  return `${String(column).padStart(2, '0')}${String(row).padStart(2, '0')}`;
}

/** Whether an address is on a sheet. */
export function onSheet(at: string, size: SheetSize): boolean {
  const [column, row] = columnAndRow(at);
  return column >= 1 && column <= size.width && row >= 1 && row <= size.height;
}

/** Every address of a sheet, by column from west to east, and then by row. */
export function addressesOf(size: SheetSize): string[] {
  const all: string[] = [];
  for (let column = 1; column <= size.width; column += 1)
    for (let row = 1; row <= size.height; row += 1) all.push(addressOf(column, row));
  return all;
}

/** The addresses of a sheet whose hexes a rectangle of the world touches, and a few beside it, in the order of {@link addressesOf}. */
export function addressesIn(area: Bounds, size: SheetSize): string[] {
  const first = Math.max(1, Math.floor((area.minX - 2 * RADIUS) / (1.5 * RADIUS)) + 1);
  const last = Math.min(size.width, Math.floor(area.maxX / (1.5 * RADIUS)) + 1);
  const top = Math.max(1, Math.floor(area.minY / (2 * APOTHEM)));
  const bottom = Math.min(size.height, Math.floor(area.maxY / (2 * APOTHEM)) + 1);
  const all: string[] = [];
  for (let column = first; column <= last; column += 1)
    for (let row = top; row <= bottom; row += 1) all.push(addressOf(column, row));
  return all;
}

const isEven = (column: number) => column % 2 === 0;

/** The centre of a hex. */
export function centreOf(at: string): Point {
  const [column, row] = columnAndRow(at);
  return {
    x: RADIUS + 1.5 * RADIUS * (column - 1),
    y: APOTHEM * (2 * (row - 1) + 1 + (isEven(column) ? 1 : 0)),
  };
}

/** The six corners of a hex, clockwise from the east one, drawn in by `inset`. */
export function cornersOf(at: string, inset = 0): Point[] {
  const { x, y } = centreOf(at);
  // The inset is from the sides, and a corner lies further out than a side.
  const reach = RADIUS - inset * (RADIUS / APOTHEM);
  return [0, 60, 120, 180, 240, 300].map((degrees) => {
    const angle = (degrees * Math.PI) / 180;
    return { x: x + reach * Math.cos(angle), y: y + reach * Math.sin(angle) };
  });
}

/** The point on the way from a hex's centre to the middle of a side, at `share` of the way. */
export function towardSide(at: string, direction: HexDirection, share = 1): Point {
  const { x, y } = centreOf(at);
  const angle = (SIDE_ANGLE[direction] * Math.PI) / 180;
  return { x: x + APOTHEM * share * Math.cos(angle), y: y + APOTHEM * share * Math.sin(angle) };
}

/** The two corners of a hex's side, drawn in by `inset`. */
export function sideOf(at: string, direction: HexDirection, inset = 0): [Point, Point] {
  const corners = cornersOf(at, inset);
  const first = (SIDE_ANGLE[direction] - 30) / 60;
  const from = corners[first];
  const to = corners[(first + 1) % 6];
  if (from === undefined || to === undefined) throw new RangeError(`A hex has no side to the ${direction}.`);
  return [from, to];
}

/** The rectangle around the hexes of a sheet. */
export function hexBounds(size: SheetSize): Bounds {
  return {
    minX: 0,
    minY: 0,
    maxX: RADIUS * (1.5 * (size.width - 1) + 2),
    maxY: APOTHEM * (2 * size.height + (size.width > 1 ? 1 : 0)),
  };
}

/** The address of the hex under a point of the world, or `null` off the sheet's hexes. */
export function hexAt(point: Point, size: SheetSize): string | null {
  const near = Math.round((point.x - RADIUS) / (1.5 * RADIUS)) + 1;
  let best: { at: string; distance: number } | null = null;
  for (let column = near - 1; column <= near + 1; column += 1) {
    const offset = isEven(column) ? 1 : 0;
    const row = Math.round((point.y / APOTHEM - 1 - offset) / 2) + 1;
    // The hex of a point is the one whose centre is nearest, on the sheet or not, so an edge belongs to nobody else.
    const centre = {
      x: RADIUS + 1.5 * RADIUS * (column - 1),
      y: APOTHEM * (2 * (row - 1) + 1 + offset),
    };
    const distance = Math.hypot(point.x - centre.x, point.y - centre.y);
    if (best !== null && distance >= best.distance) continue;
    const there = column >= 1 && column <= size.width && row >= 1 && row <= size.height;
    best = { at: there ? addressOf(column, row) : '', distance };
  }
  return best === null || best.at === '' ? null : best.at;
}

export type ArrowKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

/**
 * Where an arrow key takes the cursor: up and down to the north and the south neighbour, and left and right one column
 * over in the same row. The cursor stays where it is at the sheet's edge.
 */
export function stepCursor(at: string, key: ArrowKey, size: SheetSize): string {
  const [column, row] = columnAndRow(at);
  const next = {
    ArrowUp: addressOf(column, row - 1),
    ArrowDown: addressOf(column, row + 1),
    ArrowLeft: addressOf(column - 1, row),
    ArrowRight: addressOf(column + 1, row),
  }[key];
  return onSheet(next, size) ? next : at;
}
