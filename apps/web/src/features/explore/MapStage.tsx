import type { LevelRef } from '@bxvtt/shared/protocol';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import {
  canSendCommand,
  isDaylit,
  isUnlit,
  scopedStorage,
  useAdventureDocument,
  useCombatStage,
  useActionLine,
  useAlone,
  playedFeed,
  useNoReferee,
  useIsReferee,
  useMapBus,
  useMembers,
  usePermissionContext,
  usePings,
  useForgetWithGame,
  usePlayerTextContext,
  usePreferences,
  useReduceMotion,
  useRefereeLens,
  useSendPing,
  useSendRefereeCommand,
  useShortcut,
  usePartyDaylit,
  usePartyLight,
  useShownGame,
  useShownMode,
  useStoryFeed,
  useTableStore,
  useTableStoreApi,
  useTableUser,
  useTextContext,
  viewLevelLight,
  type FocusRequest,
  type GameCommand,
  effectsOnLiving,
} from '@/app';
import {
  DungeonMap,
  NO_INSET,
  describeTarget,
  insetForPanel,
  levelKey,
  measurementText,
  rectsIntersect,
  resolveTheme,
  type Direction,
  type DungeonMapHandle,
  type LevelMap,
  type MapPing,
  type MapTarget,
  type MapTool,
  type Camera,
  type Point,
  type Rect,
  type TargetDescription,
  type ViewInset,
} from '@/map';
import {
  Button,
  Icon,
  StageLiveRegion,
  cx,
  pressOn,
  usePageFits,
  type MenuEntry,
  type PointerPress,
} from '@/ui';
import { lightEntries } from './actions';
import { useShownClock } from '../table/clock';
import { Darkness } from './Darkness';
import { mapMenuEntries } from './contextMenu';
import { useMapFeedback, type SceneRect } from './feedback';
import { useActionContext, useLevelNames, useLoreTracker, useSessionDoors } from './hooks';
import { offLevelText, qualifiedLevelLabel } from './levelNames';
import {
  buildPlayerLevel,
  buildRefereeLevel,
  lastPlacement,
  levelOptions,
  partyOffLevelReason,
  refereeSource,
  wanderingChipText,
  withPlacement,
  type LevelOption,
} from './levels';
import {
  CameraControls,
  LayerBadge,
  LevelChip,
  LevelSwitcher,
  LightIndicator,
  MinimapCard,
  MapOptions,
  levelLightMark,
} from './MapChrome';
import { partyLight, shortTimeLeft } from './party';
import { NewPinDialog, PinDetailDialog } from './PinDialogs';
import { PinsPanel, type PinsPanelProps } from './PinsPanel';
import { PointMenu } from './PointMenu';
import { Projected } from './Projected';
import { STROKE_WIDTH, useMapAnnotations } from './useMapAnnotations';
import { useExploreSend } from './useExploreSend';
import { useMoveParty } from './useMoveParty';
import { routeOptions, useWalk } from './useWalk';
import { aimAt, aimHint, type Aim } from './aim';
import { findRoute } from './route';
import { createPartyKeys, partyKey, type PartyKey, type PartyKeys } from './partyKeys';
import { useMapAnnouncements } from './useMapAnnouncements';
import { ChartDialog } from '@/features/travel/ChartDialog';
import styles from './explore.module.css';

/** What the arrow keys do while the party can move or turn. */
const MOVE_KEYS_HELP =
  'The up arrow key moves the party forward. The left and right arrow keys turn it, and the down arrow key turns it around.';

/** The shortest time between two pings from this browser. The server allows 5 pings in 2 seconds. */
const PING_INTERVAL_MS = 450;

const FALLBACK_COLOR = '#e76742';

/** This browser's choices for the map's chrome. */
const chromePrefs = scopedStorage('explore');
const MINIMAP_KEY = 'minimap.open';

/**
 * The dungeon map with its tools. The shell renders it as the stage whenever the party is in a dungeon, in every
 * mode, and draws the encounter and battle overlays above it.
 *
 * - The map shows the viewed level: the party's, or another one the switcher picks. A player sees the party's
 *   map from the player view, with the caches it emptied. A referee with the lens on sees the whole keyed level.
 * - The arrow keys work as in a first-person dungeon (`partyKeys.ts`): up steps forward, left and right turn a
 *   quarter turn, and down turns the party around. A click on a neighbouring square steps there. A click or
 *   right-click on a door, the party, or a square offers what bxapi allows there.
 * - The tool rail's tool, the pick requests of other features, and focus requests come over the map bus.
 *
 * @param props.covered - Whether a battle's board or a summary lies over the map.
 */
export function MapStage({ covered: underBoard = false }: { covered?: boolean }) {
  // While a chase plays beside the map, the party stays where it was before it.
  const { view, referee: refereeState } = useShownGame();
  // The mode the shell shows, which holds a fight on screen while its last round plays back.
  const mode = useShownMode();
  const lens = useRefereeLens();
  const isReferee = useIsReferee();
  const adventure = useAdventureDocument();
  const theme = usePreferences((s) => s.mapTheme);
  const setPreference = usePreferences((s) => s.set);
  const reduceMotion = useReduceMotion();
  const me = useTableUser();
  const members = useMembers();
  const permissions = usePermissionContext();
  const doors = useSessionDoors();
  const levelNames = useLevelNames();
  const actions = useActionContext();
  const text = useTextContext();
  const playerText = usePlayerTextContext();
  const store = useTableStoreApi();
  const { send } = useExploreSend();
  const { send: sendReferee } = useSendRefereeCommand();
  const sendPing = useSendPing();
  const pings = usePings();
  useLoreTracker();

  const busTool = useMapBus((s) => s.tool);
  const setBusTool = useMapBus((s) => s.setTool);
  const pick = useMapBus((s) => s.pick);
  const fulfilPick = useMapBus((s) => s.fulfilPick);
  const cancelPick = useMapBus((s) => s.cancelPick);
  const clearFocus = useMapBus((s) => s.clearFocus);
  const viewedLevel = useMapBus((s) => s.viewedLevel);
  const setViewedLevel = useMapBus((s) => s.setViewedLevel);

  const mapRef = useRef<DungeonMapHandle>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);
  const [menu, setMenu] = useState<{ at: Point; items: MenuEntry[]; press: PointerPress | null } | null>(
    null,
  );
  const [newPin, setNewPin] = useState<Point | null>(null);
  const [pinShown, setPinShown] = useState<string | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [measureText, setMeasureText] = useState<string | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const minimapRef = useRef<HTMLDivElement>(null);
  const clusterRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const [pinsOpen, setPinsOpen] = useState(false);
  const [chartOpen, setChartOpen] = useState(false);
  const chartName = useTableStore((s) => s.game?.view.travel?.chart.name);
  // On a phone the scene panel covers the top of the map, so the map's bar sits at the bottom.
  const compact = !usePageFits();
  const noReferee = useNoReferee();
  const alone = useAlone();
  const setHint = useActionLine((s) => s.setHint);
  const [minimapPref, setMinimapPref] = useState<boolean | null>(() => {
    const stored = chromePrefs.read(MINIMAP_KEY);
    return typeof stored === 'boolean' ? stored : null;
  });
  // The small map is closed until the reader opens it. On a phone it opens for as long as the map shows, and nothing is
  // stored.
  const [minimapSession, setMinimapSession] = useState(false);
  if (!compact && minimapSession) setMinimapSession(false);
  const minimapOpen = compact ? minimapSession : (minimapPref ?? false);
  const setMinimapOpen = (open: boolean) => {
    if (compact) {
      setMinimapSession(open);
      return;
    }
    setMinimapPref(open);
    chromePrefs.write(MINIMAP_KEY, open);
  };
  const lastPing = useRef(0);
  const pendingFocus = useRef<Point | 'party' | null>(null);

  // Levels and the map of the viewed one.
  const source = useMemo(
    () => (lens ? refereeSource(refereeState, adventure.data) : null),
    [lens, refereeState, adventure.data],
  );
  const levels = useMemo(() => (view ? levelOptions(view, source) : []), [view, source]);
  const partyLevel = levels.find((level) => level.partyHere) ?? null;
  const requestedKey = viewedLevel ? levelKey(viewedLevel.dungeon_id, viewedLevel.level_number) : null;
  const viewedKey =
    (requestedKey !== null && levels.some((level) => level.key === requestedKey) ? requestedKey : null) ??
    partyLevel?.key ??
    levels[0]?.key ??
    null;
  const { entries: feed } = useStoryFeed();
  const placementAt = lastPlacement(playedFeed(feed));
  const placedX = placementAt?.x ?? null;
  const placedY = placementAt?.y ?? null;
  const map = useMemo(() => {
    if (view === null || viewedKey === null) return null;
    const built = source
      ? buildRefereeLevel(source, viewedKey, text)
      : buildPlayerLevel(view, viewedKey, doors, playerText);
    return withPlacement(built, placedX === null || placedY === null ? null : { x: placedX, y: placedY });
  }, [view, source, viewedKey, doors, text, playerText, placedX, placedY]);
  const mapDungeon = map?.dungeonId ?? null;
  const mapLevel = map?.levelNumber ?? null;
  const levelRef = useMemo<LevelRef | null>(
    () =>
      mapDungeon !== null && mapLevel !== null ? { dungeon_id: mapDungeon, level_number: mapLevel } : null,
    [mapDungeon, mapLevel],
  );
  const partyShown = map?.party != null;
  // Daylight on the level shown: no darkness outside the party's light and no light ring (the engine states the
  // level's light and the hour, not whether the party is lit). A referee's keyed map draws as it always does.
  // During a battle's playback, day or night is the moment the board shows, so the map never runs ahead of it.
  const shownDaytime = useShownClock()?.daytime;
  const daylit =
    view !== null &&
    map !== null &&
    map.layer === 'player' &&
    isDaylit(
      viewLevelLight(view, map.dungeonId, map.levelNumber),
      shownDaytime ?? view.daytime,
      effectsOnLiving(view.effects, view.party),
    );
  // The light chip follows the moment a battle's playback shows, as the darkness and the top bar do.
  const partyDaylit = usePartyDaylit(shownDaytime);
  const offLevel = partyLevel !== null && viewedKey !== null && viewedKey !== partyLevel.key;
  const annotations = useMapAnnotations(levelRef);
  const pinLabels = useMemo(
    () => new Map(annotations.pins.map((pin) => [pin.id, pin.label])),
    [annotations.pins],
  );
  const announcement = useMapAnnouncements({
    items: annotations.items,
    levelKey: map?.key ?? null,
    level: map === null ? null : { dungeonId: map.dungeonId, levelNumber: map.levelNumber },
    names: levelNames,
    pinLabels,
    daytime: shownDaytime ?? view?.daytime ?? null,
  });

  const can = useCallback(
    (commandType: string, memberId?: string) => canSendCommand(permissions, commandType, memberId).allowed,
    [permissions],
  );
  const exploring = mode === 'exploring';
  const canMove = exploring && can('move_party');
  const canTurn = exploring && can('turn_party');
  const combat = mode === 'encounter' || mode === 'battle' || mode === 'tactical';
  // The after-fight summary takes the bottom of the stage, so the minimap and the light chip step aside.
  const aftermath = useCombatStage((s) => s.aftermath !== null);
  // Beside the page column an encounter is in the column, so the stage keeps its corner for the map's controls.
  const pageFits = usePageFits();
  const bottomFree = !aftermath && (!combat || (mode === 'encounter' && pageFits));
  useOverlayCamera(mapRef, rootRef, !bottomFree, map?.party ?? null, setFollow);

  // Movement. A click steps as a held key does, dropped while another action is on its way.
  const moveParty = useMoveParty();
  const step = useCallback(
    (direction: Direction, repeatable: boolean) => {
      if (offLevel) setViewedLevel(null);
      return moveParty(direction, { repeatable });
    },
    [moveParty, offLevel, setViewedLevel],
  );
  const move = useCallback((direction: Direction) => void step(direction, true), [step]);
  const { walkTo, stop: stopWalk } = useWalk();
  const walk = useTableStore((s) => s.walk);
  useEffect(() => stopWalk, [stopWalk]);
  // The live region reads the new facing after a turn from the keyboard, and gives way to the next map message.
  const [facingNote, setFacingNote] = useState<string | null>(null);
  const turn = useCallback(
    async (facing: Direction, repeatable: boolean) => {
      if (offLevel) setViewedLevel(null);
      const result = await send({ command_type: 'turn_party', facing }, { feedback: 'map', repeatable });
      if (result.status === 'accepted') setFacingNote(`Facing ${facing}.`);
      return result;
    },
    [send, offLevel, setViewedLevel],
  );

  // A pick from another feature starts with the map focused, so a keyboard user lands on its cursor.
  const pickId = pick?.id ?? null;
  useEffect(() => {
    if (pickId !== null) mapRef.current?.focus();
  }, [pickId]);

  // The tool: a pick from another feature wins over the rail.
  const tool: MapTool = pick
    ? pick.kind === 'cell'
      ? 'pick-cell'
      : 'pick-edge'
    : alone
      ? 'select'
      : busTool;

  // Pings.
  const colorOf = useMemo(() => {
    const byId = new Map(members.map((member) => [member.user_id, member]));
    return (userId: string) => byId.get(userId);
  }, [members]);
  const mapPings = useMemo<MapPing[]>(
    () =>
      map === null
        ? []
        : pings
            .filter((ping) => ping.dungeon_id === map.dungeonId && ping.level_number === map.levelNumber)
            .map((ping) => {
              const member = colorOf(ping.user_id);
              return {
                id: ping.id,
                x: ping.x,
                y: ping.y,
                color: member?.color ?? FALLBACK_COLOR,
                label: member?.name,
              };
            }),
    [pings, map, colorOf],
  );
  const say = useMapFeedback((s) => s.say);
  const holdMap = useMapFeedback((s) => s.holdMap);
  const ping = useCallback(
    (point: Point) => {
      if (map === null) return;
      const now = Date.now();
      if (now - lastPing.current < PING_INTERVAL_MS) {
        say("You're pinging too quickly.", 'info');
        return;
      }
      lastPing.current = now;
      sendPing({
        dungeon_id: map.dungeonId,
        level_number: map.levelNumber,
        x: Math.round(point.x * 100) / 100,
        y: Math.round(point.y * 100) / 100,
      });
    },
    [map, sendPing, say],
  );

  // The context menu.
  const refereeMenu = useMemo(
    () => ({
      enabled: lens && map?.layer === 'referee',
      can: (commandType: string) => can(commandType),
      send: (command: GameCommand) => void sendReferee(command),
    }),
    [lens, map?.layer, can, sendReferee],
  );
  const openMenu = useCallback(
    (target: MapTarget | null, at: Point, world: Point, press: PointerPress | null = null) => {
      if (map === null || actions === null) return;
      holdMap(true);
      const items = mapMenuEntries({
        target,
        world,
        map,
        actions,
        doors: doors,
        referee: refereeMenu,
        tools: {
          // Alone there is nobody to ping, and nobody to measure for.
          ...(alone
            ? {}
            : {
                ping,
                measureFrom: (cell: { x: number; y: number }) => {
                  mapRef.current?.startMeasure(cell);
                  setMeasuring(true);
                  mapRef.current?.focus();
                },
              }),
          pin: (point) => setNewPin(point),
          move,
        },
      });
      setMenu({ at, items, press });
    },
    [map, actions, doors, refereeMenu, ping, move, alone, holdMap],
  );
  // Keys on the focused map: move, turn, and the context menu. They run before the map's own pan keys.
  const openPartyMenu = useCallback(() => {
    const handle = mapRef.current;
    const party = map?.party;
    const root = rootRef.current;
    if (!handle || !party || !root) return;
    const camera = handle.getCamera();
    const rect = root.getBoundingClientRect();
    const world = { x: party.x + 0.5, y: party.y + 0.5 };
    const at = {
      x: (world.x - camera.x) * camera.zoom + rect.width / 2,
      y: (world.y - camera.y) * camera.zoom + rect.height / 2,
    };
    openMenu({ kind: 'party', party }, at, world);
  }, [map?.party, openMenu]);
  const keyState = useRef({ canMove, canTurn, step, turn, openPartyMenu });
  useEffect(() => {
    keyState.current = { canMove, canTurn, step, turn, openPartyMenu };
  });
  // The focus ring is for the keyboard. A click on the map or on an act in the bar puts focus on the map too, and hides the ring until a key that isn't one
  // of the party's arrow keys on the map brings it back.
  useEffect(() => {
    // The stage can mount after this does.
    const onPointer = () => rootRef.current?.setAttribute('data-pointed', '');
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLCanvasElement && partyKey(event) !== null) return;
      rootRef.current?.removeAttribute('data-pointed');
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, []);
  // The arrow keys read the facing and the mode from the store when each press sends, so a press that waited behind
  // a turn uses the facing the turn left.
  const partyKeys = useRef<PartyKeys | null>(null);
  const pressKey = useCallback(
    (key: PartyKey, repeat: boolean) => {
      const exploringNow = () => store.getState().game?.mode === 'exploring';
      partyKeys.current ??= createPartyKeys({
        facing: () => {
          const location = store.getState().game?.view.location;
          return location?.kind === 'dungeon' ? (location.facing ?? null) : null;
        },
        canMove: () => exploringNow() && keyState.current.canMove,
        canTurn: () => exploringNow() && keyState.current.canTurn,
        move: (direction, { repeatable }) => keyState.current.step(direction, repeatable),
        turn: (facing, { repeatable }) => keyState.current.turn(facing, repeatable),
      });
      partyKeys.current.press(key, repeat);
    },
    [store],
  );
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onKey = (event: KeyboardEvent) => {
      // Only the main map's canvas: the minimap has its own arrow keys.
      const target = event.target;
      if (!(target instanceof HTMLCanvasElement) || target.getAttribute('aria-roledescription') !== 'map')
        return;
      if (!root.contains(target)) return;
      if (event.metaKey || event.ctrlKey) return;
      const state = keyState.current;
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault();
        event.stopPropagation();
        state.openPartyMenu();
        return;
      }
      const key = partyKey(event);
      if (key === null || event.shiftKey) return;
      // While the map's keyboard cursor or a measurement owns the arrow keys, the map handles them.
      if (mapRef.current?.hasKeyboardCursor()) return;
      // Alt with an arrow key does nothing on the map. It turned the party once, and the browser's Back on Alt+Left
      // would take a player who still presses it away from the table.
      if (event.altKey) {
        event.preventDefault();
        return;
      }
      if (!state.canMove && !state.canTurn) return;
      event.preventDefault();
      event.stopPropagation();
      pressKey(key, event.repeat);
    };
    root.addEventListener('keydown', onKey, true);
    return () => root.removeEventListener('keydown', onKey, true);
  }, [pressKey]);

  // Focus requests from other features. A request for another level switches the level first, and the camera
  // moves once its map is in place.
  const handleFocus = useCallback(
    (request: FocusRequest) => {
      const target = request.target;
      if (target.kind === 'party' || target.kind === 'member') {
        if (offLevel) {
          pendingFocus.current = 'party';
          setViewedLevel(null);
        } else {
          mapRef.current?.centerOnParty();
        }
      } else {
        const key = levelKey(target.dungeon_id, target.level_number);
        const point = { x: target.x + 0.5, y: target.y + 0.5 };
        if (key !== viewedKey && levels.some((level) => level.key === key)) {
          pendingFocus.current = point;
          setViewedLevel(
            partyLevel?.key === key
              ? null
              : { dungeon_id: target.dungeon_id, level_number: target.level_number },
          );
        } else {
          setFollow(false);
          mapRef.current?.panTo(point);
        }
      }
      clearFocus(request.id);
    },
    [clearFocus, offLevel, setViewedLevel, viewedKey, levels, partyLevel?.key],
  );
  const focusHandler = useRef(handleFocus);
  useEffect(() => {
    focusHandler.current = handleFocus;
  });
  useEffect(() => {
    const initial = useMapBus.getState().focus;
    if (initial) focusHandler.current(initial);
    return useMapBus.subscribe((state, previous) => {
      if (state.focus !== null && state.focus !== previous.focus) focusHandler.current(state.focus);
    });
  }, []);
  const partyOnMap = map?.party != null;
  const applyPendingFocus = useCallback(() => {
    const pending = pendingFocus.current;
    if (pending === null) {
      // A level without the party opens on the whole of what the viewer knows of it.
      if (!partyOnMap) mapRef.current?.fitToExplored(false);
      return;
    }
    pendingFocus.current = null;
    if (pending === 'party') mapRef.current?.centerOnParty();
    else {
      setFollow(false);
      mapRef.current?.panTo(pending);
    }
  }, [partyOnMap]);
  const mapKey = map?.key ?? null;
  const applyRef = useRef(applyPendingFocus);
  useEffect(() => {
    applyRef.current = applyPendingFocus;
  });
  useEffect(() => {
    if (mapKey !== null) applyRef.current();
  }, [mapKey]);

  const party = map?.party ?? null;
  const onParty = (x: number, y: number) => party !== null && x === party.x && y === party.y;

  /** A click on something at a cell: the party's cell opens its actions, and the party goes to any other. */
  const clickAt = (x: number, y: number, target: MapTarget, screen: Point, world: Point) => {
    if (onParty(x, y)) {
      stopWalk();
      openMenu(target, screen, world);
      return;
    }
    act(target);
  };
  // What a click does, and the way it takes.
  const [pointed, setPointed] = useState<MapTarget | null>(null);
  const [tapped, setTapped] = useState<string | null>(null);
  // A second tap goes with a first one in the same game.
  useForgetWithGame(() => setTapped(null));
  const aimed = (target: MapTarget | null): Aim | null =>
    canMove && tool === 'select' && view !== null && partyShown && target !== null
      ? aimAt(view, target, routeOptions(store))
      : null;
  const aim = aimed(pointed);
  // On a phone the first tap on a square shows the way, and a second one on it walks there.
  const asks = compact && aim?.kind === 'walk' && aim.key === tapped;
  const act = (target: MapTarget) => {
    const next = aimed(target);
    stopWalk();
    setPointed(target);
    if (next === null) return;
    if (next.kind !== 'walk') {
      setTapped(null);
      move(next.direction);
      return;
    }
    if (compact && tapped !== next.key) {
      holdMap(true);
      setTapped(next.key);
      return;
    }
    setTapped(null);
    walkTo(next.place);
  };
  const way = (
    walk !== null
      ? view === null || !partyShown
        ? []
        : (findRoute(view, walk.goals, routeOptions(store)) ?? [])
      : aim?.kind === 'walk' && (!compact || asks)
        ? aim.route
        : []
  ).map((step) => step.to);
  const hint = compact && !asks ? null : aimHint(aim, asks);
  useEffect(() => setHint(hint), [hint, setHint]);
  useEffect(() => () => setHint(null), [setHint]);
  // Light and darkness on the party's level.
  const light = useMemo(() => (view ? partyLight(view) : { lights: [], darkness: false }), [view]);
  // The dark closes in around the party on the player's map unless daylight lights the level.
  const dark = !daylit && (light.lights.length === 0 || light.darkness);

  // Feedback beside the party.
  const message = useMapFeedback((s) => s.message);
  const sceneRect = useMapFeedback((s) => s.sceneRect);
  const sceneOpen = sceneRect !== null;
  const bump = useMapFeedback((s) => s.bump);
  // A new map message takes the live region back from the facing a turn left there.
  const [heardMessage, setHeardMessage] = useState(message);
  if (message !== heardMessage) {
    setHeardMessage(message);
    if (message !== null && facingNote !== null) setFacingNote(null);
  }

  const pinRecord = pinShown ? (annotations.pinRecords.get(pinShown) ?? null) : null;
  const pinLabel = annotations.pins.find((pin) => pin.id === pinShown)?.label ?? '';
  const themeData = resolveTheme(theme);
  // With the lens on, the menu marks each level that isn't on the party's map.
  const reached = new Set(
    view?.explored.map((level) => levelKey(level.dungeon_id, level.level_number)) ?? [],
  );
  const unvisited = source === null ? undefined : (option: LevelOption) => !reached.has(option.key);
  const viewedDungeon = levels.find((level) => level.key === viewedKey)?.dungeonId ?? null;
  const lightMark = (option: LevelOption) =>
    view === null
      ? null
      : levelLightMark(
          viewLevelLight(view, option.dungeonId, option.levelNumber),
          shownDaytime ?? view.daytime,
        );
  const lightMenu = actions ? lightEntries(actions) : [];
  // The words come from the app layer, so the map's chip and the party panel say the same thing.
  const partyLightNow = usePartyLight();
  const unlit = isUnlit(partyLightNow, partyDaylit);
  // On a daylit level the bar shows only a light that burns.
  const lightShown = partyShown && (unlit || partyLightNow.darkness || partyLightNow.lights.length > 0);
  const lightText = useMemo(() => {
    if (partyLightNow.darkness) return { text: partyLightNow.text, short: 'Darkness', lit: false };
    if (unlit) return { text: partyLightNow.text, short: 'No light', lit: false };
    const longest = Math.max(...partyLightNow.lights.map((entry) => entry.remainingRounds ?? Infinity));
    return { text: partyLightNow.text, short: shortTimeLeft(longest), lit: true };
  }, [partyLightNow, unlit]);
  const wandering = useMemo(
    () =>
      map?.layer === 'referee' && map.wandering
        ? wanderingChipText(adventure.data, map.dungeonId, map.levelNumber)
        : null,
    [map, adventure.data],
  );

  // The scene panel covers the map. While it is open and the party's square would lie under it, the camera puts the
  // party in the part of the map below it. In the tall state the camera stays where the normal panel left it, so
  // neither "Show more" nor "Show less" pans the map. The bar of controls at the bottom of a compact stage is not
  // part of that room either. It takes a different key when a banner or the referee's chip changes its height.
  const barKey = `${offLevel}|${measuring}|${measureText ?? ''}|${wandering ?? ''}|${isReferee}`;
  const [inset, setInset] = useState<ViewInset>(NO_INSET);
  // What the decision rests on besides the zoom, for the camera's own reports of a new zoom.
  const insetInputs = useRef<{ panel: SceneRect | null; compact: boolean } | null>(null);
  const applyInset = useCallback((panel: SceneRect | null, isCompact: boolean, zoom: number) => {
    const root = rootRef.current;
    if (!root) return;
    const stage = root.getBoundingClientRect();
    const bar = barRef.current;
    const bottom = isCompact && bar ? Math.max(0, stage.bottom - bar.getBoundingClientRect().top) : 0;
    const next = insetForPanel(
      panel,
      { width: stage.width, height: stage.height },
      zoom,
      tokenPx(root, '--space-3'),
      bottom,
    );
    setInset((now) => (now.top === next.top && now.bottom === next.bottom ? now : next));
  }, []);
  useLayoutEffect(() => {
    insetInputs.current = sceneRect?.tall ? null : { panel: sceneRect, compact };
    const handle = mapRef.current;
    if (sceneRect?.tall || !handle) return;
    applyInset(sceneRect, compact, handle.getCamera().zoom);
  }, [sceneRect, compact, barKey, applyInset]);
  // The decision holds at the zoom the map has now, so a zoom that grows the square into the panel decides again.
  // The inset moves the camera only while the map follows the party, so a map the player panned stays where it is.
  const onCameraChange = useCallback(
    (camera: Camera) => {
      const inputs = insetInputs.current;
      if (inputs) applyInset(inputs.panel, inputs.compact, camera.zoom);
    },
    [applyInset],
  );

  // On a phone the pins list opens from the **Map** menu and rises from just above its button, over the camera controls.
  // While a normal scene panel is open the list stops below it and scrolls inside its own box.
  const [pinsFit, setPinsFit] = useState<{ bottom: number; room: number } | null>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    const cluster = clusterRef.current;
    const more = moreRef.current;
    let next: { bottom: number; room: number } | null = null;
    if (compact && pinsOpen && root && cluster && more) {
      const gap = tokenPx(root, '--space-1-5');
      const edge = tokenPx(root, '--space-3');
      const stage = root.getBoundingClientRect();
      const button = more.getBoundingClientRect();
      const top =
        sceneRect && !sceneRect.tall ? stage.top + sceneRect.y + sceneRect.height + edge : stage.top + edge;
      next = {
        bottom: Math.round(cluster.getBoundingClientRect().bottom - button.top + gap),
        room: Math.max(0, Math.floor(button.top - gap - top)),
      };
    }
    setPinsFit((now) =>
      now === next || (now && next && now.bottom === next.bottom && now.room === next.room) ? now : next,
    );
  }, [compact, pinsOpen, sceneRect, minimapOpen, bottomFree, barKey]);

  // Under a tall panel, a control the panel covers is out of reach for keyboard and screen reader too.
  const [covered, setCovered] = useState(NOT_COVERED);
  useLayoutEffect(() => {
    const root = rootRef.current;
    const panel = sceneRect;
    const next =
      !root || !panel?.tall
        ? NOT_COVERED
        : {
            bar: coveredBy(panel, root, barRef.current),
            controls: coveredBy(panel, root, controlsRef.current),
            minimap: coveredBy(panel, root, minimapRef.current),
            pins: coveredBy(
              panel,
              root,
              clusterRef.current?.querySelector<HTMLElement>('[data-placement="above"]') ?? null,
            ),
          };
    setCovered((now) =>
      now.bar === next.bar &&
      now.controls === next.controls &&
      now.minimap === next.minimap &&
      now.pins === next.pins
        ? now
        : next,
    );
  }, [sceneRect, compact, minimapOpen, bottomFree, barKey, pinsOpen, pinsFit]);

  // The top bar says "No light" itself while nobody can see the map's chip.
  const chipSaysNoLight = view !== null && unlit && partyShown && !underBoard;
  const setNoLightOnMap = useMapFeedback((s) => s.setNoLightOnMap);
  useLayoutEffect(() => {
    setNoLightOnMap(chipSaysNoLight);
    return () => setNoLightOnMap(false);
  }, [chipSaysNoLight, setNoLightOnMap]);

  if (view === null) return null;

  // The map's description already says what the arrow keys do to the party and that Shift pans, so the name
  // leaves those sentences out and a screen reader reads each once.
  // A person alone has no tools, and a game with friends has no pins and no picker.
  const ariaLabel = [
    'Dungeon map.',
    ...(canMove || canTurn ? ["Shift+F10 opens actions at the party's square."] : []),
    ...(alone
      ? []
      : [
          `With the ${noReferee ? 'ping or ruler tool' : 'pin, ping, ruler, or picker tools'}, the arrow keys move a cursor and Enter confirms.`,
        ]),
  ].join(' ');

  const pinsProps: Omit<PinsPanelProps, 'open' | 'onOpenChange' | 'button' | 'returnFocusTo' | 'placement'> =
    {
      pins: annotations.pins,
      records: annotations.pinRecords,
      partyHere: partyShown,
      partyReason: partyOffLevelReason('this level'),
      onShow: (pin) => {
        setFollow(false);
        mapRef.current?.panTo({ x: pin.x, y: pin.y });
        mapRef.current?.focus();
      },
      onOpen: (pin) => setPinShown(pin.id),
      onAddAtParty: () => {
        if (party) setNewPin({ x: party.x + 0.5, y: party.y + 0.5 });
      },
    };
  // The banners stack with the toolbar: above it on a compact stage, below it on a wide one.
  const banners = (
    <>
      {offLevel && partyLevel && viewedDungeon !== null && (
        <div className={styles.offLevel} role="status">
          <Icon name="eye" size={14} />
          <span className={styles.offLevelText}>{offLevelText(levelNames, viewedDungeon, partyLevel)}</span>
          <Button size="sm" variant="ghost" onClick={() => setViewedLevel(null)}>
            Show party
          </Button>
        </div>
      )}
      {(measuring || measureText !== null) && (
        // The map announces each measurement, so this line only shows it.
        <div className={styles.offLevel}>
          <Icon name="ruler" size={14} />
          <span className={measureText ? styles.measureDistance : undefined}>
            {measureText ?? 'Point at a square to measure. Click to keep it.'}
          </span>
        </div>
      )}
    </>
  );

  return (
    <div
      ref={rootRef}
      className={cx(styles.stage, combat && styles.stageCombat)}
      data-compact={compact || undefined}
      data-theme-map={theme}
      style={{ background: themeData.rock.color }}
    >
      <DungeonMap
        ref={mapRef}
        map={map}
        theme={theme}
        tool={tool}
        pings={mapPings}
        strokes={annotations.strokes}
        pins={annotations.pins}
        strokeColor={me?.color ?? FALLBACK_COLOR}
        strokeWidth={STROKE_WIDTH}
        followParty={follow && partyShown}
        viewInset={inset}
        onCameraChange={onCameraChange}
        onFollowPartyChange={setFollow}
        reducedMotion={reduceMotion}
        daylit={daylit}
        initialView="party"
        levelLabel={
          map === null
            ? null
            : qualifiedLevelLabel(levelNames, { dungeonId: map.dungeonId, levelNumber: map.levelNumber })
        }
        showWandering={false}
        arrowKeys={canMove || canTurn ? 'move' : 'pan'}
        moveKeysHelp={MOVE_KEYS_HELP}
        ariaLabel={ariaLabel}
        className={styles.map}
        onHover={setPointed}
        describe={describeWithoutStep}
        onCellClick={(target, info) => {
          if (onParty(target.x, target.y)) {
            stopWalk();
            openMenu(target, info.screen, info.world);
            return;
          }
          act(target);
        }}
        onEdgeClick={(target, info) => {
          if (target.edge.kind === 'passage' && target.direction && canMove) {
            move(target.direction);
            return;
          }
          // Someone who can't move the party can still have their character do something at the door.
          if (!canMove && target.edge.kind === 'door' && target.direction)
            openMenu(target, info.screen, info.world);
          else act(target);
        }}
        onFeatureClick={(target, info) => {
          clickAt(target.feature.x, target.feature.y, target, info.screen, info.world);
        }}
        onTransitionClick={(target, info) => {
          clickAt(target.transition.x, target.transition.y, target, info.screen, info.world);
        }}
        onPartyClick={(target, info) => {
          stopWalk();
          openMenu(target, info.screen, info.world);
        }}
        onPinClick={(target) => setPinShown(target.pin.id)}
        onContextMenu={(target, screen, info) =>
          openMenu(target, screen, info.world, pressOn(rootRef.current))
        }
        onMeasure={() => {
          setMeasuring(false);
          setMeasureText(null);
        }}
        onMeasureChange={(measurement) => setMeasureText(measurement ? measurementText(measurement) : null)}
        onPickCancel={() => cancelPick()}
        onPing={ping}
        onStrokeComplete={(stroke) =>
          annotations.addStroke(stroke.points, me?.color ?? FALLBACK_COLOR, stroke.width)
        }
        onStrokeErase={(ids) => {
          const refused = annotations.erase(ids);
          if (refused.length > 0) mapRef.current?.restoreErasedStrokes(refused);
        }}
        onPinCreate={(point) => setNewPin(point)}
        onPickCell={(target) => {
          if (map)
            fulfilPick({
              kind: 'cell',
              dungeon_id: map.dungeonId,
              level_number: map.levelNumber,
              x: target.x,
              y: target.y,
            });
        }}
        onPickEdge={(target) => {
          if (map)
            fulfilPick({
              kind: 'edge',
              dungeon_id: map.dungeonId,
              level_number: map.levelNumber,
              x: target.cell.x,
              y: target.cell.y,
              direction: target.side,
            });
        }}
      />

      <Projected map={mapRef}>
        {partyShown && map?.layer === 'player' && party && <Darkness dark={dark} x={party.x} y={party.y} />}
        {way.map(([x, y], index) => (
          <span
            key={`${x},${y}`}
            className={cx(styles.wayDot, index === way.length - 1 && styles.wayEnd)}
            data-way-dot=""
            data-wx={x + 0.5}
            data-wy={y + 0.5}
          />
        ))}
        {party && bump && (
          <div key={bump.id} className={styles.bumpAnchor} data-wx={party.x + 0.5} data-wy={party.y + 0.5}>
            <span className={cx(styles.bumpRing, styles[`bumpRing-${bump.direction}`])} />
            <span className={cx(styles.bump, styles[`bump-${bump.direction}`])} />
          </div>
        )}
        {/* A game with no referee says it in the line beside the actions instead. */}
        {party && message && !noReferee && (
          <div
            key={message.id}
            className={styles.messageAnchor}
            data-wx={party.x + 0.5}
            data-wy={party.y + 0.5}
          >
            <span
              className={cx(
                styles.message,
                message.tone === 'refused' && styles.messageRefused,
                // The room card covers the map above the party, so the note drops below the party while it is open.
                sceneOpen && styles.messageBelow,
              )}
            >
              {message.text}
            </span>
          </div>
        )}
      </Projected>

      {/* The map's focus ring, drawn above the darkness so a keyboard user sees it with no light too. */}
      <div className={styles.focusRing} aria-hidden="true" />

      {/* Screen readers hear the same lines the map shows beside the party, and the facing a turn key left. */}
      <StageLiveRegion className={styles.srOnly}>
        {facingNote ?? (noReferee ? '' : (message?.text ?? ''))}
      </StageLiveRegion>
      {/* And what other people do on the map: pings, pins, and drawings. */}
      <StageLiveRegion className={styles.srOnly}>{announcement}</StageLiveRegion>

      <div ref={barRef} className={styles.mapBar} inert={covered.bar}>
        {/* On a compact stage the bar sits at the bottom left, so the toolbar comes last and what it stacks above it
            comes first. On a wide stage the toolbar leads, at the top right. */}
        {compact && bottomFree && wandering !== null && (
          <div className={styles.wanderingChip}>
            <Icon name="referee" size={14} />
            <span>{wandering}</span>
          </div>
        )}
        {compact && isReferee && map && <LayerBadge layer={map.layer} />}
        {compact && banners}
        <div className={styles.toolbarGroup} role="toolbar" aria-label="Map view options">
          {levels.length > 1 && (
            <LevelSwitcher
              levels={levels}
              viewedKey={viewedKey}
              names={levelNames}
              unvisited={unvisited}
              lightMark={lightMark}
              onSelect={(option) =>
                setViewedLevel(
                  option.partyHere
                    ? null
                    : { dungeon_id: option.dungeonId, level_number: option.levelNumber },
                )
              }
            />
          )}
          {levels.length === 1 && levels[0] && (
            <LevelChip label={qualifiedLevelLabel(levelNames, levels[0])} light={lightMark(levels[0])} />
          )}
          {/* On a daylit level the chip shows only a light that burns. */}
          {lightShown && (
            <>
              <span className={styles.groupDivider} aria-hidden="true" />
              <LightIndicator
                text={lightText.text}
                short={lightText.short}
                lit={lightText.lit}
                menu={lightMenu}
              />
            </>
          )}
          <span className={styles.groupDivider} aria-hidden="true" />
          <ChartDialog open={chartOpen} onOpenChange={setChartOpen} />
          <MapOptions
            ref={moreRef}
            theme={theme}
            onThemeChange={(next) => setPreference('mapTheme', next)}
            chart={
              chartName === undefined ? undefined : { name: chartName, onOpen: () => setChartOpen(true) }
            }
            onOpenPins={() => setPinsOpen(true)}
            addPin={
              noReferee
                ? { run: pinsProps.onAddAtParty, unavailable: partyShown ? null : pinsProps.partyReason }
                : undefined
            }
            smallMap={bottomFree ? minimapOpen : null}
            onSmallMapChange={setMinimapOpen}
            onFit={() => {
              setFollow(false);
              mapRef.current?.fitToExplored();
            }}
          />
        </div>
        {!compact && (
          <PinsPanel
            {...pinsProps}
            button={false}
            open={pinsOpen}
            onOpenChange={setPinsOpen}
            returnFocusTo={moreRef}
          />
        )}
        {!compact && isReferee && map && <LayerBadge layer={map.layer} />}
        {!compact && banners}
      </div>

      {/* One cluster at the bottom right: the camera controls beside the minimap. While a fight or its summary
          holds the bottom of the stage, the controls move to the right edge and the minimap steps aside. */}
      <div
        ref={clusterRef}
        className={bottomFree ? styles.cluster : styles.chromeSide}
        style={
          pinsFit === null
            ? undefined
            : ({
                '--pins-bottom': `${pinsFit.bottom}px`,
                '--pins-room': `${pinsFit.room}px`,
              } as CSSProperties)
        }
      >
        {!compact && bottomFree && wandering !== null && (
          <div className={styles.wanderingChip}>
            <Icon name="referee" size={14} />
            <span>{wandering}</span>
          </div>
        )}
        <div className={styles.clusterRow}>
          <CameraControls
            ref={controlsRef}
            inert={covered.controls}
            map={mapRef}
            follow={follow}
            onFollowChange={setFollow}
            partyShown={partyShown}
            partyReason={partyOffLevelReason()}
          />
          {bottomFree && minimapOpen && (
            <div ref={minimapRef} inert={covered.minimap}>
              <MinimapCard map={map} target={mapRef} theme={theme} facing={party?.facing ?? null} />
            </div>
          )}
        </div>
        {compact && (
          <PinsPanel
            {...pinsProps}
            button={false}
            open={pinsOpen}
            onOpenChange={setPinsOpen}
            returnFocusTo={moreRef}
            placement="above"
            inert={covered.pins}
          />
        )}
      </div>

      <PartyKeyShortcuts canMove={canMove} canTurn={canTurn} press={pressKey} />

      <PointMenu
        at={menu?.at ?? null}
        items={menu?.items ?? []}
        openedBy={menu?.press ?? null}
        label="Map actions"
        onClose={() => setMenu(null)}
        onAnchorFocus={() => mapRef.current?.focus()}
      />

      <NewPinDialog
        open={newPin !== null}
        referee={lens}
        onCancel={() => setNewPin(null)}
        onSave={async (text, refereesOnly) => {
          if (newPin === null) return false;
          const ok = await annotations.addPin(newPin.x, newPin.y, text, refereesOnly);
          if (ok) {
            setNewPin(null);
            if (busTool === 'pin') setBusTool('select');
          }
          return ok;
        }}
      />
      <PinDetailDialog
        pin={pinRecord}
        label={pinLabel}
        mayRemove={pinRecord !== null && annotations.mayErase(pinRecord.author_id)}
        onClose={() => setPinShown(null)}
        onRemove={annotations.removePin}
      />
    </div>
  );
}

/** Which of the map's controls, and the pins list, a tall scene panel lies over. */
interface Covered {
  bar: boolean;
  controls: boolean;
  minimap: boolean;
  pins: boolean;
}

const NOT_COVERED: Covered = { bar: false, controls: false, minimap: false, pins: false };

/** Whether a panel, in the stage's coordinates, lies over an element. */
function coveredBy(panel: Rect, stage: HTMLElement, element: HTMLElement | null): boolean {
  if (element === null) return false;
  const from = stage.getBoundingClientRect();
  const at = element.getBoundingClientRect();
  return rectsIntersect(panel, {
    x: at.left - from.left,
    y: at.top - from.top,
    width: at.width,
    height: at.height,
  });
}

/** A length token as px, such as `--space-3`, or 0 where the page has no styles. */
function tokenPx(element: HTMLElement, name: string): number {
  const value = Number.parseFloat(getComputedStyle(element).getPropertyValue(name));
  return Number.isFinite(value) ? value : 0;
}

/** A target's tooltip without its step, which the line beside the actions says. */
function describeWithoutStep(target: MapTarget, map: LevelMap): TargetDescription | null {
  return describeTarget(target.kind === 'cell' ? { ...target, direction: null } : target, map);
}

/** The party's arrow keys, in the order the shortcuts list shows them. */
const PARTY_SHORTCUTS: ReadonlyArray<{ keys: string; action: PartyKey; label: string }> = [
  { keys: 'arrowup', action: 'forward', label: 'Move the party forward' },
  { keys: 'arrowleft', action: 'left', label: 'Turn the party left' },
  { keys: 'arrowright', action: 'right', label: 'Turn the party right' },
  { keys: 'arrowdown', action: 'around', label: 'Turn the party around' },
];

interface PartyKeyShortcutsProps {
  canMove: boolean;
  canTurn: boolean;
  press: (key: PartyKey, repeat: boolean) => void;
}

/** The party's arrow keys from anywhere outside a text field. The focused map handles them itself first. */
function PartyKeyShortcuts(props: PartyKeyShortcutsProps) {
  return (
    <>
      {PARTY_SHORTCUTS.map((shortcut) => (
        <PartyKeyShortcut key={shortcut.action} {...shortcut} {...props} />
      ))}
    </>
  );
}

function PartyKeyShortcut({
  keys,
  action,
  label,
  canMove,
  canTurn,
  press,
}: PartyKeyShortcutsProps & (typeof PARTY_SHORTCUTS)[number]) {
  useShortcut({
    id: `explore.party.${action}`,
    keys,
    label,
    group: 'Party',
    enabled: action === 'forward' ? canMove : canTurn,
    run: (event) => press(action, event.repeat),
  });
  return null;
}

/**
 * While an overlay holds the bottom of the stage (an encounter, a battle, or the after-fight summary), keeps the
 * party in the visible part of the map above it, and returns to following the party when the overlay goes.
 */
function useOverlayCamera(
  mapRef: RefObject<DungeonMapHandle | null>,
  rootRef: RefObject<HTMLDivElement | null>,
  covered: boolean,
  party: { x: number; y: number } | null,
  setFollow: (follow: boolean) => void,
) {
  const shifted = useRef(false);
  const px = party?.x ?? null;
  const py = party?.y ?? null;
  useEffect(() => {
    const handle = mapRef.current;
    const root = rootRef.current;
    if (!handle || !root) return;
    if (!covered || px === null || py === null) {
      if (shifted.current) {
        shifted.current = false;
        setFollow(true);
        handle.centerOnParty();
      }
      return;
    }
    // The shell's overlay is a sibling of this stage. Its height decides how far up the party goes.
    const stage = root.parentElement?.parentElement ?? null;
    const shift = () => {
      const overlay = stage?.querySelector<HTMLElement>('[class*="overlayBottom"]');
      const rootRect = root.getBoundingClientRect();
      const overlayTop = overlay?.firstElementChild?.getBoundingClientRect().top ?? rootRect.bottom;
      const visible = Math.max(80, overlayTop - rootRect.top);
      const camera = handle.getCamera();
      // Put the party at the middle of the visible band above the overlay.
      const offset = (rootRect.height / 2 - visible / 2) / camera.zoom;
      shifted.current = true;
      setFollow(false);
      handle.setCamera({ ...camera, x: px + 0.5, y: py + 0.5 + offset }, true);
    };
    const frame = requestAnimationFrame(shift);
    const overlay = stage?.querySelector<HTMLElement>('[class*="overlayBottom"]');
    const observer = typeof ResizeObserver !== 'undefined' && overlay ? new ResizeObserver(shift) : null;
    if (overlay) observer?.observe(overlay);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [mapRef, rootRef, covered, px, py, setFollow]);
}
