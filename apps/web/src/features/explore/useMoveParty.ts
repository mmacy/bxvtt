/**
 * The one way the party steps a square, for every control that moves it: the arrow keys, a click on the map, the
 * map's context menu, the command palette, and the scene panel's passages.
 *
 * A step toward a closed door opens the door with `open_door`. In a game with no referee the party then stays, so
 * whatever the opened door brings arrives before the choice to go in, and the next step goes through. At a table with a
 * referee the step goes through once bxapi has opened the door. bxapi decides whether the door opens: a stuck, locked,
 * held, or gated door refuses, and its refusal shows where a blocked step's does, while the party stays where it is. The
 * client never guesses at a door's state beyond what the player view states. A step toward a door whose trap the party
 * has seen spring sends nothing and says so.
 */
import type { PlayerView } from '@bxvtt/shared/protocol';
import { directionLabel } from '@bxvtt/shared/text';
import { useCallback } from 'react';
import { canSendCommand, useNoReferee, usePermissionContext, useTableStoreApi, type TableStore } from '@/app';
import type { Direction } from '@/map';
import { doorsHere, partyEdge } from './actions';
import { useMapFeedback } from './feedback';
import type { MoveOutcome } from './partyKeys';
import { useExploreSend } from './useExploreSend';

/** The closed door the party knows on one side of its cell, or `undefined`. */
function closedDoor(view: PlayerView, direction: Direction) {
  const door = doorsHere(view).find((candidate) => candidate.direction === direction);
  return door === undefined || door.open ? undefined : door;
}

/**
 * Whether a step in `direction` stops at a door whose trap the party has seen spring: a closed door whose
 * `trap_state` is `sprung`. Such a trap can roll again when it resets, so the client sends nothing and the party
 * opens the door from its menu. A found or removed trap can't roll again, so its door opens like any other.
 */
export function stopsAtTrappedDoor(view: PlayerView, direction: Direction): boolean {
  return closedDoor(view, direction)?.trap === 'sprung';
}

/** What the party reads beside it when a step stops at a door whose trap it has seen spring. */
export function trappedDoorText(direction: Direction): string {
  return `The door to the ${directionLabel(direction).toLowerCase()} is trapped.`;
}

/**
 * Whether a step in `direction` opens a door first: the party knows a closed door on that side, the party hasn't
 * seen a trap on it spring, and the viewer may open doors. A door wedged shut opens too when bxapi says so, as it does
 * from the door's menu.
 *
 * @param view - The player view, which states what the party knows of the door.
 * @param mayOpen - Whether the viewer may send `open_door` now.
 */
export function opensDoorFirst(view: PlayerView, direction: Direction, mayOpen: boolean): boolean {
  if (!mayOpen) return false;
  const door = closedDoor(view, direction);
  return door !== undefined && door.trap !== 'sprung';
}

/** Whether two locations are the same cell of the same level. */
function sameCell(a: PlayerView['location'], b: PlayerView['location']): boolean {
  if (a.kind !== 'dungeon' || b.kind !== 'dungeon') return false;
  return (
    a.dungeon_id === b.dungeon_id &&
    a.level_number === b.level_number &&
    a.position?.[0] === b.position?.[0] &&
    a.position?.[1] === b.position?.[1]
  );
}

/**
 * Whether the party can step through the door that `open_door` just answered: the party is still exploring on the
 * cell it opened the door from, and the door stands open. A trap on the door, or monsters beyond it, can end the
 * exploring, and a trap such as a chute can carry the party away from the door.
 *
 * @param from - Where the party stood when it opened the door.
 */
export function stepsThrough(
  state: ReturnType<TableStore['getState']>,
  direction: Direction,
  from: PlayerView['location'],
): boolean {
  const game = state.game;
  if (game === null || game.mode !== 'exploring' || !sameCell(game.view.location, from)) return false;
  const edge = partyEdge(game.view, direction);
  return edge?.kind === 'door' && edge.door_open === true;
}

/** The tables where a step is opening a door now, so a held key's repeats wait for the door. */
const opening = new WeakSet<TableStore>();

export interface MoveOptions {
  /** A held or repeated key, which the app drops while another action is on its way. */
  repeatable?: boolean;
}

/**
 * Moves the party one square, opening a closed door in the way.
 *
 * @returns `move`, which resolves once the step, or the door that stopped it, has its answer: `door` when a door opened
 *   and the party stays in front of it.
 */
export function useMoveParty(): (direction: Direction, options?: MoveOptions) => Promise<MoveOutcome> {
  const { send } = useExploreSend();
  const store = useTableStoreApi();
  const permissions = usePermissionContext();
  const say = useMapFeedback((s) => s.say);
  const bumpInto = useMapFeedback((s) => s.bumpInto);
  const noReferee = useNoReferee();
  return useCallback(
    async (direction: Direction, options: MoveOptions = {}) => {
      // A repeat of the key that opens a door would send a second `open_door`, or step before the door opens.
      if (opening.has(store)) return 'step';
      const view = store.getState().game?.view ?? null;
      if (view !== null && stopsAtTrappedDoor(view, direction)) {
        say(trappedDoorText(direction));
        store.getState().endWalk();
        bumpInto(direction);
        return 'step';
      }
      const mayOpen = canSendCommand(permissions, 'open_door').allowed;
      if (view !== null && opensDoorFirst(view, direction, mayOpen)) {
        opening.add(store);
        try {
          const opened = await send(
            { command_type: 'open_door', direction },
            { feedback: 'map', repeatable: options.repeatable },
          );
          if (opened.status !== 'accepted' || !stepsThrough(store.getState(), direction, view.location))
            return 'step';
          if (noReferee) return 'door';
          // The step after the door is deliberate, so the app's pacing delays it instead of dropping it.
          await send({ command_type: 'move_party', direction }, { feedback: 'map' });
        } finally {
          opening.delete(store);
        }
        return 'step';
      }
      await send(
        { command_type: 'move_party', direction },
        { feedback: 'map', repeatable: options.repeatable },
      );
      return 'step';
    },
    [send, store, permissions, say, bumpInto, noReferee],
  );
}
