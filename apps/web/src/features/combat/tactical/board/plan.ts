/**
 * What the scenery has to draw, decided from the battlefield without drawing anything: which squares are rock,
 * where the columns, doors, and passages are. A battlefield is one of two kinds. One that a referee supplied is a
 * hall: a tall wall stands behind it, low walls stand at its sides, and a blocked square with floor all around it is
 * a column. One that the session built from a dungeon map is cut out of rock.
 *
 * The referee sees all of a battlefield built from a map, so everything on it that isn't floor is rock, and so is
 * the ground around it. The party sees only part of it. Its view lists a wall on each side of a seen square where the
 * ground ends, so the party's board draws rock only behind a wall that the view lists, a door, or a blocked square.
 * The rest of the ground the party hasn't seen is dark.
 */
import type { BoardDoor, BoardField, Square } from './types';
import { keyOfSquare, parseEdge, squareKey } from './util';

/** A battlefield as the scenery reads it. */
export interface SceneField {
  wilderness: boolean;
  reachableExits: Set<string>;
  width: number;
  height: number;
  origin: Square;
  blocked: Set<string>;
  northWalls: Set<string>;
  westWalls: Set<string>;
  exits: Set<string>;
  seen: Set<string> | null;
  doors: readonly BoardDoor[];
  derived: boolean;
}

/** Turn a battlefield as the board is given it into what `planScenery` reads. */
export function fieldOf(field: BoardField): SceneField {
  const northWalls = new Set<string>();
  const westWalls = new Set<string>();
  for (const wall of field.walls) {
    const [square = '', side = ''] = wall.split(':');
    (side === 'north' ? northWalls : westWalls).add(square);
  }
  return {
    wilderness: field.wilderness ?? false,
    reachableExits: new Set(field.reachableExits),
    width: field.width,
    height: field.height,
    origin: field.origin ?? [0, 0],
    blocked: new Set(field.blocked.map(keyOfSquare)),
    northWalls,
    westWalls,
    exits: new Set(field.exits),
    seen: field.seen ? new Set(field.seen.map(keyOfSquare)) : null,
    doors: field.doors ?? [],
    derived: field.derived ?? false,
  };
}

/** An edge between two squares, in squares local to the battlefield (counted from its origin). */
export interface LocalEdge {
  side: string;
  lx: number;
  ly: number;
  /** The square on the other side of the edge, north or west of the one it belongs to. */
  first: Square;
  /** The step from `first` to the square the edge belongs to. */
  step: Square;
}

export interface ThinDoor {
  open: boolean;
  first: boolean;
  last: boolean;
}

/** A door in a wall of rock. */
export interface RockDoor {
  edges: LocalEdge[];
  open: boolean;
  /** Whether the open floor is on the far (north or west) side of the door. */
  far: boolean;
}

export interface ExitMark {
  lx: number;
  ly: number;
  dx: number;
  dy: number;
}

export interface ScenePlan {
  field: SceneField;
  inside(lx: number, ly: number): boolean;
  seen(lx: number, ly: number): boolean;
  blocked(lx: number, ly: number): boolean;
  northWall(lx: number, ly: number): boolean;
  westWall(lx: number, ly: number): boolean;
  /** Whether an exit lies on a side of the square at the local square, by the edge key's own square and side. */
  exit(lx: number, ly: number, side: string): boolean;
  /** Whether the square is a round column, which only a hall has. */
  column(lx: number, ly: number): boolean;
  /** Floor that a combatant can stand on. */
  open(lx: number, ly: number): boolean;
  /** Whether the square is solid rock. */
  rock(lx: number, ly: number): boolean;
  /** Whether rock stands against the side of the open floor at lx, ly that faces dx, dy, one step along an axis. */
  walled(lx: number, ly: number, dx: number, dy: number): boolean;
  /**
   * Whether the side of the open floor at lx, ly that faces dx, dy looks out on ground the party hasn't seen, with
   * no wall, door, or exit between them.
   */
  dark(lx: number, ly: number, dx: number, dy: number): boolean;
  /** Whether the square is rock whose south face is in view, because open floor lies south of it. */
  face(lx: number, ly: number): boolean;
  /** Whether a wall's top runs along the side of a square of rock that faces lx, ly, which is dx, dy from it. */
  lined(lx: number, ly: number, dx: number, dy: number): boolean;
  /** Doors between two squares of open floor, which are part of a low wall, by `"lx,ly:side"`. */
  thinDoors: Map<string, ThinDoor>;
  rockDoors: RockDoor[];
  /** The floor that runs on past an exit of a battlefield cut out of rock, by local square, and the way it runs. */
  passages: Map<string, Square>;
  exitMarks: ExitMark[];
  openBoundary: boolean;
}

const local = (lx: number, ly: number): string => squareKey(lx, ly);

const SIDES: readonly Square[] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];
const DIAGONALS: readonly Square[] = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
];

export function planScenery(field: SceneField): ScenePlan {
  const { width, height, derived } = field;
  const [ox, oy] = field.origin;
  const key = (lx: number, ly: number): string => squareKey(lx + ox, ly + oy);
  const inside = (lx: number, ly: number): boolean => lx >= 0 && ly >= 0 && lx < width && ly < height;
  const seen = (lx: number, ly: number): boolean =>
    inside(lx, ly) && (!field.seen || field.seen.has(key(lx, ly)));
  const blocked = (lx: number, ly: number): boolean => inside(lx, ly) && field.blocked.has(key(lx, ly));
  const northWall = (lx: number, ly: number): boolean => field.northWalls.has(key(lx, ly));
  const westWall = (lx: number, ly: number): boolean => field.westWalls.has(key(lx, ly));
  const exit = (lx: number, ly: number, side: string): boolean => field.exits.has(`${key(lx, ly)}:${side}`);
  const column = (lx: number, ly: number): boolean =>
    !derived &&
    !field.wilderness &&
    blocked(lx, ly) &&
    !blocked(lx - 1, ly) &&
    !blocked(lx + 1, ly) &&
    !blocked(lx, ly - 1) &&
    !blocked(lx, ly + 1);
  const open = (lx: number, ly: number): boolean => seen(lx, ly) && !blocked(lx, ly);
  const sides = (edge: string): LocalEdge => {
    const {
      square: [x, y],
      side,
    } = parseEdge(edge);
    const [lx, ly] = [x - ox, y - oy];
    return side === 'north'
      ? { side, lx, ly, first: [lx, ly - 1], step: [0, 1] }
      : { side, lx, ly, first: [lx - 1, ly], step: [1, 0] };
  };

  // A door between two squares of open floor is part of a low wall. Any other door is in a wall of rock.
  const thinDoors = new Map<string, ThinDoor>();
  const rockDoors: RockDoor[] = [];
  const doorEdges = new Set<string>();
  for (const door of field.doors) {
    const edges = door.edges.map(sides).sort((a, b) => a.ly - b.ly || a.lx - b.lx);
    const head = edges[0];
    if (!head) continue;
    for (const edge of door.edges) doorEdges.add(edge);
    const far = open(head.first[0], head.first[1]);
    const near = open(head.lx, head.ly);
    if (far && near) {
      edges.forEach((edge, index) => {
        thinDoors.set(`${local(edge.lx, edge.ly)}:${edge.side}`, {
          open: door.open,
          first: index === 0,
          last: index === edges.length - 1,
        });
      });
    } else if (far || near) rockDoors.push({ edges, open: door.open, far });
  }

  // Past an exit of a battlefield cut out of rock, the floor runs on into the dark.
  const passages = new Map<string, Square>();
  const exitMarks: ExitMark[] = [];
  const openBoundary =
    field.wilderness &&
    Array.from({ length: width }, (_, x) => exit(x, 0, 'north') && exit(x, height, 'north')).every(Boolean) &&
    Array.from({ length: height }, (_, y) => exit(0, y, 'west') && exit(width, y, 'west')).every(Boolean);
  if (derived || field.wilderness) {
    for (const edge of field.exits) {
      if (openBoundary && !field.reachableExits.has(edge)) continue;
      const { first, lx, ly, step } = sides(edge);
      const far = open(first[0], first[1]);
      const near = open(lx, ly);
      if (far === near) continue;
      const [dx, dy] = far ? step : ([-step[0], -step[1]] as const);
      const [from, beyond] = far ? [first, [lx, ly] as const] : [[lx, ly] as const, first];
      exitMarks.push({ lx: from[0], ly: from[1], dx, dy });
      if (derived && !doorEdges.has(edge)) passages.set(local(beyond[0], beyond[1]), [dx, dy]);
    }
  }
  const passage = (lx: number, ly: number): boolean => passages.has(local(lx, ly));
  const shut = (lx: number, ly: number): boolean => !open(lx, ly) && !passage(lx, ly);
  // The party's view of a battlefield built from a map. Rock comes from the walls it lists, not from the ground it
  // hasn't seen.
  const partial = derived && field.seen !== null;
  /** Whether the view lists a wall or a door on the side of the square at lx, ly that faces dx, dy. */
  const listed = (lx: number, ly: number, dx: number, dy: number): boolean => {
    const [sx, sy] = dx > 0 || dy > 0 ? [lx + dx, ly + dy] : [lx, ly];
    const side = dx === 0 ? 'north' : 'west';
    if ((side === 'north' ? northWall : westWall)(sx, sy)) return true;
    return doorEdges.has(`${key(sx, sy)}:${side}`);
  };
  const walled = (lx: number, ly: number, dx: number, dy: number): boolean => {
    if (!derived || !open(lx, ly) || !shut(lx + dx, ly + dy)) return false;
    return !partial || blocked(lx + dx, ly + dy) || listed(lx, ly, dx, dy);
  };
  const dark = (lx: number, ly: number, dx: number, dy: number): boolean =>
    partial && open(lx, ly) && shut(lx + dx, ly + dy) && !walled(lx, ly, dx, dy);
  // A wall's face, on the square north of the floor that the wall stands on.
  const faced = (lx: number, ly: number): boolean => shut(lx, ly) && walled(lx, ly + 1, 0, -1);
  // Whether the top of a wall runs along the side of the rock at lx - dx, ly - dy that faces lx, ly, on the party's
  // board: along a wall the view lists, on top of a wall's face, and up beside a face where the wall at its side runs
  // on past it. Where two of them meet at a corner, the top turns the corner.
  const edged = (lx: number, ly: number, dx: number, dy: number): boolean => {
    if (dx !== 0 && dy !== 0) return edged(lx, ly, dx, 0) && edged(lx, ly, 0, dy);
    if (open(lx, ly)) return walled(lx, ly, -dx, -dy);
    if (!faced(lx, ly)) return false;
    return dy > 0 || (dx !== 0 && walled(lx, ly + 1, -dx, 0));
  };
  // Rock fills whatever isn't floor: the blocked squares of a hall, and all the ground the referee doesn't see open
  // in a battlefield cut out of rock. On the party's board, rock is only where the top of a wall runs.
  const rock = (lx: number, ly: number): boolean => {
    if (!derived) return blocked(lx, ly) && !column(lx, ly);
    if (!shut(lx, ly)) return false;
    if (!partial || blocked(lx, ly)) return true;
    return [...SIDES, ...DIAGONALS].some(([dx, dy]) => edged(lx + dx, ly + dy, dx, dy));
  };
  const face = (lx: number, ly: number): boolean =>
    derived ? faced(lx, ly) : rock(lx, ly) && open(lx, ly + 1);
  const lined = (lx: number, ly: number, dx: number, dy: number): boolean => {
    const way = passages.get(local(lx, ly));
    if (way) return dx * way[0] + dy * way[1] === 0 && dx * dy === 0;
    if (!derived) return inside(lx, ly) && (!rock(lx, ly) || face(lx, ly));
    if (!partial) return open(lx, ly) || face(lx, ly);
    return edged(lx, ly, dx, dy);
  };

  return {
    field,
    inside,
    seen,
    blocked,
    northWall,
    westWall,
    exit,
    column,
    open,
    rock,
    walled,
    dark,
    face,
    lined,
    thinDoors,
    rockDoors,
    passages,
    exitMarks,
    openBoundary,
  };
}
