/**
 * Plays each new game entry's events on the board, in order, for every client: its own commands and everyone
 * else's. The board holds the figures from before the entry until the playback has finished, then takes the settled
 * ones. A reload or a late join draws the board from the view and replays nothing, because only entries that arrive
 * after the screen mounts play. The exception is an entry that opened the grid with the monsters' turns
 * already played, as when the monsters surprise the party: it arrives before the screen mounts, and the screen
 * plays it once, from the scene that `playbackOpening` rebuilds.
 *
 * The feed entry of a command usually arrives before the game state of its revision, and the sender's own copy of
 * the game state can arrive first. Either way the screen holds the scene it showed before the revision, plays the
 * entries that arrive, and releases the hold when it has played every entry up to the game's revision. When no entry
 * comes, which is the case for a command that has no events, the hold ends after a short wait.
 *
 * The panel, the order strip, and the action bar follow the game at once, so nobody waits for an animation, but for one
 * case: a command that passes the turn, as `turnHold.ts` says. From the arrival of its game or its entry until the board
 * has played it, the playback keeps the game from before it in `useFrame`, and the screen shows that game. With reduced
 * motion the board takes no time, so nothing is held.
 */
import type {
  CompanionView,
  EncounterGroupView,
  MemberView,
  PlayerView,
  TacticalView,
} from '@bxvtt/shared/bxapi';
import type { GameEntry, GameEvent, GameState, RefereeState, TacticalState } from '@bxvtt/shared/protocol';
import {
  conditionLabel,
  confusedTurnLine,
  confusedTurns,
  entityName,
  spellFormName,
  type ConfusedTurn,
} from '@bxvtt/shared/text';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  moveToGrid,
  useCombatStage,
  useFeed,
  useGame,
  useHoldStory,
  usePreferences,
  useReduceMotion,
  useRefereeLens,
  useTableStore,
  useTableStoreApi,
  useTextContext,
  type PlaybackSpeed,
} from '@/app';
import { sheetOfCompanion, type ActingMember } from '../model';
import { useCombatUi } from '../state';
import type { Board } from './board';
import { wholeBeats, type AnyEvent } from '../playback';
import { stageEvents, type StageHelpers } from './stage';
import { monsterActed } from './account';
import { turnMargin } from './camera';
import { trackTurn, useFrame, type GameMoment } from './frame';
import { useMyCombatants } from './hooks';
import { useTacticalUi } from './state';
import { monsterBadges, monsterLook, type TokenInput } from './tokens';
import { gameSoFar } from './order';
import { actingAfter, eventsPassTurn, turnPasses } from './turnHold';
import {
  gridOpening,
  playedOpening,
  markOpeningPlayed,
  opensWithMonstersActing,
  openingToPlay,
  sceneBefore,
  viewerEvents,
  viewerPlaces,
} from './playbackOpening';

/** What the board shows at one moment: the view, the party's sheets, and what the referee sees. */
export interface Scene {
  view: TacticalView;
  party: readonly MemberView[];
  /** The companions whom the referee controls, as the players see them. */
  companions?: readonly CompanionView[];
  groups: readonly EncounterGroupView[] | undefined;
  /** The IDs of the party in marching order, which tells apart the marks of people with the same initials. */
  marchingOrder?: readonly string[];
  referee: RefereeState | null;
}

/** The IDs of everyone in the party, and of the companions among them whose sheets the players don't see. */
export function partyIdsOf(view: PlayerView | undefined): { all: string[]; hidden: string[] } {
  const hidden = (view?.companions ?? []).map((companion) => companion.id);
  return { all: [...(view?.party ?? []).map((member) => member.id), ...hidden], hidden };
}

/**
 * The sheet a scene has for a person of the party: a member's, or for a referee with the lens on, a companion's. It's
 * `null` for a companion whose sheet the viewer doesn't see.
 */
export function actingSheet(scene: Scene, id: string | null): ActingMember | null {
  const member = scene.party.find((entry) => entry.id === id);
  if (member !== undefined) return member;
  const companion = scene.companions?.find((entry) => entry.id === id);
  return companion === undefined ? null : sheetOfCompanion(companion, scene.referee);
}

/** An entry that waits to play or plays now. */
interface QueuedEntry {
  entry: GameEntry;
  /** The game from before the entry, when the panel holds it while the entry plays, or `null`. */
  before: GameMoment | null;
}

/** The game at one revision, with the party as the people hooks read it. */
function momentOf(game: GameState, tactical: TacticalState | null): GameMoment {
  const { view } = game;
  return {
    game,
    tactical,
    party: {
      encounter: view.encounter ?? null,
      party: view.party,
      companions: view.companions,
      marching_order: view.marching_order,
      referee: game.referee ?? null,
    },
  };
}

/** How long a held scene waits for an entry that doesn't come, in milliseconds. */
export const HOLD_GRACE_MS = 1500;

/** How often the opening entry looks again for the board that is still being made, in milliseconds. */
const BOARD_WAIT_MS = 16;

/** The board's animation speed for a viewer's playback setting: 1 is normal, and more is slower. */
export const SPEED_FACTORS: Record<PlaybackSpeed, number> = {
  slowest: 2,
  slow: 1.5,
  normal: 1,
  fast: 0.6,
  fastest: 0.25,
};

export interface TacticalPlayback {
  /**
   * The scene the board shows: the settled one, or the one from before the entry that plays. After the battle ends
   * it is the last scene shown, so the board stays as the last round left it.
   */
  scene: Scene | null;
  /** Distances that the approaching groups reached during playback. */
  approaches: ReadonlyMap<string, number>;
  /** Whether events are playing on the board. */
  playing: boolean;
  /** The board's animation speed. */
  speed: number;
  /** Finishes what is playing at once. Every result still shows. */
  skip: () => void;
  /**
   * The entry that opened the battle with the monsters' turns already played, which the screen plays when it mounts,
   * or `null` when it mounted with nothing to play.
   */
  opening: GameEntry | null;
}

interface PlaybackInput {
  /** The scene from the game state as it is now. Pass one that is stable between renders of the same state. */
  latest: Scene | null;
  boardRef: RefObject<Board | null>;
  hitDiceOf?: TokenInput['hitDiceOf'];
}

function isMonster(id: string | null | undefined): boolean {
  return id?.startsWith('monster-') === true;
}

/**
 * Plays the game entries that arrive while the battle is on screen.
 *
 * @param input - The latest scene, the board to animate, and the rules catalog's hit dice.
 */
export function useTacticalPlayback({ latest, boardRef, hitDiceOf }: PlaybackInput): TacticalPlayback {
  const feed = useFeed();
  const game = useGame();
  const revision = game?.revision ?? null;
  const sessionId = game?.session_id ?? null;
  const lens = useRefereeLens();
  const ctx = useTextContext();
  const reduce = useReduceMotion();
  const speedSetting = usePreferences((s) => s.playbackSpeed);
  const setMonstersActing = useTacticalUi((s) => s.setMonstersActing);
  const announceTurn = useTacticalUi((s) => s.announceTurn);
  const setStagePlaying = useCombatStage((s) => s.setPlaying);
  const setProgress = useCombatStage((s) => s.setProgress);
  const setUiPlayback = useCombatUi((s) => s.setPlayback);

  const partyIds = partyIdsOf(game?.view);
  const left = useTableStore((s) => s.modeLeft);
  // The entry that opened this battle with the monsters' turns already played, which plays from the scene before it.
  const [opening] = useState(() => {
    const see = (entry: GameEntry) => viewerEvents(entry, lens, partyIds.all, partyIds.hidden);
    // A live switch has a scene by range immediately before it. A snapshot on reload has none.
    if (
      !reduce &&
      left?.mode === 'battle' &&
      left.session_id === sessionId &&
      left.revision + 1 === revision
    ) {
      const move = feed.findLast(
        (item): item is GameEntry =>
          item.kind === 'game' && item.session_id === sessionId && item.revision === revision,
      );
      if (move && !playedOpening(move)) {
        const grid = gridOpening(move);
        if (grid) {
          const events = see(grid);
          const placed = events.findIndex((event) => event.event_type === 'combatant_placed');
          return placed >= 0 && events.slice(placed + 1).some(monsterActed)
            ? { entry: grid, events, offset: move.events.length - grid.events.length }
            : null;
        }
      }
    }
    const entry = openingToPlay(feed, sessionId, revision, see);
    return entry === null
      ? null
      : { entry, events: viewerEvents(entry, lens, partyIds.all, partyIds.hidden), offset: 0 };
  });
  // The scene before the newest revision, which the board holds while the revision's entries play.
  const [track, setTrack] = useState({ revision, scene: latest });
  const [hold, setHold] = useState<Scene | null>(() =>
    opening === null || latest === null
      ? null
      : sceneBefore(latest, opening.events, opening.entry.hit_points_before),
  );
  const [playing, setPlaying] = useState(false);
  const [approaches, setApproaches] = useState(new Map<string, number>());
  // How far the board has played, for the story, which has each line once the board has shown it. The entries that were
  // in the feed when the screen mounted are told, but for the opening.
  const [told, setTold] = useState<{ done: number; partial: { seq: number; events: number } | null }>(() => ({
    done: opening === null ? (feed.at(-1)?.seq ?? 0) : opening.entry.seq - 1,
    partial: opening?.offset ? { seq: opening.entry.seq, events: opening.offset } : null,
  }));
  // Only the opening can continue an entry that the range board began. A late move never plays.
  const plays = useCallback(
    (entry: GameEntry) =>
      entry.session_id === sessionId && (entry.seq === opening?.entry.seq || moveToGrid(entry) === null),
    [sessionId, opening],
  );
  useHoldStory(useMemo(() => ({ plays, onGrid: true, ...told }), [plays, told]));
  // The scene the board showed last, which it keeps drawing once the battle has ended.
  const [lastScene, setLastScene] = useState<Scene | null>(null);
  // The newest revision that an entry has joined the queue for.
  const [coveredRevision, setCoveredRevision] = useState(revision ?? 0);
  if (revision !== track.revision) {
    setTrack({ revision, scene: latest });
    // An entry that already played out, or that has nothing left to play, leaves nothing to hold.
    const pending = playing || coveredRevision < (revision ?? 0);
    if (hold === null && pending && track.scene !== null && latest !== null) setHold(track.scene);
  } else if (track.scene !== latest && hold === null) {
    setTrack({ revision, scene: latest });
  }

  const shownNow = hold ?? latest;
  if (shownNow !== null && shownNow !== lastScene) setLastScene(shownNow);
  const speed = reduce ? 0 : SPEED_FACTORS[speedSetting];

  // The newest things the playback reads, which change while it runs.
  const mine = useMyCombatants();
  const live = useRef({ latest, ctx, lens, hitDiceOf, revision, partyIds, mine, speed });
  useLayoutEffect(() => {
    live.current = { latest, ctx, lens, hitDiceOf, revision, partyIds, mine, speed };
  });

  const queue = useRef<QueuedEntry[]>([]);
  const current = useRef<QueuedEntry | null>(null);
  // The game from before a turn that passed, while the entry that passed it is on its way.
  const awaited = useRef<{ before: GameMoment; revision: number } | null>(null);
  const setBefore = useFrame((s) => s.setBefore);
  /** Holds the panel on the game from before the first entry left that passes the turn, or lets it go. */
  const holdPanel = useCallback(() => {
    const next = [current.current, ...queue.current].find((item) => item != null && item.before !== null);
    setBefore(next?.before ?? awaited.current?.before ?? null);
  }, [setBefore]);
  const running = useRef(false);
  const skipped = useRef(false);
  const beats = useRef(0);
  const covered = useRef(revision ?? 0);
  // The entries that were in the feed when the screen mounted were played, or never will be, but for the opening.
  const lastSeq = useRef(feed.at(-1)?.seq ?? 0);
  const mountRevision = useRef(revision);
  const openingQueued = useRef(false);

  const release = useCallback(() => {
    setHold(null);
    setApproaches((current) => (current.size ? new Map() : current));
    awaited.current = null;
    holdPanel();
  }, [holdPanel]);

  // The game from before the newest one, which an entry that arrives after its game holds.
  const earlier = useRef<GameMoment | null>(null);
  // One game can bring several turns, such as after a reconnection. It is the game from before each of them, so the turns
  // that have played go into it, by its revision.
  const reached = useRef<GameMoment | null>(null);
  const caughtUp = useCallback((moment: GameMoment | null): GameMoment | null => {
    const known = reached.current?.game;
    return known?.revision === moment?.game.revision && known?.session_id === moment?.game.session_id
      ? (reached.current ?? moment)
      : moment;
  }, []);
  /**
   * Notes the turns of an entry that has played, for the entries after it that hold the same game. The selection follows
   * the game on screen (`useTacticalSelection`).
   */
  const keepPlayed = useCallback(
    (entry: GameEntry) => {
      const { before, played } = useFrame.getState();
      if (before === null || played === null || before.game.revision >= entry.revision) return;
      reached.current = { ...before, game: gameSoFar(before.game, played) };
      queue.current = queue.current.map((item) => ({ ...item, before: caughtUp(item.before) }));
    },
    [caughtUp],
  );
  const store = useTableStoreApi();
  useLayoutEffect(() => {
    let grace: ReturnType<typeof setTimeout> | undefined;
    // The store tells this before the screen renders, so no render runs ahead of the board.
    const stop = store.subscribe(({ game: now }, { game: was, tactical }) => {
      if (now === null || was === null || now.revision === was.revision) return;
      const before = momentOf(was, tactical);
      earlier.current = before;
      if (live.current.speed === 0 || !turnPasses(was, now, useTacticalUi.getState().selected)) return;
      const playsIt = [current.current, ...queue.current].find(
        (item) => item != null && item.entry.revision > was.revision && item.entry.revision <= now.revision,
      );
      if (playsIt != null) playsIt.before ??= before;
      else if (now.revision > covered.current) {
        awaited.current ??= { before, revision: now.revision };
        awaited.current.revision = now.revision;
        clearTimeout(grace);
        grace = setTimeout(() => {
          awaited.current = null;
          holdPanel();
        }, HOLD_GRACE_MS);
      }
      holdPanel();
    });
    return () => {
      stop();
      clearTimeout(grace);
    };
  }, [store, holdPanel]);

  const helpers = useCallback((): StageHelpers => {
    const { ctx: names, latest: scene, hitDiceOf: sizes } = live.current;
    return {
      spawn: (event, square) => {
        if (!isMonster(event.combatant_id)) return null;
        const look = monsterLook(scene?.groups, event.group_id, sizes);
        return {
          id: event.combatant_id,
          square,
          facing: null,
          side: 'monsters',
          able: true,
          name: entityName(event.combatant_id, names),
          badge: monsterBadges(scene?.groups).get(event.combatant_id),
          hp: null,
          ...look,
        };
      },
      spellName: (spellId, reversed) => spellFormName(spellId, reversed, names),
      conditionWord: (condition) => conditionLabel(condition),
      nameOf: (id) => entityName(id, names),
      turnMargin: (id) => turnMargin(id, live.current.mine),
    };
  }, []);

  const playEntry = useCallback(
    async (entry: GameEntry, board: Board): Promise<void> => {
      const { lens: seeAll, partyIds: ids } = live.current;
      const events = viewerEvents(entry, seeAll, ids.all, ids.hidden);
      const places = viewerPlaces(entry, seeAll, ids.all, ids.hidden);
      const onShown = (count: number) => {
        const offset = opening?.entry === entry ? opening.offset : 0;
        const next = offset + (places[wholeBeats(events as AnyEvent[], count)] ?? entry.events.length);
        setTold((now) =>
          now.partial?.seq === entry.seq && now.partial.events >= next
            ? now
            : { ...now, partial: { seq: entry.seq, events: next } },
        );
      };
      const onEvent = (event: GameEvent) => {
        if (event.event_type === 'group_approached')
          setApproaches((current) => new Map(current).set(event.group_id, event.distance_feet));
        // The monsters keep acting through their hits and deaths, until a party member's turn begins.
        if (monsterActed(event)) setMonstersActing(true);
        else if (event.event_type === 'tactical_turn') setMonstersActing(false);
        // Each event is a beat, so the shell's hold lasts as long as the playback keeps moving.
        setProgress(`${entry.revision}-${++beats.current}`, false);
        trackTurn(event);
      };
      const onConfusedTurn = (turn: ConfusedTurn) => {
        setMonstersActing(false);
        useFrame.getState().startConfusedTurn(turn);
        announceTurn(confusedTurnLine(turn, live.current.ctx).text);
      };
      await stageEvents(
        board,
        events,
        helpers(),
        { onEvent, onConfusedTurn, onShown },
        confusedTurns(events, entry.confused_turns),
      );
    },
    [helpers, opening, setMonstersActing, setProgress, announceTurn],
  );

  const pump = useCallback(async (): Promise<void> => {
    if (running.current) return;
    running.current = true;
    setPlaying(true);
    try {
      for (let item = queue.current.shift(); item; item = queue.current.shift()) {
        current.current = item;
        useFrame.getState().setPlayed(null);
        holdPanel();
        const board = boardRef.current;
        try {
          if (board !== null) await playEntry(item.entry, board);
        } catch (error) {
          // The board shows the settled scene when the playback ends, so an entry that it can't play stops nothing.
          reportError(error);
        }
        keepPlayed(item.entry);
        const { seq } = item.entry;
        setTold((now) => (seq <= now.done ? now : { done: seq, partial: null }));
      }
    } finally {
      current.current = null;
      useFrame.getState().setPlayed(null);
      holdPanel();
      running.current = false;
      skipped.current = false;
      boardRef.current?.endRush();
      setMonstersActing(false);
      setPlaying(false);
      setProgress(null, false);
      if (covered.current >= (live.current.revision ?? 0)) release();
    }
  }, [boardRef, holdPanel, keepPlayed, playEntry, release, setMonstersActing, setProgress]);

  // New game entries join the queue.
  useEffect(() => {
    const newest = feed.at(-1)?.seq ?? 0;
    if (newest <= lastSeq.current) return;
    const arrived = feed.filter(
      (entry): entry is GameEntry => entry.kind === 'game' && entry.seq > lastSeq.current && plays(entry),
    );
    lastSeq.current = newest;
    if (arrived.length === 0) return;
    for (const entry of arrived) {
      // The sender's own game state can open the battle before the entry with the monsters' turns arrives. The board
      // then shows the scene after them, so it goes back to the scene before them to play them.
      const { lens: seeAll, partyIds: ids, latest: after } = live.current;
      const events = viewerEvents(entry, seeAll, ids.all, ids.hidden);
      if (entry.revision === mountRevision.current && opensWithMonstersActing(events)) {
        markOpeningPlayed(entry);
        if (after !== null)
          setHold((current) => current ?? sceneBefore(after, events, entry.hit_points_before));
      }
      const { game: newest, tactical } = store.getState();
      const { selected } = useTacticalUi.getState();
      const waited = awaited.current;
      // The game that the panel holds already, or the newest one from before the entry.
      const before =
        [waited?.before, newest === null ? null : momentOf(newest, tactical), earlier.current].find(
          (moment) => moment != null && moment.game.revision < entry.revision,
        ) ?? null;
      // The entries between that game and this one have changed who acts.
      const since = feed.flatMap((earlierEntry) =>
        before !== null &&
        earlierEntry.kind === 'game' &&
        earlierEntry.session_id === sessionId &&
        earlierEntry.revision > before.game.revision &&
        earlierEntry.seq < entry.seq
          ? viewerEvents(earlierEntry, seeAll, ids.all, ids.hidden)
          : [],
      );
      const acting = actingAfter(before?.game.view.encounter?.tactical?.acting ?? [], since);
      const passes =
        eventsPassTurn(events, selected, acting) ||
        confusedTurns(events, entry.confused_turns).length > 0 ||
        (before !== null && newest !== null && turnPasses(before.game, newest, selected));
      const holds = live.current.speed > 0 && (waited !== null || passes);
      covered.current = Math.max(covered.current, entry.revision);
      if (waited !== null && covered.current >= waited.revision) awaited.current = null;
      queue.current.push({ entry, before: holds ? caughtUp(before) : null });
    }
    setCoveredRevision(covered.current);
    holdPanel();
    if (skipped.current) boardRef.current?.rush();
    void pump();
  }, [feed, sessionId, plays, pump, holdPanel, caughtUp, boardRef, store]);

  // The entry that opened the battle plays once, when the screen mounts. The board comes a moment after the screen,
  // once its canvas is in place, so the entry waits for it.
  useEffect(() => {
    if (opening === null || openingQueued.current) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      if (boardRef.current === null) {
        timer = setTimeout(start, BOARD_WAIT_MS);
        return;
      }
      openingQueued.current = true;
      markOpeningPlayed(opening.entry);
      queue.current.push({ entry: opening.entry, before: null });
      void pump();
    };
    start();
    return () => clearTimeout(timer);
  }, [opening, pump, boardRef]);

  // A hold with nothing playing and nothing coming ends after a short wait.
  useEffect(() => {
    if (hold === null || playing) return;
    const timer = setTimeout(release, HOLD_GRACE_MS);
    return () => clearTimeout(timer);
  }, [hold, playing, revision, release]);

  const skip = useCallback(() => {
    if (!running.current) return;
    skipped.current = true;
    boardRef.current?.rush();
  }, [boardRef]);

  // The shell holds a finished battle on screen while this plays, and the action bar offers Skip.
  useEffect(() => {
    setStagePlaying(playing);
    setUiPlayback(playing, playing ? skip : null, false);
  }, [playing, skip, setStagePlaying, setUiPlayback]);
  useEffect(
    () => () => {
      setStagePlaying(false);
      setUiPlayback(false, null);
      setMonstersActing(false);
    },
    [setStagePlaying, setUiPlayback, setMonstersActing],
  );

  return { scene: shownNow ?? lastScene, approaches, playing, speed, skip, opening: opening?.entry ?? null };
}
