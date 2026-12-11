/**
 * The keyboard cursor: a square that the arrow keys move, so the keyboard can choose a square the way a click does.
 * This module holds the pure parts: where the cursor can go, where it starts, and the sentence a screen reader
 * hears for the square it is on.
 */
import type { ScenePlan } from './plan';
import type { BoardBody, BoardEffect, BoardToken, Square } from './types';
import { keyOfSquare, squareKey } from './util';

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
      'name' | 'badge' | 'facing' | 'selected' | 'acting' | 'target' | 'able' | 'turnOver' | 'unseen' | 'hp'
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

/** Where a square is from a figure: "2 squares east and 1 square south of Wren". */
export function relativePhrase(square: Square, from: Square, name: string): string {
  const dx = square[0] - from[0];
  const dy = square[1] - from[1];
  if (dx === 0 && dy === 0) return `Where ${name} stands`;
  const parts: string[] = [];
  if (dx !== 0) parts.push(`${squares(Math.abs(dx))} ${dx < 0 ? 'west' : 'east'}`);
  if (dy !== 0) parts.push(`${squares(Math.abs(dy))} ${dy < 0 ? 'north' : 'south'}`);
  return `${parts.join(' and ')} of ${name}`;
}

const SIDES = ['north', 'east', 'south', 'west'] as const;

/** The edge key of one side of a square. The east side of a square is the west side of the next one. */
function edgeOf([x, y]: Square, side: (typeof SIDES)[number]): string {
  if (side === 'east') return `${squareKey(x + 1, y)}:west`;
  if (side === 'south') return `${squareKey(x, y + 1)}:north`;
  return `${squareKey(x, y)}:${side}`;
}

/** What the sentence for a square draws on. */
export interface CursorScene {
  plan: ScenePlan;
  tokens: Iterable<CursorToken>;
  bodies: readonly BoardBody[];
  effects: readonly BoardEffect[];
}

const EFFECT_NAMES: Record<BoardEffect['kind'], string> = {
  web: 'A web',
  burning_oil_pool: 'Burning oil',
};

function facingPhrase(facing: BoardToken['facing']): string {
  return facing ? `facing ${facing}` : '';
}

/** The sentence a screen reader hears for a figure. */
function describeToken(token: CursorToken): string {
  const who = token.name ?? (token.badge ? `Monster ${token.badge}` : 'A figure');
  const kind = token.side === 'party' ? 'a member of the party' : 'a monster';
  const states = [
    facingPhrase(token.facing),
    token.able === false ? 'helpless' : '',
    token.turnOver ? 'turn over' : '',
    token.selected ? 'selected' : '',
    token.target ? 'can be chosen' : '',
    token.unseen ? "the party can't see it" : '',
    token.hp ? `${token.hp.current} of ${token.hp.max} hit points` : '',
  ].filter(Boolean);
  return [`${who}, ${kind}`, ...states].join(', ') + '.';
}

const OPEN_FLOOR = 'Open floor';

/** The sentence for the terrain of a square. */
function describeTerrain(plan: ScenePlan, square: Square): string {
  const { field } = plan;
  const lx = square[0] - field.origin[0];
  const ly = square[1] - field.origin[1];
  if (!plan.inside(lx, ly)) return 'Past an exit';
  if (!plan.seen(lx, ly)) return 'Unexplored';
  if (plan.column(lx, ly)) return 'A column';
  if (!plan.open(lx, ly)) return 'Solid stone';
  return OPEN_FLOOR;
}

/** The sentence for the walls, doors, and exits on the sides of a square. */
function describeSides(plan: ScenePlan, square: Square): string {
  const { field } = plan;
  const doors = new Map<string, boolean>();
  for (const door of field.doors) for (const edge of door.edges) doors.set(edge, door.open);
  const [x, y] = square;
  const walls = {
    north: field.northWalls.has(squareKey(x, y)),
    south: field.northWalls.has(squareKey(x, y + 1)),
    west: field.westWalls.has(squareKey(x, y)),
    east: field.westWalls.has(squareKey(x + 1, y)),
  };
  const parts: string[] = [];
  for (const side of SIDES) {
    const edge = edgeOf(square, side);
    const door = doors.get(edge);
    if (door !== undefined) parts.push(`${door ? 'an open' : 'a closed'} door on the ${side} side`);
    else if (field.exits.has(edge)) parts.push(`an exit on the ${side} side`);
    else if (walls[side]) parts.push(`a wall on the ${side} side`);
  }
  if (parts.length === 0) return '';
  const text = parts.join(', ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/** The sentence a screen reader hears when the cursor is on a square. */
export function describeSquare(scene: CursorScene, square: Square): string {
  const tokens = [...scene.tokens];
  const token = tokenOn(tokens, square);
  const sentences: string[] = [];
  if (token) sentences.push(describeToken(token));
  const terrain = describeTerrain(scene.plan, square);
  // A figure that stands on plain floor needs no word for the floor.
  if (!(token && terrain === OPEN_FLOOR)) sentences.push(`${terrain}.`);
  const sides = describeSides(scene.plan, square);
  if (sides) sentences.push(`${sides}.`);
  if (scene.bodies.some((body) => body.square[0] === square[0] && body.square[1] === square[1])) {
    sentences.push('A body lies here.');
  }
  for (const effect of scene.effects) {
    if (effect.squares.some((covered) => covered[0] === square[0] && covered[1] === square[1])) {
      sentences.push(`${EFFECT_NAMES[effect.kind]}.`);
    }
  }
  const selected = tokens.find((candidate) => candidate.selected && candidate.name);
  sentences.push(
    selected?.name
      ? `${relativePhrase(square, selected.square, selected.name)}.`
      : `Square ${square[0]}, ${square[1]}.`,
  );
  return sentences.join(' ');
}
