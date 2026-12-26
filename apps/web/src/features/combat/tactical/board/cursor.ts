/**
 * The keyboard cursor: a square that the arrow keys move, so the keyboard can choose a square the way a click does.
 * This module holds the pure parts: where the cursor can go, where it starts, and the sentence a screen reader
 * hears for the square it is on.
 */
import type { ScenePlan } from './plan';
import type { BoardBody, BoardEffect, BoardToken, Square } from './types';
import { keyOfSquare, parseEdge, squareKey } from './util';

/** What the cursor needs to know of the battlefield. */
export interface CursorField {
  width: number;
  height: number;
  origin: Square;
  exits: ReadonlySet<string>;
}

/** The arrow keys, as the step each one takes. */
export const ARROW_STEPS: ReadonlyMap<string, Square> = new Map<string, Square>([
  ['ArrowUp', [0, -1]],
  ['ArrowDown', [0, 1]],
  ['ArrowLeft', [-1, 0]],
  ['ArrowRight', [1, 0]],
]);

/** Whether the square lies on the battlefield. */
export function onField(field: CursorField, [x, y]: Square): boolean {
  const [ox, oy] = field.origin;
  return x >= ox && y >= oy && x < ox + field.width && y < oy + field.height;
}

/** The two squares an edge key lies between: the one it names, and the one north or west of it. */
function edgeSquares(edge: string): [Square, Square] | null {
  const [cell = '', side = ''] = edge.split(':');
  const [x = Number.NaN, y = Number.NaN] = cell.split(',').map(Number);
  if (Number.isNaN(x) || Number.isNaN(y)) return null;
  if (side === 'north')
    return [
      [x, y],
      [x, y - 1],
    ];
  if (side === 'west')
    return [
      [x, y],
      [x - 1, y],
    ];
  return null;
}

/**
 * The squares past the edge of the battlefield that an exit leads to, by `"x,y"`. A click on one of them is how a
 * member chooses to leave, so the cursor can step onto them.
 */
export function exitCells(field: CursorField): Set<string> {
  const cells = new Set<string>();
  for (const exit of field.exits) {
    for (const square of edgeSquares(exit) ?? []) {
      if (!onField(field, square)) cells.add(keyOfSquare(square));
    }
  }
  return cells;
}

/** Whether the cursor can be on a square: any square of the battlefield, or one just past an exit. */
export function canStandOn(field: CursorField, square: Square): boolean {
  return onField(field, square) || exitCells(field).has(keyOfSquare(square));
}

/** The square one arrow key step from another, or the same square when the step would leave the cursor's bounds. */
export function stepCursor(field: CursorField, from: Square, key: string): Square {
  const step = ARROW_STEPS.get(key);
  if (!step) return from;
  const next: Square = [from[0] + step[0], from[1] + step[1]];
  return canStandOn(field, next) ? next : from;
}

/** The square nearest to another that the cursor can stand on. */
export function clampCursor(field: CursorField, square: Square): Square {
  const [ox, oy] = field.origin;
  return [
    Math.max(ox, Math.min(ox + field.width - 1, square[0])),
    Math.max(oy, Math.min(oy + field.height - 1, square[1])),
  ];
}

type CursorToken = Pick<BoardToken, 'id' | 'square' | 'side'> &
  Partial<
    Pick<
      BoardToken,
      | 'name'
      | 'badge'
      | 'facing'
      | 'selected'
      | 'acting'
      | 'target'
      | 'able'
      | 'turnOver'
      | 'unseen'
      | 'played'
      | 'hp'
    >
  >;

/**
 * Where the cursor starts when the board gets keyboard focus: the selected member, else the first member who can
 * act, else the square at the middle of the view.
 */
export function startCursor(field: CursorField, tokens: Iterable<CursorToken>, middle: Square): Square {
  let acting: Square | null = null;
  for (const token of tokens) {
    if (token.selected) return token.square;
    if (token.acting && token.side === 'party') acting ??= token.square;
  }
  return acting ?? clampCursor(field, middle);
}

/** The figure on a square. Where more than one stands there, the one the party sees comes first. */
export function tokenOn(tokens: Iterable<CursorToken>, square: Square): CursorToken | null {
  let found: CursorToken | null = null;
  for (const token of tokens) {
    if (token.square[0] !== square[0] || token.square[1] !== square[1]) continue;
    if (!token.unseen) return token;
    found ??= token;
  }
  return found;
}

function squares(count: number): string {
  return count === 1 ? '1 square' : `${count} squares`;
}

/**
 * Where a square is from a figure: "2 squares north and 1 east of Wren", or "Wren's square" for the figure's own
 * square. Whichever of north and south applies comes first.
 */
export function relativePhrase(square: Square, from: Square, name: string): string {
  const dx = square[0] - from[0];
  const dy = square[1] - from[1];
  if (dx === 0 && dy === 0) return `${name}'s square`;
  const vertical = dy === 0 ? null : { count: Math.abs(dy), way: dy < 0 ? 'north' : 'south' };
  const horizontal = dx === 0 ? null : { count: Math.abs(dx), way: dx < 0 ? 'west' : 'east' };
  const first = vertical ?? horizontal;
  const second = vertical ? horizontal : null;
  if (!first) return `${name}'s square`;
  const parts = [`${squares(first.count)} ${first.way}`];
  if (second) parts.push(`${second.count} ${second.way}`);
  return `${parts.join(' and ')} of ${name}`;
}

const SIDES = ['north', 'east', 'south', 'west'] as const;

/** The edge key of one side of a square. The east side of a square is the west side of the next one. */
function edgeOf([x, y]: Square, side: (typeof SIDES)[number]): string {
  if (side === 'east') return `${squareKey(x + 1, y)}:west`;
  if (side === 'south') return `${squareKey(x, y + 1)}:north`;
  return `${squareKey(x, y)}:${side}`;
}

/** Whether a square is open floor the party has seen. */
function isFloor(plan: ScenePlan, [x, y]: Square): boolean {
  const lx = x - plan.field.origin[0];
  const ly = y - plan.field.origin[1];
  return plan.inside(lx, ly) && plan.seen(lx, ly) && plan.open(lx, ly);
}

const NEIGHBOURS: readonly (readonly [(typeof SIDES)[number], Square])[] = [
  ['north', [0, -1]],
  ['east', [1, 0]],
  ['south', [0, 1]],
  ['west', [-1, 0]],
];

/**
 * The edge key of the exit that a square lies just past: the square isn't floor, and floor lies on the other side of
 * an exit edge. A square inside the battlefield's bounding box can be past an exit, so `onField` doesn't tell it.
 */
export function exitPast(plan: ScenePlan, square: Square): string | null {
  if (isFloor(plan, square)) return null;
  for (const [side, [dx, dy]] of NEIGHBOURS) {
    const edge = edgeOf(square, side);
    if (plan.field.exits.has(edge) && isFloor(plan, [square[0] + dx, square[1] + dy])) return edge;
  }
  return null;
}

/** What the sentence for a square draws on. */
export interface CursorScene {
  plan: ScenePlan;
  tokens: Iterable<CursorToken>;
  bodies: readonly BoardBody[];
  effects: readonly BoardEffect[];
}

const EFFECT_NAMES: Record<BoardEffect['kind'], string> = {
  web: 'Web',
  burning_oil_pool: 'Burning oil',
};

/** The name a screen reader hears for a figure, with the mark on it, and that a monster can't fight. */
function nameOf(token: CursorToken): string {
  const name = token.name ?? (token.badge ? `Monster ${token.badge}` : 'Creature');
  if (token.side === 'monsters' && token.able === false) return `${name}, helpless`;
  return token.played ? `${name}, takes no orders` : name;
}

/**
 * Whether ground the party hasn't seen lies behind walls: it shares a side with ground the party has seen, and the
 * view lists a wall on every side it shares. The caller has already named a door or an exit on any of its sides.
 */
function behindWall(plan: ScenePlan, square: Square): boolean {
  const { field } = plan;
  let shared = 0;
  for (const [side, [dx, dy]] of NEIGHBOURS) {
    const lx = square[0] + dx - field.origin[0];
    const ly = square[1] + dy - field.origin[1];
    if (!plan.inside(lx, ly) || !plan.seen(lx, ly)) continue;
    const {
      square: [ex, ey],
      side: wallSide,
    } = parseEdge(edgeOf(square, side));
    const walls = wallSide === 'north' ? field.northWalls : field.westWalls;
    if (!walls.has(squareKey(ex, ey))) return false;
    shared += 1;
  }
  return shared > 0;
}

/**
 * What the terrain of a square is: the doors and exits on its sides, else floor, rock, a column, or ground the party
 * hasn't seen.
 */
export function describeTerrain(plan: ScenePlan, square: Square): string[] {
  const { field } = plan;
  const lx = square[0] - field.origin[0];
  const ly = square[1] - field.origin[1];
  const doors = new Map<string, boolean>();
  for (const door of field.doors) for (const edge of door.edges) doors.set(edge, door.open);
  const found: string[] = [];
  for (const side of SIDES) {
    const edge = edgeOf(square, side);
    const open = doors.get(edge);
    if (open !== undefined) found.push(open ? 'Door, open' : 'Door, closed');
    else if (field.exits.has(edge)) found.push('Exit');
  }
  if (found.length > 0) return found;
  // Past the edge of the party's view of a field built from the map, the ground is as unknown as any it hasn't seen.
  const partial = field.derived && field.seen !== null;
  if (!plan.inside(lx, ly) && !partial) return ['Solid rock'];
  if (!plan.inside(lx, ly) || !plan.seen(lx, ly))
    return [behindWall(plan, square) ? 'Out of sight behind a wall' : 'Out of sight'];
  if (plan.column(lx, ly)) return ['Pillar'];
  if (!plan.open(lx, ly)) return ['Solid rock'];
  return ['Floor'];
}

/**
 * The sentence a screen reader hears when the cursor is on a square: what is there, then where it is from the
 * selected figure, such as "Exit, Wren, 2 squares north and 1 east of Orc". It never names the square by its
 * numbers. The screen adds what Enter does.
 */
export function describeSquare(scene: CursorScene, square: Square): string {
  const tokens = [...scene.tokens];
  const selected = tokens.find((candidate) => candidate.selected && candidate.name);
  const here = tokens.filter(
    (token) => token.square[0] === square[0] && token.square[1] === square[1] && token !== selected,
  );
  const things = describeTerrain(scene.plan, square);
  const standing = [
    ...here.map(nameOf),
    ...scene.bodies
      .filter((body) => body.square[0] === square[0] && body.square[1] === square[1])
      .map((body) => (body.name ? `Body of ${body.name}` : 'Body')),
  ];
  // Plain floor needs no word when something stands on it.
  if (standing.length > 0 && things.length === 1 && things[0] === 'Floor') things.length = 0;
  things.push(...standing);
  for (const effect of scene.effects) {
    if (effect.squares.some((covered) => covered[0] === square[0] && covered[1] === square[1])) {
      things.push(EFFECT_NAMES[effect.kind]);
    }
  }
  if (selected?.name) things.push(relativePhrase(square, selected.square, selected.name));
  return `${things.join(', ')}.`;
}
