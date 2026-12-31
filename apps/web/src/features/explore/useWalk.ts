/**
 * Walks the party to a place it knows. A walk is a run of ordinary steps through the app's
 * send lane, so bxapi judges each one and counts its time. The party stops at its destination, at an unfamiliar
 * closed door, in a new or changed room, or when someone else acts. It also stops when bxapi refuses a step or
 * reports an event that interrupts the walk.
 */
import type { PlayerView, WalkStep } from '@bxvtt/shared/protocol';
import { useCallback } from 'react';
import {
  COMMANDS_PER_SECOND,
  GAME_CHANGED,
  actedFirstText,
  canSendCommand,
  newWalkId,
  placeNews,
  placeText,
  useActionLine,
  useMapBus,
  usePermissionContext,
  usePlaceNews,
  useTableStoreApi,
  walkStoppedText,
  type OwnWalk,
  type SendResult,
  type TableStore,
} from '@/app';
import { edgeKey, levelKey } from '@/map';
import { useMapFeedback } from './feedback';
import { useLoreStore } from './lore';
import { knownDoors } from './doorMarks';
import { isPlainStep } from './plainStep';
import { findRoute, partyLevel, walkLine, wayOut, type Place, type RouteOptions } from './route';
import { useExploreSend, type ExploreSendOptions } from './useExploreSend';
import { trappedDoorText } from './useMoveParty';

type Send = (
  command: { command_type: string; direction: string },
  options: ExploreSendOptions,
) => Promise<SendResult>;

/** What the browser and the server remember of the party's level, for finding a way at any moment. */
export function routeOptions(store: TableStore): RouteOptions {
  const { tableId, game } = store.getState();
  if (game === null) return {};
  const lore = useLoreStore.getState().byTable[tableId];
  const current = lore !== undefined && lore.sessionId === game.session_id ? lore : undefined;
  const here = partyLevel(game.view);
  if (here === null) return {};
  const level = levelKey(here.level.dungeon_id, here.level.level_number);
  const doors = knownDoors(current?.doors ?? {}, game.door_marks, game.view.explored);
  return {
    history: current?.history.map((entry) => entry.location),
    doors: (edge) => doors[`${level}:${edge}`],
  };
}

/** The way out of the dungeon when the party knows a route to it, or `null`. */
export function walkableWayOut(store: TableStore, view: PlayerView): Place | null {
  const out = wayOut(view);
  return out !== null && findRoute(view, out.goals, routeOptions(store)) !== null ? out : null;
}

/** The walk of each table that is under way or just ending. A new walk waits for the step on its way. */
const running = new WeakMap<TableStore, Promise<void>>();

/**
 * The shortest time from one step of a walk to the next, in milliseconds. It spreads the steps over the second that the
 * send lane counts, so the party moves evenly and a person has time to stop it.
 */
const STEP_MS = 1000 / COMMANDS_PER_SECOND;

/** What the walker reads when a step came too late, if anything. */
function lateText(store: TableStore, result: SendResult): string | null {
  const { table, feed, baseTextContext } = store.getState();
  if (result.status !== 'conflict') return null;
  const over = result.walkOver;
  if (over === undefined) return GAME_CHANGED;
  if (over.actedFirst !== null)
    return actedFirstText(table, feed, over.actedFirst, baseTextContext) ?? GAME_CHANGED;
  return walkStoppedText(table, over.stoppedBy);
}

/** Waits until no command of this browser is on its way or waiting. */
function settled(store: TableStore): Promise<void> {
  const idle = () => {
    const { pendingCommand, queuedCommands } = store.getState();
    return pendingCommand === null && queuedCommands.length === 0;
  };
  if (idle()) return Promise.resolve();
  return new Promise((resolve) => {
    const off = store.subscribe(() => {
      if (!idle()) return;
      off();
      resolve();
    });
  });
}

/** Sends the steps of a walk until it ends. */
async function run(store: TableStore, walk: OwnWalk, send: Send, mayOpen: () => boolean): Promise<void> {
  const step: WalkStep = {
    id: walk.id,
    dungeon_id: walk.dungeon_id,
    level_number: walk.level_number,
    to: walk.to,
  };
  const isOn = () => store.getState().walk?.id === walk.id;
  const refereed = store.getState().table?.kind !== 'no_referee';
  let revision: number | null = null;
  let most = Infinity;
  let last = 0;
  while (isOn()) {
    const wait = last + STEP_MS - Date.now();
    if (wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      if (!isOn()) return;
    }
    // The way starts where the action on its way leaves the party.
    await settled(store);
    if (!isOn()) return;
    const game = store.getState().game;
    const here = game === null ? null : partyLevel(game.view);
    if (
      game === null ||
      here === null ||
      game.mode !== 'exploring' ||
      here.level.dungeon_id !== walk.dungeon_id ||
      here.level.level_number !== walk.level_number
    )
      return;
    // At a table with a referee the server refuses no step because of what someone else did, so the browser stops here.
    if (refereed && revision !== null && game.revision !== revision) {
      useActionLine.getState().setNotice(GAME_CHANGED);
      return;
    }
    const route = findRoute(game.view, walk.goals, routeOptions(store));
    if (route === null) {
      useMapFeedback.getState().say('The party knows no way there.');
      return;
    }
    const next = route[0];
    // Each step has to bring the party nearer, so a walk can't go on forever.
    if (next === undefined || route.length > most) return;
    const { direction } = next;
    const opens = next.door !== null;
    if (next.door !== null) {
      if (!next.door.beenThrough || !mayOpen()) {
        useMapFeedback.getState().say('A closed door bars the way.');
        return;
      }
      if (next.door.edge.trap_state === 'sprung') {
        useMapFeedback.getState().say(trappedDoorText(direction));
        return;
      }
    }
    const before = game.view;
    last = Date.now();
    const result = await send(
      { command_type: opens ? 'open_door' : 'move_party', direction },
      { feedback: 'map', walk: step },
    );
    if (result.status !== 'accepted') {
      // A late step of a walk that isn't on screen shows nothing.
      const text = isOn() ? lateText(store, result) : null;
      if (text !== null) useActionLine.getState().setNotice(text);
      return;
    }
    // The answer's own view, because a friend's act may have changed the store since.
    const { view } = result.result.game;
    revision = result.result.game.revision;
    const known = new Set(here.level.areas.map((area) => area.id));
    // The party can gain fatigue on the way. The story and the party panel still show it.
    const events = result.result.events.filter((event) => event.code !== 'exploration.fatigue.gained');
    if (!isPlainStep(events, (id) => known.has(id))) return;
    const now = partyLevel(view);
    const stands = opens ? here.at : next.to;
    if (now === null || now.at[0] !== stands[0] || now.at[1] !== stands[1]) return;
    if (opens) {
      if (now.level.edges[edgeKey(here.at[0], here.at[1], direction)]?.door_open !== true) return;
    } else {
      most = route.length - 1;
    }
    if (readsDifferently(store, game.session_id, before, view)) return;
  }
}

/** Whether the text of the place the party is in, or of a thing in it, differs from what this browser showed there last. */
function readsDifferently(
  store: TableStore,
  sessionId: string,
  before: PlayerView,
  view: PlayerView,
): boolean {
  const place = placeText(view);
  if (place === null) return false;
  const last = placeText(before);
  if (last?.place === place.place) return placeNews(last, place) !== null;
  // The party came to another place. The screen compares it too, before or after this, and finds the same.
  usePlaceNews.getState().observe(store.getState().tableId, sessionId, place);
  return usePlaceNews.getState().news?.place === place.place;
}

/**
 * Walks to a place.
 *
 * @returns `walkTo`, which starts a walk in place of the one under way, and `stop`.
 */
export function useWalk(): { walkTo: (place: Place) => void; stop: () => void } {
  const store = useTableStoreApi();
  const { send } = useExploreSend();
  const permissions = usePermissionContext();
  const walkTo = useCallback(
    (place: Place) => {
      const view = store.getState().game?.view;
      const here = view === undefined ? null : partyLevel(view);
      if (here === null) return;
      const feedback = useMapFeedback.getState();
      if (feedback.message !== null) feedback.clear(feedback.message.id);
      useActionLine.getState().setNotice(null);
      useMapBus.getState().setViewedLevel(null);
      store.getState().endWalk();
      const walk: OwnWalk = {
        id: newWalkId(),
        dungeon_id: here.level.dungeon_id,
        level_number: here.level.level_number,
        to: place.to,
        goals: place.goals,
        line: walkLine(place),
      };
      store.getState().beginWalk(walk);
      const before = running.get(store) ?? Promise.resolve();
      const mine = before
        .then(() => run(store, walk, send, () => canSendCommand(permissions, 'open_door').allowed))
        .finally(() => {
          if (store.getState().walk?.id === walk.id) store.getState().endWalk();
        });
      running.set(store, mine);
    },
    [store, send, permissions],
  );
  const stop = useCallback(() => store.getState().endWalk(), [store]);
  return { walkTo, stop };
}
