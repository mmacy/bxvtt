/**
 * The one way the party steps a square, for every control that moves it: the arrow keys, a click on the map, the
 * map's context menu, the command palette, and the scene panel's passages.
 *
 * A step toward a closed door opens the door first, with `open_door`, and steps through only once bxapi has opened
 * it. bxapi decides whether the door opens: a stuck, locked, held, or gated door refuses, and its refusal shows
 * beside the party where a blocked step's does, while the party stays where it is. A stuck or locked door's refusal
 * adds the way through that the door's own menu offers now, such as Force door. The client never guesses at a
 * door's state beyond what the player view states. A step toward a door whose trap the party has seen spring
 * sends nothing and says how to go through.
 */
import type { Rejection } from '@bxvtt/shared/bxapi';
import type { PlayerView } from '@bxvtt/shared/protocol';
import { directionLabel, joinList } from '@bxvtt/shared/text';
import { useCallback } from 'react';
import { canSendCommand, usePermissionContext, useTableStoreApi, type TableStore } from '@/app';
import type { Direction } from '@/map';
import type { MenuEntry } from '@/ui';
import { doorEntries, doorsHere, partyEdge } from './actions';
import { useMapFeedback } from './feedback';
import { useActionContext } from './hooks';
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
  return `The party stops at the trapped door to the ${directionLabel(direction).toLowerCase()}. To go through, choose Open door.`;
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

/**
 * The way through a door that a step couldn't open because it is stuck or locked, from the actions its menu offers
 * now (`doorEntries`): Force door for a stuck door, and Pick lock or Force door for a locked one, each only when the
 * menu offers it to someone. `null` for another refusal, or when the menu offers neither.
 *
 * @param rejections - bxapi's refusal of `open_door`.
 * @param entries - The door's menu, from `doorEntries`.
 */
export function doorWayThrough(
  rejections: readonly Pick<Rejection, 'code'>[],
  entries: readonly MenuEntry[],
): string | null {
  const codes = new Set(rejections.map((rejection) => rejection.code));
  const offered = (action: string) =>
    entries.some(
      (entry) =>
        (entry.type === undefined || entry.type === 'item' || entry.type === 'submenu') &&
        entry.disabled !== true &&
        (entry.label === action || entry.label.startsWith(`${action}: `)),
    );
  const actions = codes.has('exploration.door.locked')
    ? ['Pick lock', 'Force door'].filter(offered)
    : codes.has('exploration.door.stuck')
      ? ['Force door'].filter(offered)
      : [];
  return actions.length === 0 ? null : `To go through, choose ${joinList(actions, 'or')}.`;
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
 * Moves the party one square, opening a closed door on the way first.
 *
 * @returns `move`, which resolves once the step, or the door that stopped it, has its answer.
 */
export function useMoveParty(): (direction: Direction, options?: MoveOptions) => Promise<void> {
  const { send } = useExploreSend();
  const store = useTableStoreApi();
  const permissions = usePermissionContext();
  const say = useMapFeedback((s) => s.say);
  const bumpInto = useMapFeedback((s) => s.bumpInto);
  const actions = useActionContext();
  return useCallback(
    async (direction: Direction, options: MoveOptions = {}) => {
      // A repeat of the key that opens a door would send a second `open_door`, or step before the door opens.
      if (opening.has(store)) return;
      const view = store.getState().game?.view ?? null;
      if (view !== null && stopsAtTrappedDoor(view, direction)) {
        say(trappedDoorText(direction));
        bumpInto(direction);
        return;
      }
      const mayOpen = canSendCommand(permissions, 'open_door').allowed;
      if (view !== null && opensDoorFirst(view, direction, mayOpen)) {
        opening.add(store);
        try {
          const opened = await send(
            { command_type: 'open_door', direction },
            {
              feedback: 'map',
              repeatable: options.repeatable,
              afterRefusal: (rejections) => {
                const now = store.getState().game?.view ?? null;
                const door = now === null ? undefined : doorsHere(now).find((d) => d.direction === direction);
                if (actions === null || now === null || door === undefined) return null;
                return doorWayThrough(rejections, doorEntries({ ...actions, view: now }, direction, door));
              },
            },
          );
          if (opened.status !== 'accepted' || !stepsThrough(store.getState(), direction, view.location))
            return;
          // The step after the door is deliberate, so the app's pacing delays it instead of dropping it.
          await send({ command_type: 'move_party', direction }, { feedback: 'map' });
        } finally {
          opening.delete(store);
        }
        return;
      }
      await send(
        { command_type: 'move_party', direction },
        { feedback: 'map', repeatable: options.repeatable },
      );
    },
    [send, store, permissions, say, bumpInto, actions],
  );
}
