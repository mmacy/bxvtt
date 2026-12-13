/**
 * The one way the party steps a square, for every control that moves it: the arrow keys, a click on the map, the
 * map's context menu, the command palette, and the scene panel's passages.
 *
 * A step toward a closed door opens the door first, with `open_door`, and steps through only once bxapi has opened
 * it. bxapi decides whether the door opens: a stuck, locked, held, or gated door refuses, and its refusal shows
 * beside the party where a blocked step's does, while the party stays where it is. The client never guesses at a
 * door's state beyond what the player view states. A step toward a door the party knows is trapped sends nothing
 * and says how to go through.
 */
import type { PlayerView } from '@bxvtt/shared/protocol';
import { directionLabel } from '@bxvtt/shared/text';
import { useCallback } from 'react';
import { canSendCommand, usePermissionContext, useTableStoreApi, type TableStore } from '@/app';
import type { Direction } from '@/map';
import { doorsHere, partyEdge } from './actions';
import { useMapFeedback } from './feedback';
import { useExploreSend } from './useExploreSend';

/** The closed door the party knows on one side of its cell, or `undefined`. */
function closedDoor(view: PlayerView, direction: Direction) {
  const door = doorsHere(view).find((candidate) => candidate.direction === direction);
  return door === undefined || door.open ? undefined : door;
}

/**
 * Whether a step in `direction` stops at a door the party knows is trapped: a closed door whose trap the party
 * found or saw spring. Nobody walks into a known trap with an arrow key, so the client sends nothing and the party
 * opens the door from its menu. A door wedged shut goes to bxapi as a step, which refuses it.
 */
export function stopsAtTrappedDoor(view: PlayerView, direction: Direction): boolean {
  const door = closedDoor(view, direction);
  return door !== undefined && !door.wedged && (door.trap === 'found' || door.trap === 'sprung');
}

/** What the party reads beside it when a step stops at a door it knows is trapped. */
export function trappedDoorText(direction: Direction): string {
  return `The party stops at the trapped door to the ${directionLabel(direction).toLowerCase()}. To go through, choose Open door.`;
}

/**
 * Whether a step in `direction` opens a door first: the party knows a closed door on that side, nobody has wedged
 * it, the party doesn't know of a trap on it, and the viewer may open doors.
 *
 * @param view - The player view, which states what the party knows of the door.
 * @param mayOpen - Whether the viewer may send `open_door` now.
 */
export function opensDoorFirst(view: PlayerView, direction: Direction, mayOpen: boolean): boolean {
  if (!mayOpen) return false;
  const door = closedDoor(view, direction);
  if (door === undefined || door.wedged) return false;
  return door.trap !== 'found' && door.trap !== 'sprung';
}

/**
 * Whether the party can step through the door that `open_door` just answered: the door stands open and the party
 * is still exploring. A trap on the door, or monsters beyond it, can end the exploring.
 */
export function stepsThrough(state: ReturnType<TableStore['getState']>, direction: Direction): boolean {
  const game = state.game;
  if (game === null || game.mode !== 'exploring') return false;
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
            { feedback: 'map', repeatable: options.repeatable },
          );
          if (opened.status !== 'accepted' || !stepsThrough(store.getState(), direction)) return;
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
    [send, store, permissions, say, bumpInto],
  );
}
