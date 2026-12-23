/**
 * What a click on the map does in a game with no referee: one step, a door that opens, a step through an open door, or a
 * walk. The line beside the actions says it before the click.
 */
import type { PlayerView } from '@bxvtt/shared/protocol';
import { directionBetween, edgeCells, parseEdgeKey, type Direction, type MapTarget } from '@/map';
import { partyEdge } from './actions';
import {
  besideDoor,
  findRoute,
  partyLevel,
  placeAt,
  tapAgainHint,
  walkHint,
  type Place,
  type RouteOptions,
  type RouteStep,
  type Square,
} from './route';

export type Aim =
  /** `wall` is a step into a wall, which only bxapi's refusal answers. */
  | { kind: 'step' | 'door' | 'through' | 'wall'; direction: Direction }
  | { kind: 'walk'; key: string; place: Place; route: RouteStep[] };

function squareOf(target: MapTarget): Square | null {
  switch (target.kind) {
    case 'cell':
      return target.floor ? [target.x, target.y] : null;
    case 'feature':
      return [target.feature.x, target.feature.y];
    case 'transition':
      return [target.transition.x, target.transition.y];
    default:
      return null;
  }
}

/** What a step toward one side of the party's square does. */
function sideAim(view: PlayerView, direction: Direction): Aim {
  const edge = partyEdge(view, direction);
  if (edge?.kind === 'door') return { kind: edge.door_open === true ? 'through' : 'door', direction };
  return { kind: edge?.kind === 'open' ? 'step' : 'wall', direction };
}

/** The walk to the nearest of some squares, or `null` when the party knows no way or is there. */
function walkAim(view: PlayerView, goals: readonly Square[], options: RouteOptions): Aim | null {
  const route = findRoute(view, goals, options);
  const first = route?.[0];
  const last = route?.at(-1);
  if (route === null || first === undefined || last === undefined) return null;
  // The party is already in front of the door where the walk would stop, so the click opens it.
  if (first.door !== null && !first.door.beenThrough) return { kind: 'door', direction: first.direction };
  return { kind: 'walk', key: last.to.join(','), place: placeAt(view, last.to), route };
}

/** The walk to the door that a square lies past, or `null` when no door on the party's map is beside the square. */
function doorAim(view: PlayerView, square: Square, options: RouteOptions): Aim | null {
  const level = partyLevel(view)?.level;
  if (level === undefined) return null;
  for (const [key, edge] of Object.entries(level.edges)) {
    if (edge.kind !== 'door') continue;
    const parsed = parseEdgeKey(key);
    if (parsed === null || !edgeCells(parsed).some((side) => side.join() === square.join())) continue;
    const before = besideDoor(view, parsed).filter((side) => side.join() !== square.join());
    const aim = walkAim(view, before, options);
    if (aim !== null) return aim;
  }
  return null;
}

/**
 * What a click on a target does, or `null` when it does nothing.
 *
 * @param view - The player view.
 * @param target - What is under the pointer.
 * @param options - What is known of the doors and the party's steps.
 */
export function aimAt(view: PlayerView, target: MapTarget, options: RouteOptions = {}): Aim | null {
  const here = partyLevel(view);
  if (here === null) return null;
  if (target.kind === 'edge') {
    if (target.edge.kind !== 'door') return null;
    const [a, b] = besideDoor(view, target.edge);
    const near = [a, b].find((square) => square !== undefined && square.join() === here.at.join());
    const far = [a, b].find((square) => square !== undefined && square !== near);
    if (near !== undefined) {
      const direction = target.direction ?? (far === undefined ? null : directionBetween(near, far));
      return direction === null ? null : sideAim(view, direction);
    }
    return walkAim(view, besideDoor(view, target.edge), options);
  }
  // The square past a door or a wall beside the party, which the party may never have seen.
  if (target.kind === 'cell' && !target.floor && target.direction !== null)
    return sideAim(view, target.direction);
  // An unseen square past a door elsewhere on the map.
  if (target.kind === 'cell' && !target.floor) return doorAim(view, [target.x, target.y], options);
  const square = squareOf(target);
  if (square === null || square.join() === here.at.join()) return null;
  const direction = directionBetween(here.at, square);
  if (direction !== null) {
    const side = sideAim(view, direction);
    if (side.kind !== 'wall') return side;
    return walkAim(view, [square], options) ?? side;
  }
  return walkAim(view, [square], options) ?? doorAim(view, square, options);
}

/**
 * The hint for a click.
 *
 * @param aim - What the click does.
 * @param again - Whether a first tap on a phone has shown the way.
 */
export function aimHint(aim: Aim | null, again = false): string | null {
  switch (aim?.kind) {
    case 'step':
      return `Step ${aim.direction}.`;
    case 'door':
      return 'Open the door.';
    case 'through':
      return 'Step through.';
    case 'walk':
      return again ? tapAgainHint(aim.place) : walkHint(aim.place);
    default:
      return null;
  }
}
