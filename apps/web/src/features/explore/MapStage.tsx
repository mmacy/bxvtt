import type { LevelRef } from '@bxvtt/shared/protocol';
import { directionLabel } from '@bxvtt/shared/text';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  canSendCommand,
  isDaylit,
  scopedStorage,
  useAdventureDocument,
  useCombatStage,
  useFeed,
  useIsReferee,
  useMapBus,
  useMembers,
  usePermissionContext,
  usePings,
  usePlayerTextContext,
  usePlayerView,
  usePreferences,
  useReduceMotion,
  useRefereeLens,
  useRefereeState,
  useSendPing,
  useSendRefereeCommand,
  useShortcut,
  usePartyDaylit,
  usePartyLight,
  useShownMode,
  useTableUser,
  useTextContext,
  viewLevelLight,
  type FocusRequest,
  type GameCommand,
} from '@/app';
import {
  DungeonMap,
  levelKey,
  measurementText,
  resolveTheme,
  type Direction,
  type DungeonMapHandle,
  type MapPing,
  type MapTarget,
  type MapTool,
  type Point,
} from '@/map';
import { Button, Icon, IconButton, cx, useMediaQuery, type MenuEntry } from '@/ui';
import { lightEntries } from './actions';
import { useShownClock } from '../table/clock';
import { Darkness } from './Darkness';
import { mapMenuEntries } from './contextMenu';
import { messageDuration, useMapFeedback } from './feedback';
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
  ThemeSwitcher,
  levelLightMark,
} from './MapChrome';
import { partyLight, shortTimeLeft } from './party';
import { NewPinDialog, PinDetailDialog } from './PinDialogs';
import { PinsPanel } from './PinsPanel';
import { PointMenu } from './PointMenu';
import { Projected } from './Projected';
import { STROKE_WIDTH, useMapAnnotations } from './useMapAnnotations';
import { useExploreSend } from './useExploreSend';
import { useMapAnnouncements } from './useMapAnnouncements';
import styles from './explore.module.css';

const KEY_DIRECTIONS: Record<string, Direction> = {
  ArrowUp: 'north',
  ArrowDown: 'south',
  ArrowLeft: 'west',
  ArrowRight: 'east',
};

/** The shortest time between two pings from this browser. The server allows 5 pings in 2 seconds. */
const PING_INTERVAL_MS = 450;

const FALLBACK_COLOR = '#e76742';

/** This browser's choices for the map's chrome. */
const chromePrefs = scopedStorage('explore');
const MINIMAP_KEY = 'minimap.open';

/** The direction an arrow key names, or `null`. Letters stay with the app's shortcuts. */
export function keyDirection(event: Pick<KeyboardEvent, 'key' | 'code'>): Direction | null {
  return KEY_DIRECTIONS[event.key] ?? null;
}

/**
 * The dungeon map with its tools. The shell renders it as the stage whenever the party is in a dungeon, in every
 * mode, and draws the encounter and battle overlays above it.
 *
 * - The map shows the viewed level: the party's, or another one the switcher picks. A player sees the party's
 *   map from the player view, with the caches it emptied. A referee with the lens on sees the whole keyed level.
 * - The arrow keys move the party while the map has focus, and Alt with an arrow key turns it. A click
 *   on a neighbouring square steps there. A click or right-click on a door, the party, or a square offers what
 *   bxapi allows there.
 * - The tool rail's tool, the pick requests of other features, and focus requests come over the map bus.
 */
export function MapStage() {
  const view = usePlayerView();
  // The mode the shell shows, which holds a fight on screen while its last round plays back.
  const mode = useShownMode();
  const lens = useRefereeLens();
  const isReferee = useIsReferee();
  const refereeState = useRefereeState();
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
  const [menu, setMenu] = useState<{ at: Point; items: MenuEntry[] } | null>(null);
  const [newPin, setNewPin] = useState<Point | null>(null);
  const [pinShown, setPinShown] = useState<string | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [measureText, setMeasureText] = useState<string | null>(null);
  const wide = useMediaQuery('(min-width: 1100px)');
  const [minimapPref, setMinimapPref] = useState<boolean | null>(() => {
    const stored = chromePrefs.read(MINIMAP_KEY);
    return typeof stored === 'boolean' ? stored : null;
  });
  // The browser remembers the choice. Until the user makes one, the minimap starts folded on a narrow screen.
  const minimapOpen = minimapPref ?? wide;
  const setMinimapOpen = (open: boolean) => {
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
  const feed = useFeed();
  const placementAt = lastPlacement(feed);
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
      view.effects,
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
  });

  const can = useCallback(
    (commandType: string, memberId?: string) => canSendCommand(permissions, commandType, memberId).allowed,
    [permissions],
  );
  const exploring = mode === 'exploring';
  const canMove = exploring && can('move_party');
  const canTurn = exploring && can('turn_party');
  const combat = mode === 'encounter' || mode === 'battle';
  // The after-fight summary takes the bottom of the stage, so the minimap and the light chip step aside.
  const aftermath = useCombatStage((s) => s.aftermath !== null);
  const bottomFree = !combat && !aftermath;
  useOverlayCamera(mapRef, rootRef, !bottomFree, map?.party ?? null, setFollow);

  // Movement.
  const move = useCallback(
    (direction: Direction) => {
      if (offLevel) setViewedLevel(null);
      void send({ command_type: 'move_party', direction }, { feedback: 'map', repeatable: true });
    },
    [send, offLevel, setViewedLevel],
  );
  const turn = useCallback(
    (facing: Direction) => {
      if (offLevel) setViewedLevel(null);
      void send({ command_type: 'turn_party', facing }, { feedback: 'map', repeatable: true });
    },
    [send, offLevel, setViewedLevel],
  );

  // A pick from another feature starts with the map focused, so a keyboard user lands on its cursor.
  const pickId = pick?.id ?? null;
  useEffect(() => {
    if (pickId !== null) mapRef.current?.focus();
  }, [pickId]);

  // The tool: a pick from another feature wins over the rail.
  const tool: MapTool = pick ? (pick.kind === 'cell' ? 'pick-cell' : 'pick-edge') : busTool;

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
  const ping = useCallback(
    (point: Point) => {
      if (map === null) return;
      const now = Date.now();
      if (now - lastPing.current < PING_INTERVAL_MS) {
        say('Wait a moment before pinging again.', 'info');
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
    (target: MapTarget | null, at: Point, world: Point) => {
      if (map === null || actions === null) return;
      const items = mapMenuEntries({
        target,
        world,
        map,
        actions,
        doors: doors,
        referee: refereeMenu,
        tools: {
          ping,
          pin: (point) => setNewPin(point),
          measureFrom: (cell) => {
            mapRef.current?.startMeasure(cell);
            setMeasuring(true);
            mapRef.current?.focus();
          },
          move,
        },
      });
      setMenu({ at, items });
    },
    [map, actions, doors, refereeMenu, ping, move],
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
  const keyState = useRef({ canMove, canTurn, move, turn, openPartyMenu });
  useEffect(() => {
    keyState.current = { canMove, canTurn, move, turn, openPartyMenu };
  });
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
      const direction = keyDirection(event);
      if (direction === null || event.shiftKey) return;
      // While the map's keyboard cursor or a measurement owns the arrow keys, the map handles them.
      if (mapRef.current?.hasKeyboardCursor()) return;
      if (event.altKey) {
        if (!state.canTurn) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) state.turn(direction);
        return;
      }
      if (!state.canMove) return;
      event.preventDefault();
      event.stopPropagation();
      state.move(direction);
    };
    root.addEventListener('keydown', onKey, true);
    return () => root.removeEventListener('keydown', onKey, true);
  }, []);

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
  const directionTo = (x: number, y: number): Direction | null => {
    if (!party) return null;
    if (x === party.x && y === party.y - 1) return 'north';
    if (x === party.x + 1 && y === party.y) return 'east';
    if (x === party.x && y === party.y + 1) return 'south';
    if (x === party.x - 1 && y === party.y) return 'west';
    return null;
  };
  const onParty = (x: number, y: number) => party !== null && x === party.x && y === party.y;

  /** A click on something at a cell: the party's cell opens its actions, a neighbour steps there. */
  const clickAt = (x: number, y: number, target: MapTarget, screen: Point, world: Point) => {
    if (onParty(x, y)) {
      openMenu(target, screen, world);
      return;
    }
    const direction = directionTo(x, y);
    if (direction && canMove) move(direction);
  };
  // Light and darkness on the party's level.
  const light = useMemo(() => (view ? partyLight(view) : { lights: [], darkness: false }), [view]);
  // The dark closes in around the party on the player's map unless daylight lights the level.
  const dark = !daylit && (light.lights.length === 0 || light.darkness);

  // Feedback beside the party.
  const message = useMapFeedback((s) => s.message);
  const sceneOpen = useMapFeedback((s) => s.sceneOpen);
  const bump = useMapFeedback((s) => s.bump);
  const clearMessage = useMapFeedback((s) => s.clear);
  useEffect(() => {
    if (message === null) return;
    const timer = setTimeout(() => clearMessage(message.id), messageDuration(message.text));
    return () => clearTimeout(timer);
  }, [message, clearMessage]);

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
  const lightText = useMemo(() => {
    if (partyLightNow.darkness) return { text: partyLightNow.text, short: 'Darkness', lit: false };
    if (!partyLightNow.lit) return { text: partyLightNow.text, short: 'No light', lit: false };
    const longest = Math.max(...partyLightNow.lights.map((entry) => entry.remainingRounds ?? Infinity));
    return { text: partyLightNow.text, short: shortTimeLeft(longest), lit: true };
  }, [partyLightNow]);
  const wandering = useMemo(
    () =>
      map?.layer === 'referee' && map.wandering
        ? wanderingChipText(adventure.data, map.dungeonId, map.levelNumber)
        : null,
    [map, adventure.data],
  );

  if (view === null) return null;

  const ariaLabel = canMove
    ? "Dungeon map. The arrow keys move the party. Alt with an arrow key changes facing. Shift with an arrow key pans. Shift+F10 opens actions at the party's square. With the pin, ping, ruler, or picker tools, the arrow keys move a cursor and Enter confirms."
    : 'Dungeon map. With the pin, ping, ruler, or picker tools, the arrow keys move a cursor and Enter confirms.';

  return (
    <div
      ref={rootRef}
      className={cx(styles.stage, combat && styles.stageCombat)}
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
        arrowKeys={canMove ? 'move' : 'pan'}
        onMoveKey={(direction) => move(direction)}
        ariaLabel={ariaLabel}
        className={styles.map}
        onCellClick={(target, info) => {
          if (onParty(target.x, target.y)) {
            openMenu(target, info.screen, info.world);
            return;
          }
          if (target.direction && canMove) move(target.direction);
          else if (target.floor && canMove && partyShown)
            say('Move one square at a time. Click a square next to the party.', 'info');
        }}
        onEdgeClick={(target, info) => {
          if (target.edge.kind === 'passage' && target.direction && canMove) {
            move(target.direction);
            return;
          }
          if (target.edge.kind === 'door') {
            if (target.direction) openMenu(target, info.screen, info.world);
            else say('Walk up to the door to use it.', 'info');
          }
        }}
        onFeatureClick={(target, info) => {
          clickAt(target.feature.x, target.feature.y, target, info.screen, info.world);
        }}
        onTransitionClick={(target, info) => {
          clickAt(target.transition.x, target.transition.y, target, info.screen, info.world);
        }}
        onPartyClick={(target, info) => {
          openMenu(target, info.screen, info.world);
        }}
        onPinClick={(target) => setPinShown(target.pin.id)}
        onContextMenu={(target, screen, info) => openMenu(target, screen, info.world)}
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
        {party && bump && (
          <div key={bump.id} className={styles.bumpAnchor} data-wx={party.x + 0.5} data-wy={party.y + 0.5}>
            <span className={cx(styles.bumpRing, styles[`bumpRing-${bump.direction}`])} />
            <span className={cx(styles.bump, styles[`bump-${bump.direction}`])} />
          </div>
        )}
        {party && message && (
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

      {/* Screen readers hear the same lines the map shows beside the party. */}
      <div className={styles.srOnly} aria-live="polite">
        {message?.text ?? ''}
      </div>
      {/* And what other people do on the map: pings, pins, and drawings. */}
      <div className={styles.srOnly} aria-live="polite">
        {announcement}
      </div>

      <div className={styles.chromeTop}>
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
          <span className={styles.groupDivider} aria-hidden="true" />
          <ThemeSwitcher theme={theme} onChange={(next) => setPreference('mapTheme', next)} />
          <span className={styles.groupDivider} aria-hidden="true" />
          <PinsPanel
            pins={annotations.pins}
            records={annotations.pinRecords}
            partyHere={partyShown}
            partyReason={partyOffLevelReason(offLevel && partyLevel !== null, 'this level')}
            mayRemove={(pin) => {
              const record = annotations.pinRecords.get(pin.id);
              return record !== undefined && annotations.mayErase(record.author_id);
            }}
            onShow={(pin) => {
              setFollow(false);
              mapRef.current?.panTo({ x: pin.x, y: pin.y });
              mapRef.current?.focus();
            }}
            onOpen={(pin) => setPinShown(pin.id)}
            onAddAtParty={() => {
              if (party) setNewPin({ x: party.x + 0.5, y: party.y + 0.5 });
            }}
          />
          {/* On a daylit level the chip shows only a light that burns. */}
          {partyShown && !(partyDaylit && partyLightNow.lights.length === 0) && (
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
        </div>
        {isReferee && map && <LayerBadge layer={map.layer} />}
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
              {measureText ??
                'Point at a square to measure. Click or press Enter to keep the measurement, or Escape to cancel.'}
            </span>
          </div>
        )}
      </div>

      {/* One cluster at the bottom right: the camera controls beside the minimap. While a fight or its summary
          holds the bottom of the stage, the controls move to the right edge and the minimap steps aside. */}
      <div className={bottomFree ? styles.cluster : styles.chromeSide}>
        {bottomFree && wandering !== null && (
          <div className={styles.wanderingChip}>
            <Icon name="referee" size={14} />
            <span>{wandering}</span>
          </div>
        )}
        <div className={styles.clusterRow}>
          <CameraControls
            map={mapRef}
            follow={follow}
            onFollowChange={setFollow}
            partyShown={partyShown}
            partyReason={partyOffLevelReason(offLevel && partyLevel !== null)}
          />
          {bottomFree &&
            (minimapOpen ? (
              <MinimapCard
                map={map}
                target={mapRef}
                theme={theme}
                facing={party?.facing ?? null}
                onHide={() => setMinimapOpen(false)}
              />
            ) : (
              <IconButton
                icon="map"
                label="Show minimap"
                variant="secondary"
                tooltipSide="left"
                className={styles.minimapShow}
                onClick={() => setMinimapOpen(true)}
              />
            ))}
        </div>
      </div>

      <MoveShortcuts canMove={canMove} canTurn={canTurn} move={move} turn={turn} />

      <PointMenu
        at={menu?.at ?? null}
        items={menu?.items ?? []}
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

const SHORTCUT_KEYS: ReadonlyArray<readonly [string, Direction]> = [
  ['arrowup', 'north'],
  ['arrowright', 'east'],
  ['arrowdown', 'south'],
  ['arrowleft', 'west'],
];

interface MoveShortcutsProps {
  canMove: boolean;
  canTurn: boolean;
  move: (direction: Direction) => void;
  turn: (direction: Direction) => void;
}

/** The arrow keys move the party from anywhere outside a text field, and Alt with them turns it. */
function MoveShortcuts(props: MoveShortcutsProps) {
  return (
    <>
      {SHORTCUT_KEYS.map(([key, direction]) => (
        <DirectionShortcut key={direction} keyName={key} direction={direction} {...props} />
      ))}
    </>
  );
}

function DirectionShortcut({
  keyName,
  direction,
  canMove,
  canTurn,
  move,
  turn,
}: MoveShortcutsProps & { keyName: string; direction: Direction }) {
  const name = directionLabel(direction).toLowerCase();
  useShortcut({
    id: `explore.move.${direction}`,
    keys: keyName,
    label: `Move the party ${name}`,
    group: 'Party',
    enabled: canMove,
    run: () => move(direction),
  });
  useShortcut({
    id: `explore.turn.${direction}`,
    keys: `alt+${keyName}`,
    label: `Turn the party to face ${name}`,
    group: 'Party',
    enabled: canTurn,
    run: () => turn(direction),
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
