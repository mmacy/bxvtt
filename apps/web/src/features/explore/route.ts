/**
 * Finds the way for a walk over the squares and doors that the player view lists, and names the places it can go to. It
 * applies no rule: bxapi judges each step of a walk when the walk sends it.
 */
import type { EdgeView, ExploredLevelView } from '@bxvtt/shared/bxapi';
import type { PlayerView, WalkTarget } from '@bxvtt/shared/protocol';
import { areaPlace, capitalizeFirst } from '@bxvtt/shared/text';
import { edgeCells, edgeKey, type Direction, type ParsedEdgeKey } from '@/map';
import { DIRECTIONS } from './actions';
import type { DoorLore, PartyLocation } from './lore';

export type Square = readonly [x: number, y: number];

const VECTOR: Readonly<Record<Direction, Square>> = {
  north: [0, -1],
  east: [1, 0],
  south: [0, 1],
  west: [-1, 0],
};

/** One step of a way. */
export interface RouteStep {
  direction: Direction;
  /** The square the step arrives on. */
  to: Square;
  /** The shut door in the step's way, or `null`. */
  door: { edge: EdgeView; beenThrough: boolean } | null;
}

/** A place that a walk can go to. */
export interface Place {
  to: WalkTarget;
  goals: readonly Square[];
  /** The place inside a sentence, such as "the guardroom", or `null` for a square with no name. */
  name: string | null;
}

const key = (x: number, y: number) => `${x},${y}`;
const same = (a: Square, b: Square) => a[0] === b[0] && a[1] === b[1];

/** The player view's record of the level the party is on, and the party's square and facing. */
export function partyLevel(
  view: PlayerView,
): { level: ExploredLevelView; at: Square; facing: Direction | null } | null {
  const { location } = view;
  if (location.kind !== 'dungeon' || !location.position) return null;
  const level = view.explored.find(
    (entry) => entry.dungeon_id === location.dungeon_id && entry.level_number === location.level_number,
  );
  return level === undefined
    ? null
    : { level, at: [location.position[0], location.position[1]], facing: location.facing ?? null };
}

/**
 * The squares of the party's level that it has certainly stood on. The view marks none, but it lists the squares that the
 * party walked before the ones it only saw. So every square that comes before one the party walked was walked too. The
 * view also lists the walked squares of each room, and this browser remembers where the party was.
 *
 * @param view - The player view.
 * @param history - The party's locations that this browser saw.
 */
export function stoodOn(view: PlayerView, history: readonly PartyLocation[] = []): ReadonlySet<string> {
  const here = partyLevel(view);
  if (here === null) return new Set();
  const { level } = here;
  const stood = new Set([
    key(here.at[0], here.at[1]),
    ...level.areas.flatMap((area) => area.cells.map(([x, y]) => key(x, y))),
  ]);
  for (const past of history) {
    if (past.dungeon_id === level.dungeon_id && past.level_number === level.level_number && past.position)
      stood.add(key(past.position[0], past.position[1]));
  }
  const last = level.cells.findLastIndex(([x, y]) => stood.has(key(x, y)));
  for (const [x, y] of level.cells.slice(0, last + 1)) stood.add(key(x, y));
  return stood;
}

export interface RouteOptions {
  /** The party's locations that this browser saw, for {@link beenThrough}. */
  history?: readonly PartyLocation[];
  /** What is known of the level's doors, by edge key. */
  doors?: (edge: string) => DoorLore | undefined;
}

/**
 * Tells which doors of the party's level the party has gone through. The view doesn't say, but it lists the squares that
 * the party walked in the order of its first visits. A square that the party came to on foot has a neighbor that it walked
 * earlier, so when the only such neighbor is across the door, the party came through the door. When there is another one,
 * the party may have gone around, and only this browser's record of the step through the door counts. A walk then goes
 * around too, or stops one door early.
 *
 * @returns Whether the party has gone through the door between two squares.
 */
export function beenThrough(
  view: PlayerView,
  history: readonly PartyLocation[] = [],
): (from: Square, to: Square) => boolean {
  const here = partyLevel(view);
  if (here === null) return () => false;
  const { level } = here;
  const stood = stoodOn(view, history);
  const order = new Map(level.cells.map(([x, y], index) => [key(x, y), index]));
  const crossed = new Set<string>();
  history.forEach((past, index) => {
    const next = history[index + 1];
    if (
      next?.position &&
      past.position &&
      [past, next].every(
        (each) => each.dungeon_id === level.dungeon_id && each.level_number === level.level_number,
      )
    )
      crossed.add([past.position, next.position].map(([x, y]) => key(x, y)).join(' '));
  });
  /** Whether the party first came to `square` from `neighbor`. */
  const cameFrom = (square: Square, neighbor: Square): boolean => {
    const at = order.get(key(square[0], square[1])) ?? 0;
    if (level.transitions.some((transition) => same(transition.position, square))) return false;
    const earlier = DIRECTIONS.filter((direction) => {
      const edge = level.edges[edgeKey(square[0], square[1], direction)];
      const beside = order.get(key(square[0] + VECTOR[direction][0], square[1] + VECTOR[direction][1]));
      return edge !== undefined && edge.kind !== 'wall' && beside !== undefined && beside < at;
    });
    const [only] = earlier;
    return (
      only !== undefined &&
      earlier.length === 1 &&
      same([square[0] + VECTOR[only][0], square[1] + VECTOR[only][1]], neighbor)
    );
  };
  return (from, to) => {
    const [a, b] = [key(from[0], from[1]), key(to[0], to[1])];
    if (!stood.has(a) || !stood.has(b)) return false;
    return crossed.has(`${a} ${b}`) || crossed.has(`${b} ${a}`) || cameFrom(from, to) || cameFrom(to, from);
  };
}

/**
 * The shortest way from the party's square to the nearest of the goals, or `null` when the party knows none. While another
 * way is known, it goes around a shut door that the party hasn't been through or that wouldn't open, and around a trap
 * that sprang. Of two ways of one length, it takes the straighter.
 *
 * @param view - The player view.
 * @param goals - The squares to reach.
 * @param options - What this browser and the server remember.
 */
export function findRoute(
  view: PlayerView,
  goals: readonly Square[],
  options: RouteOptions = {},
): RouteStep[] | null {
  const here = partyLevel(view);
  if (here === null) return null;
  const { level, at, facing } = here;
  const cells = new Set(level.cells.map(([x, y]) => key(x, y)));
  // A passage leads off the level, though its edge reads as open.
  const passages = new Set(
    level.transitions.flatMap((transition) =>
      transition.kind === 'passage' && transition.side != null
        ? [edgeKey(transition.position[0], transition.position[1], transition.side)]
        : [],
    ),
  );
  const through = beenThrough(view, options.history);
  const beside = (from: Square, direction: Direction): Square => [
    from[0] + VECTOR[direction][0],
    from[1] + VECTOR[direction][1],
  ];
  const edgeAt = (from: Square, direction: Direction, careful: boolean): EdgeView | null => {
    const name = edgeKey(from[0], from[1], direction);
    const edge = level.edges[name];
    if (edge === undefined || edge.kind === 'wall' || passages.has(name)) return null;
    if (!careful) return edge;
    const lore = options.doors?.(name);
    const shut = edge.kind === 'door' && edge.door_open !== true;
    if (edge.trap_state === 'sprung') return null;
    if (shut && (lore?.locked === true || lore?.stuck === true || !through(from, beside(from, direction))))
      return null;
    return edge;
  };
  for (const careful of [true, false]) {
    const distance = new Map<string, number>();
    const queue: Square[] = goals.filter(([x, y]) => cells.has(key(x, y)));
    for (const [x, y] of queue) distance.set(key(x, y), 0);
    for (let i = 0; i < queue.length && !distance.has(key(at[0], at[1])); i += 1) {
      const from = queue[i];
      if (from === undefined) break;
      for (const direction of DIRECTIONS) {
        const next = beside(from, direction);
        const name = key(next[0], next[1]);
        if (!cells.has(name) || distance.has(name) || edgeAt(from, direction, careful) === null) continue;
        distance.set(name, (distance.get(key(from[0], from[1])) ?? 0) + 1);
        queue.push(next);
      }
    }
    const length = distance.get(key(at[0], at[1]));
    if (length === undefined) continue;
    let left: number = length;
    const steps: RouteStep[] = [];
    let from = at;
    let heading = facing;
    while (left > 0) {
      const wanted: number = left - 1;
      const order = heading === null ? DIRECTIONS : [heading, ...DIRECTIONS];
      const start = from;
      const direction = order.find(
        (candidate) =>
          distance.get(key(start[0] + VECTOR[candidate][0], start[1] + VECTOR[candidate][1])) === wanted &&
          edgeAt(start, candidate, careful) !== null,
      );
      const edge = direction === undefined ? null : edgeAt(from, direction, careful);
      if (direction === undefined || edge === null) return null;
      const to = beside(from, direction);
      steps.push({
        direction,
        to,
        door:
          edge.kind === 'door' && edge.door_open !== true ? { edge, beenThrough: through(from, to) } : null,
      });
      from = to;
      heading = direction;
      left = wanted;
    }
    return steps;
  }
  return null;
}

/** The two squares beside a door, for a walk up to it: the ones on the party's map. */
export function besideDoor(view: PlayerView, edge: ParsedEdgeKey): Square[] {
  const here = partyLevel(view);
  if (here === null) return [];
  return edgeCells(edge).filter((side) => here.level.cells.some((cell) => same(cell, side)));
}

// Places ------------------------------------------------------------------------------------------------------

const STAIRS: Readonly<Record<string, string>> = {
  stairs_up: 'the stairs up',
  stairs_down: 'the stairs down',
};

/**
 * The place that a square belongs to: a stair, a room that the party has entered, or the square alone. A square of the
 * room the party is in has no name, because the party is there already.
 */
export function placeAt(view: PlayerView, square: Square): Place {
  const here = partyLevel(view);
  const goals = [square];
  const stair = here?.level.transitions.find(
    (transition) => transition.kind in STAIRS && same(transition.position, square),
  );
  if (stair !== undefined)
    return {
      to: { kind: 'transition', x: square[0], y: square[1] },
      goals,
      name: STAIRS[stair.kind] ?? null,
    };
  const area = here?.level.areas.find((entry) => entry.cells.some((cell) => same(cell, square)));
  if (here && area && !area.cells.some((cell) => same(cell, here.at)))
    return { to: { kind: 'room', area_id: area.id }, goals, name: areaPlace(area.name) };
  return { to: { kind: 'square', x: square[0], y: square[1] }, goals, name: null };
}

/** The name of the way out of a dungeon: the way back to town, or in a game with a map, where it leads to a hex, the exit. */
export function wayOutName(view: Pick<PlayerView, 'travel'>): string {
  return view.travel == null ? 'the way back to town' : 'the exit';
}

/** The way out of the dungeon, or `null` while the party doesn't know of one on its level or stands on it. */
export function wayOut(view: PlayerView): Place | null {
  const here = partyLevel(view);
  const entrance = here?.level.entrance;
  if (!here || !entrance || same(entrance, here.at)) return null;
  return { to: { kind: 'way_out' }, goals: [entrance], name: wayOutName(view) };
}

/** A place that **Go to** lists. */
export interface ListedPlace extends Place {
  label: string;
  /** The room a stair is in, for telling two stairs apart, or `null`. */
  room: string | null;
}

/**
 * The places on the party's level that the party can walk to: each room it has entered, each stair, and the way out
 * of the dungeon. The room or the stair where the party is isn't one.
 */
export function placesToGo(view: PlayerView, options: RouteOptions = {}): ListedPlace[] {
  const here = partyLevel(view);
  if (here === null) return [];
  const { level, at } = here;
  const rooms = level.areas
    .filter((area) => !area.cells.some((cell) => same(cell, at)))
    .map((area) => ({
      to: { kind: 'room' as const, area_id: area.id },
      goals: area.cells,
      name: areaPlace(area.name),
      room: null,
    }));
  const stairs = level.transitions
    .filter((transition) => transition.kind in STAIRS && !same(transition.position, at))
    .map((transition) => {
      const area = level.areas.find((entry) => entry.cells.some((cell) => same(cell, transition.position)));
      const twins = level.transitions.filter((other) => other.kind === transition.kind).length > 1;
      return {
        ...placeAt(view, transition.position),
        room: twins && area ? capitalizeFirst(areaPlace(area.name)) : null,
      };
    });
  const out = wayOut(view);
  return [...rooms, ...stairs, ...(out === null ? [] : [{ ...out, room: null }])]
    .filter((place) => findRoute(view, place.goals, options) !== null)
    .map((place) => ({ ...place, label: capitalizeFirst(place.name ?? '') }));
}

// Words -------------------------------------------------------------------------------------------------------

/** The hint for a square that a click walks to. */
export function walkHint(place: Place): string {
  return place.name === null ? 'Walk here.' : `Walk to ${place.name}.`;
}

/** The hint on a phone after the first tap on a square. The strings have no form for a square with no name. */
export function tapAgainHint(place: Place): string {
  return place.name === null ? 'Tap again to walk here.' : `Tap again to walk to ${place.name}.`;
}

/** What the line says during a walk. The strings have no form for a square with no name. */
export function walkLine(place: Place): string {
  return place.name === null ? 'Walking here.' : `Walking to ${place.name}.`;
}
