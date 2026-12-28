/**
 * Hooks the exploration components share: the action context, the session lore, the lore tracker, and the
 * names of the adventure's dungeons and levels.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  canSendCommand,
  friendToAsk,
  getApi,
  useAdventureDocument,
  useAskFriend,
  useBoardBehind,
  useCombatStage,
  useMembers,
  useNoReferee,
  usePermissionContext,
  orderedMemberIds,
  useHere,
  usePlayerView,
  useTableId,
  useTableStore,
  useTableStoreApi,
  useRefereeLens,
  useTextContext,
} from '@/app';
import type { ActionContext } from './actions';
import { knownDoors } from './doorMarks';
import { adventureDungeons } from './levels';
import { playerLevelNames, refereeLevelNames, type LevelNames } from './levelNames';
import {
  forgetHeardAtOpenDoors,
  learnFromFeed,
  observeLocation,
  useLorePart,
  useLoreStore,
  type Lore,
} from './lore';
import { useExploreSend } from './useExploreSend';

/**
 * The context the action builders read: the view, what the party perceives where it stands, the permission
 * check, and a `run` that sends
 * through {@link useExploreSend}. `null` before the game loads.
 */
export function useActionContext(): ActionContext | null {
  const view = usePlayerView();
  const here = useHere();
  const permissions = usePermissionContext();
  const { send } = useExploreSend();
  const text = useTextContext();
  const ask = useAskFriend();
  const members = useMembers();
  const can = useCallback(
    (commandType: string, memberId?: string) => canSendCommand(permissions, commandType, memberId).allowed,
    [permissions],
  );
  const permission = useCallback(
    (commandType: string, act?: string) => canSendCommand(permissions, commandType, undefined, act),
    [permissions],
  );
  return useMemo(
    () =>
      view === null
        ? null
        : {
            view,
            here,
            can,
            permission,
            text,
            own: orderedMemberIds(permissions),
            friendOf: (commandType, memberId) => {
              const friend = friendToAsk(permissions, commandType, memberId);
              return members.find((member) => member.user_id === friend) ?? null;
            },
            ask: (order) => void ask(order),
            run: (command, options) => {
              void send(command, options);
            },
          },
    [view, here, can, permission, permissions, send, ask, members, text],
  );
}

/**
 * What is known about doors, by `{dungeon}:{level}:{edge key}`: what the table learned this session, and in a game with
 * no referee the marks that everyone gets on the doors that wouldn't open. While a round plays, it's what was known before
 * the round, so a door that the party wedges in a flight doesn't tell how the flight went.
 */
export function useSessionDoors(): Readonly<Lore['doors']> {
  const tableId = useTableId();
  const sessionId = useTableStore((s) => s.game?.session_id ?? null);
  const marks = useTableStore((s) => s.game?.door_marks);
  const lore = useLorePart(tableId, sessionId, 'doors');
  const doors = useMemo(() => knownDoors(lore, marks), [lore, marks]);
  const behind = useBoardBehind();
  const [kept, setKept] = useState({ sessionId, doors });
  if ((!behind || kept.sessionId !== sessionId) && kept.doors !== doors) setKept({ sessionId, doors });
  return behind && kept.sessionId === sessionId ? kept.doors : doors;
}

/** The source of each member's burning light this session, such as `torch`. */
export function useSessionLights(): Lore['lights'] {
  const tableId = useTableId();
  const sessionId = useTableStore((s) => s.game?.session_id ?? null);
  return useLorePart(tableId, sessionId, 'lights');
}

/**
 * Keeps the session lore current: it records the party's location at each revision and reads each new feed
 * entry once. Mount it once, in the map stage.
 */
export function useLoreTracker(): void {
  const store = useTableStoreApi();
  const update = useLoreStore((s) => s.update);
  useEffect(() => {
    const apply = () => {
      const state = store.getState();
      const game = state.game;
      if (game === null) return;
      update(state.tableId, game.session_id, (lore) =>
        forgetHeardAtOpenDoors(
          learnFromFeed(
            observeLocation(lore, game.revision, game.view.location),
            state.feed,
            game.session_id,
            game.revision,
          ),
          game.view,
        ),
      );
    };
    apply();
    return store.subscribe((state, previous) => {
      if (state.game !== previous.game || state.feed !== previous.feed) apply();
    });
  }, [store, update]);
}

const listings = new Map<string, Promise<Record<string, string>>>();

/**
 * The names of the dungeons of the table's adventure, by dungeon ID. A referee with the lens on reads them from
 * the adventure document. Everyone else reads them from the table's adventure list, which holds only the
 * adventure being played, with its name and its dungeons' IDs and names, and from the dungeons the player view
 * lists as entered.
 */
export function useDungeonNames(): Record<string, string> {
  const tableId = useTableId();
  const adventureId = useTableStore((s) => s.game?.adventure_id ?? null);
  const adventureName = useTableStore((s) => s.game?.adventure_name ?? null);
  const document = useAdventureDocument().data;
  const entered = useTableStore((s) => s.game?.view.dungeons);
  const [listed, setListed] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    const key = `${tableId}:${adventureId ?? adventureName ?? ''}`;
    let request = listings.get(key);
    if (request === undefined) {
      request = getApi()
        .listAdventures(tableId)
        .then((list) => {
          const listing =
            list.items.find((item) => item.id === adventureId) ??
            list.items.find((item) => item.info.name === adventureName);
          const names: Record<string, string> = {};
          for (const dungeon of listing?.info.dungeons ?? []) names[dungeon.id] = dungeon.name;
          return names;
        });
      listings.set(key, request);
      // An empty list can be one that the server couldn't fill, so the next reader asks again.
      const forget = () => listings.delete(key);
      request.then((names) => Object.keys(names).length === 0 && forget(), forget);
    }
    request.then(
      (names) => {
        if (!cancelled) setListed(names);
      },
      () => {
        // Without names, the switcher says "Level 2", which is still clear.
      },
    );
    return () => {
      cancelled = true;
    };
  }, [tableId, adventureId, adventureName]);

  return useMemo(() => {
    const names = { ...listed };
    for (const dungeon of entered ?? []) names[dungeon.id] = dungeon.name;
    for (const dungeon of adventureDungeons(document)?.dungeons ?? []) names[dungeon.id] = dungeon.name;
    return names;
  }, [listed, entered, document]);
}

/**
 * The names the map's level labels read. A referee with the lens on reads every level of the adventure document. A
 * player, and a referee with the lens off, read the player view, so a level the party hasn't reached has no name.
 */
export function useLevelNames(): LevelNames {
  const lens = useRefereeLens();
  const document = useAdventureDocument().data;
  const view = usePlayerView();
  const listed = useDungeonNames();
  return useMemo(() => {
    if (lens && document !== null) return refereeLevelNames(document);
    return playerLevelNames(view ?? { explored: [], dungeons: [] }, listed);
  }, [lens, document, view, listed]);
}

/** Whether the party can go back to town from where it stands, as the player view states it. */
export function useCanTravelToTown(): boolean {
  return useTableStore((s) => s.game?.view.can_travel_to_town ?? false);
}

/**
 * Whether the summary of a fight is open and holds **Pick up**, in a game with no referee, so the room and the action bar
 * leave it out until the summary closes.
 */
export function useSummaryPicksUp(): boolean {
  const noReferee = useNoReferee();
  const summary = useCombatStage((s) => s.aftermath !== null);
  return noReferee && summary;
}
