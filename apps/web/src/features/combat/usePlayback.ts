/**
 * Plays back the game entries that arrive in the feed while a combat overlay is open: one beat at a time, at a
 * pace each viewer can read and set, with pause, step, skip, and replay. Each viewer's playback is their own and
 * never holds up the table. With reduced motion, nothing plays by itself.
 */
import { memberTest, redactForPlayers, type GameEntry } from '@bxvtt/shared/protocol';
import {
  describeGameEntry,
  entryGroupCounts,
  extendContextWithEntryNames,
  idKind,
  type EventLine,
} from '@bxvtt/shared/text';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MemberView } from '@bxvtt/shared/bxapi';
import {
  isChaseEntry,
  moveToGrid,
  useCombatStage,
  useEncounter,
  useFeed,
  useHoldStory,
  usePreferences,
  useReduceMotion,
  useRefereeLens,
  useRefereeState,
  useStoryHold,
  useTextContext,
  type PlaybackMemberState,
  type PlaybackSpeed,
} from '@/app';
import { learnMonsterGroups, snapshotBefore, useCombatMemory, type CombatSnapshot } from './memory';
import { useMemorySession } from './useSnapshots';
import {
  beatDuration,
  buildBeats,
  digestRound,
  monsterGroupsFromRound,
  roundMonsterGroups,
  trackFromView,
  trackStates,
  sightChanges,
  groupLooks,
  type AnyEvent,
  type Beat,
  type MonsterGroupLookup,
  type RoundDigest,
  type TrackState,
} from './playback';
import {
  beatLength,
  replay as replayTape,
  skip as skipTape,
  startTransport,
  stepBack as stepBackTape,
  stepForward as stepForwardTape,
  syncTransport,
  tick,
  togglePause as togglePauseTape,
  type TapeEntry,
  type TransportState,
} from './transport';

/**
 * Finds the group of a monster: from the referee state for a referee with the lens on, and otherwise from what
 * the round's declarations and events revealed, or the encounter's only group.
 */
export function useMonsterLookup(): MonsterGroupLookup {
  const sessionId = useMemorySession();
  const referee = useRefereeState();
  const encounter = useEncounter();
  const learned = useCombatMemory((s) => s.monsterGroups);
  const ctx = useTextContext();
  return useMemo(() => {
    const exact = new Map<string, string>();
    // The player view lists each group's monsters, the dead included.
    for (const group of encounter?.groups ?? []) {
      for (const monster of group.members ?? []) exact.set(monster.id, group.id);
    }
    for (const group of referee?.encounter?.groups ?? []) {
      for (const monsterId of group.monster_ids) exact.set(monsterId, group.id);
    }
    const groups = encounter?.groups ?? [];
    return (monsterId: string) => {
      const known = exact.get(monsterId) ?? learned[`${sessionId}:${monsterId}`];
      if (known) return known;
      if (groups.length === 1) return groups[0]?.id ?? null;
      const label = ctx.monsters[monsterId]?.label;
      if (label) {
        const matches = groups.filter((g) => g.label === label);
        if (matches.length === 1) return matches[0]?.id ?? null;
      }
      return null;
    };
  }, [referee, encounter, learned, sessionId, ctx]);
}

/** One beat for each line, for an entry the text layer narrates as a whole. */
function linesToBeats(lines: readonly EventLine[]): Beat[] {
  return lines.map((line, index) => ({
    index,
    events: [],
    lines: [line],
    durationMs: beatDuration([line], []),
    pops: [],
    focus: [],
    roll: null,
    referee: line.visibility === 'referee',
  }));
}

/** The group each member last declared against, from the remembered declarations. */
function declaredGroups(sessionId: string): Record<string, { target_group_id?: string | null }> {
  const memory = useCombatMemory.getState().declarations;
  const declared: Record<string, { target_group_id?: string | null }> = {};
  for (const [key, value] of Object.entries(memory)) {
    const at = key.lastIndexOf(':');
    const member = key.slice(at + 1);
    if (key.slice(0, at) === sessionId && idKind(member) === 'character')
      declared[member] = value.declaration as { target_group_id?: string | null };
  }
  return declared;
}

/**
 * The place in an entry of each event that a reader's copy of it keeps, because the copy leaves some out.
 *
 * @param events - The entry's events, as the feed has them.
 * @param kept - How many of them the reader's copy has.
 * @param isMember - Whether an ID is a party member's, as the copy was made with.
 * @param isHidden - Whether an ID is a companion's whose sheet the reader doesn't see, as the copy was made with.
 */
export function eventPlaces(
  events: GameEntry['events'],
  kept: number,
  isMember: (id: string) => boolean,
  isHidden: (id: string) => boolean,
): number[] {
  if (kept === events.length) return events.map((_, index) => index);
  return events.flatMap((event, index) =>
    redactForPlayers([event], [''], isMember, isHidden).events.length === 0 ? [] : [index],
  );
}

/**
 * How many events of the entry the story has at each beat: every event before the next beat's first. A beat that the
 * text layer narrated without its events, as in a parley, brings the whole entry.
 *
 * @param beats - The entry's beats.
 * @param events - The events the beats were built from.
 * @param sources - For each of `events`, its place in the entry as the feed has it.
 * @param total - How many events the entry has.
 */
export function storyCuts(
  beats: readonly Beat[],
  events: readonly AnyEvent[],
  sources: readonly number[],
  total: number,
): number[] {
  const placeOf = new Map(events.map((event, index) => [event, sources[index] ?? index]));
  return beats.map((_, index) => {
    const next = beats[index + 1];
    if (next === undefined) return total;
    return Math.min(total, ...next.events.map((event) => placeOf.get(event) ?? total));
  });
}

/**
 * How many of an entry's first beats come before the battle that the entry starts, or 0 when it starts none or nothing
 * happens in the battle.
 */
function beatsBeforeBattle(beats: readonly Beat[], events: readonly AnyEvent[]): number {
  const start = events.findIndex((event) => event.event_type === 'battle_started');
  if (start === -1) return 0;
  const inBattle = new Set(events.slice(start + 1));
  return Math.max(
    0,
    beats.findIndex((beat) => beat.events.some((event) => inBattle.has(event))),
  );
}

/** A played or playing entry. */
export interface PlaybackItem {
  seq: number;
  /** The game revision the entry's command produced. */
  revision: number;
  commandType: string | null;
  events: AnyEvent[];
  beats: Beat[];
  /** How many of the entry's events the story has at each beat: all of them at the last. */
  storyCuts: number[];
  /** The battlefield after each beat. */
  states: TrackState[];
  /** The battlefield before the first beat. */
  start: TrackState | null;
  /**
   * The encounter and the party as the viewer last saw them before the entry's command, or `null` when unknown. It
   * has the referee state only for a referee with the lens on.
   */
  before: Omit<CombatSnapshot, 'sessionId' | 'revision'> | null;
  digest: RoundDigest;
  /** Whether the entry has rounds of a chase outside a battle. */
  chase: boolean;
  /** Whether the entry opens a battle whose board plays the rest of it. */
  opensBattle: boolean;
  /** Whether the entry moves the fight to the grid, whose board shows the rest of it. */
  movesToGrid: boolean;
  /** The game clock, in rounds, before the entry's command ran, when the feed recorded it. */
  clockBefore: number | null;
}

export interface PlaybackView {
  /** The entry playing now, or `null`. */
  current: PlaybackItem | null;
  /** The beat on screen, or `null` when nothing is playing. */
  beat: Beat | null;
  beatIndex: number;
  /** The battlefield as the playback has it, or `null` to show the view. */
  track: TrackState | null;
  /** The last entry that finished playing, for the summary. */
  last: PlaybackItem | null;
  /** The newest `seq` that has played, been skipped, or had nothing to play, for the story. */
  done: number;
  /** Whether a beat is on screen, playing or paused. */
  playing: boolean;
  /** Whether the beat on screen stays until the viewer moves on. */
  paused: boolean;
  /**
   * Whether a beat is on screen while an entry the viewer hasn't watched to the end is still on the tape: the first
   * play of a round, including a step back inside it. A step back or a replay at rest, of entries already watched, is
   * not fresh.
   */
  fresh: boolean;
  /** Whether a beat comes before the one on screen, or before rest, for stepping back. */
  canStepBack: boolean;
  /** The viewer's playback speed. */
  speed: PlaybackSpeed;
  setSpeed: (speed: PlaybackSpeed) => void;
  togglePause: () => void;
  stepForward: () => void;
  stepBack: () => void;
  skip: () => void;
  replay: () => void;
}

/** Plays every game entry. */
export const ACCEPT_ALL = (): boolean => true;

export interface PlaybackOptions {
  /** Which game entries to play. Pass a stable function, such as `ACCEPT_ALL` or one from `useCallback`. */
  accept: (entry: GameEntry) => boolean;
  /** Plays entries already in the feed after this `seq` too. Defaults to the newest entry at mount. */
  afterSeq?: number;
  /** Shows the newest accepted entry from before `afterSeq` as the last summary, without playing it. */
  history?: boolean;
  /** The oldest `seq` the history entry may have, such as the entry that started the battle. */
  historyFrom?: number;
  /**
   * Whether each new entry stops on its first beat until the viewer plays it, from the viewer's "Start each round
   * paused" preference. Defaults to `false`, so new entries play by themselves.
   */
  pauseNew?: boolean;
  /**
   * Whether to play an entry that starts a battle up to the battle, instead of from it on. The encounter's panel passes
   * it, and the battle's board then plays the rest.
   */
  untilBattle?: boolean;
}

/**
 * Plays the accepted game entries that arrive while the component is mounted.
 *
 * @param options - Which entries to play.
 */
export function usePlayback(options: PlaybackOptions): PlaybackView {
  const feed = useFeed();
  const reduce = useReduceMotion();
  const lens = useRefereeLens();
  const ctx = useTextContext();
  const lookup = useMonsterLookup();
  // Entries already in the feed when the overlay opens are history, not news.
  const [startSeq] = useState(() => options.afterSeq ?? feed.at(-1)?.seq ?? 0);
  const [transport, setTransport] = useState<TransportState>(() => startTransport(startSeq));
  const speed = usePreferences((s) => s.playbackSpeed);
  const setPreference = usePreferences((s) => s.set);
  const accept = options.accept;
  const pauseNew = options.pauseNew ?? false;
  const untilBattle = options.untilBattle ?? false;
  const pauseRef = useRef(pauseNew);
  useEffect(() => {
    pauseRef.current = pauseNew;
  }, [pauseNew]);

  const entries = useMemo(() => {
    const games = feed.filter((entry): entry is GameEntry => entry.kind === 'game' && accept(entry));
    // The newest entry from before the overlay opened stays readable as the last summary, without playing.
    const history = games
      .filter((entry) => entry.seq <= startSeq && entry.seq >= (options.historyFrom ?? 0))
      .at(-1);
    const fresh = games.filter((entry) => entry.seq > startSeq);
    return history && options.history ? [history, ...fresh] : fresh;
  }, [feed, startSeq, accept, options.history, options.historyFrom]);

  // What the round's attacks and spells reveal about which monster is in which group.
  useEffect(() => {
    for (const { session_id: sessionId, events } of entries)
      learnMonsterGroups(sessionId, monsterGroupsFromRound(events as AnyEvent[], declaredGroups(sessionId)));
  }, [entries]);

  // The view after an entry arrives in a state frame after the entry itself, so the items read the snapshots and
  // build again when one lands: a group that came into sight then takes its conditions from that view.
  const snapshots = useCombatMemory((s) => s.snapshots);
  const items = useMemo(
    () =>
      entries.map((original): PlaybackItem => {
        // The entry's own names label each monster by its group, even after a reload or once the encounter
        // has closed. The round's attacks and spells, and those labels, place each monster's numbers on its group.
        const named = {
          ...extendContextWithEntryNames(ctx, original.names),
          command: original.command_type,
          ...(original.mode_change === undefined ? {} : { modeChange: original.mode_change }),
        };
        // A referee with the lens off reads a roll of a monster, or of a companion the referee controls, as a player
        // does: the outcome, without the numbers.
        const companions = new Set(original.names?.companions);
        const isMember = memberTest(Object.keys(named.members));
        const isHidden = (id: string) => companions.has(id);
        const entry: GameEntry = lens
          ? original
          : {
              ...original,
              ...redactForPlayers(original.events, original.messages, isMember, isHidden),
            };
        // The range board plays a fight that moves to the grid up to the battlefield.
        const whole = entry.events as AnyEvent[];
        const movesAt = moveToGrid(entry);
        const events = movesAt === null ? whole : whole.slice(0, movesAt);
        const snapshot = snapshotBefore(entry.session_id, entry.revision);
        const before = snapshot && { ...snapshot, referee: lens ? snapshot.referee : null };
        const groups = before?.encounter?.groups ?? [];
        const pairs = roundMonsterGroups(groups, events, declaredGroups(entry.session_id));
        const after =
          snapshots.find((s) => s.sessionId === entry.session_id && s.revision === entry.revision) ?? null;
        const local = (id: string) => {
          const known = pairs.get(id) ?? lookup(id);
          if (known) return known;
          const label = named.monsters[id]?.label;
          const matches = label ? groups.filter((g) => g.label === label) : [];
          return matches.length === 1 ? (matches[0]?.id ?? null) : null;
        };
        // A parley, and an entry whose events say nothing (a wait while the monsters hold back), are narrated as
        // a whole by the text layer, so the panel and the feed say the same sentence.
        const asOne = () => linesToBeats(describeGameEntry(entry, ctx, lens ? {} : { only: 'player' }));
        const built =
          // A player's copy of what the referee does with a companion has no command type, so the events say it too.
          entry.command_type === 'parley' ||
          events.some(
            ({ event_type }) => event_type === 'parley_answered' || event_type === 'parley_unanswered',
          )
            ? asOne()
            : buildBeats(events, named, {
                includeReferee: lens,
                whole,
                messages: entry.messages,
                lookup: local,
                groupCounts: entryGroupCounts(entry.names),
              });
        const told = built.length > 0 || movesAt !== null ? built : asOne();
        const first = before ? trackFromView(before.encounter, before.party, before) : null;
        // What led to a battle, such as the party walking into the room, is over before its board opens. The board
        // starts at the battle, and the story has those lines at the board's first beat.
        const lead = beatsBeforeBattle(told, events);
        const opensBattle = untilBattle && lead > 0;
        const [from, to] = opensBattle ? [0, lead] : [lead, told.length];
        const beats = told.slice(from, to).map((beat, index) => ({ ...beat, index }));
        const start =
          first === null || from === 0
            ? first
            : (trackStates(first, told.slice(0, from), local).at(-1) ?? first);
        return {
          seq: entry.seq,
          revision: entry.revision,
          commandType: entry.command_type,
          events,
          beats,
          storyCuts: storyCuts(
            told,
            events,
            eventPlaces(original.events, whole.length, isMember, isHidden),
            original.events.length,
          ).slice(from, to),
          start,
          before,
          // A command between rounds states what it changes in its events, as a round does (osrlib 2.18.0): a
          // referee's damage, a death, or a spawn with `party_ranks_changed` after it. So every entry plays its
          // events beat by beat, and nothing on the board runs ahead of the beat that changes it.
          states: start
            ? trackStates(
                start,
                beats,
                local,
                sightChanges(before?.encounter ?? null, after?.encounter ?? null),
                groupLooks(after?.encounter ?? null),
              )
            : [],
          digest: digestRound(events, local),
          chase: isChaseEntry(original),
          opensBattle,
          movesToGrid: movesAt !== null,
          clockBefore:
            feed
              .filter((e): e is GameEntry => e.kind === 'game' && e.seq < entry.seq)
              .map((e) => e.clock_rounds)
              .filter((c): c is number => typeof c === 'number')
              .at(-1) ?? null,
        };
      }),
    [entries, ctx, lens, lookup, feed, snapshots, untilBattle],
  );

  // The tape: the entries that have something to play, oldest first.
  const tape = useMemo<TapeEntry[]>(
    () =>
      items
        .filter((item) => item.beats.length > 0)
        .map((item) => ({ seq: item.seq, beats: item.beats.length })),
    [items],
  );
  const tapeRef = useRef(tape);
  useEffect(() => {
    tapeRef.current = tape;
  }, [tape]);
  // New entries start, and a paused playback moves on to the newest, in the same render that brings them.
  const state = syncTransport(transport, tape, !reduce, pauseNew);
  if (state !== transport) setTransport(state);

  const current = state.at === null ? null : (items.find((item) => item.seq === state.at?.seq) ?? null);
  const beatIndex = current !== null ? (state.at?.index ?? 0) : 0;
  const beat = current?.beats[beatIndex] ?? null;
  const last =
    [...items].reverse().find((item) => item !== current && (current === null || item.seq < current.seq)) ??
    null;
  const length = beat === null ? 0 : beatLength(beat.durationMs, speed);
  const running = current !== null && !state.paused;
  const at = state.at;

  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => setTransport((s) => tick(s, tapeRef.current, pauseRef.current)), length);
    return () => clearTimeout(timer);
    // The position is in the dependencies so each beat gets its own timer.
  }, [running, length, at?.seq, at?.index]);

  const move = useCallback((step: (s: TransportState, tape: readonly TapeEntry[]) => TransportState) => {
    setTransport((s) => step(s, tapeRef.current));
  }, []);
  const skip = useCallback(() => move(skipTape), [move]);
  const replay = useCallback(() => move((s, t) => replayTape(s, t, reduce)), [move, reduce]);
  const togglePause = useCallback(() => move((s) => togglePauseTape(s)), [move]);
  const stepForward = useCallback(() => move(stepForwardTape), [move]);
  const stepBack = useCallback(() => move(stepBackTape), [move]);
  const setSpeed = useCallback(
    (next: PlaybackSpeed) => setPreference('playbackSpeed', next),
    [setPreference],
  );

  // An entry with nothing to play is done once every entry before it is.
  const unplayed = tape.find((entry) => entry.seq > state.done)?.seq ?? Infinity;
  const done = items.reduce((seq, item) => (item.seq < unplayed ? Math.max(seq, item.seq) : seq), state.done);

  const first = tape[0];
  const canStepBack =
    tape.length > 0 && !(at !== null && first !== undefined && at.seq === first.seq && at.index === 0);
  const track =
    current !== null && current.start !== null ? (current.states[beatIndex] ?? current.start) : null;
  return {
    current,
    beat,
    beatIndex,
    track,
    last,
    done,
    playing: current !== null,
    paused: current !== null && state.paused,
    fresh: current !== null && tape.some((entry) => entry.seq > state.done),
    canStepBack,
    speed,
    setSpeed,
    togglePause,
    stepForward,
    stepBack,
    skip,
    replay,
  };
}

/**
 * Holds each entry out of the story until the board plays it, and lets the story grow with each beat. A step back
 * takes nothing back out of the story, and a replay changes nothing. An entry that opens a battle stays out of the story
 * from the battle on, until the battle's board takes over, and so does an entry that moves the fight to the grid.
 *
 * @param playback - The playback.
 * @param plays - Whether the board plays an entry, whether or not everything it needs has arrived. Pass a stable
 *   function.
 */
export function usePlaybackStory(playback: PlaybackView, plays: (entry: GameEntry) => boolean): void {
  const { current, beatIndex, done, fresh, last } = playback;
  const handsOver = last?.opensBattle === true || last?.movesToGrid === true;
  const opening = current === null && handsOver && last.seq === done ? last : null;
  const markSpoken = useStoryHold((s) => s.markSpoken);
  const seq = fresh && current !== null && current.seq > done ? current.seq : null;
  const now = seq === null ? 0 : (current?.storyCuts[beatIndex] ?? 0);
  // The furthest the story has come in the entry that plays.
  const [told, setTold] = useState<{ seq: number | null; events: number }>({ seq: null, events: 0 });
  const events = told.seq === seq ? Math.max(told.events, now) : now;
  if (told.seq !== seq || told.events !== events) setTold({ seq, events });
  const openingSeq = opening?.seq ?? null;
  const openingEvents = opening?.storyCuts.at(-1) ?? 0;
  useHoldStory(
    useMemo(
      () =>
        openingSeq === null
          ? { plays, done, partial: seq === null ? null : { seq, events } }
          : { plays, done: openingSeq - 1, partial: { seq: openingSeq, events: openingEvents } },
      [plays, done, seq, events, openingSeq, openingEvents],
    ),
  );
  useEffect(() => {
    if (seq !== null) markSpoken(seq);
  }, [seq, markSpoken]);
}

/**
 * Tells the shell about a playback: whether it runs, so the end screen and the party panel wait for it; the round
 * and clock it shows, for the top bar; and each member's hit points and conditions at the beat on screen, for the
 * party panel. It tells it before paint, so nothing beside the board shows a frame of the result. Everything clears when
 * the playback ends or the component unmounts.
 *
 * @param playback - The playback.
 * @param party - The party's sheets, for each member's maximum hit points.
 */
export function usePublishPlayback(playback: PlaybackView, party: readonly MemberView[]): void {
  const setPlaying = useCombatStage((s) => s.setPlaying);
  const setMoment = useCombatStage((s) => s.setMoment);
  const setMemberStates = useCombatStage((s) => s.setMemberStates);
  const setProgress = useCombatStage((s) => s.setProgress);
  useLayoutEffect(() => setPlaying(playback.playing), [playback.playing, setPlaying]);
  // Each beat and each pause, so the shell holds the end screen while this viewer is still watching.
  const beatKey = playback.current ? `${playback.current.seq}-${playback.beatIndex}` : null;
  useLayoutEffect(() => setProgress(beatKey, playback.paused), [beatKey, playback.paused, setProgress]);
  const round = playback.current?.digest.round ?? null;
  const clock = playback.current?.clockBefore ?? null;
  useLayoutEffect(() => {
    if (playback.playing && clock !== null) setMoment({ round, clockRounds: clock });
    else setMoment(null);
  }, [playback.playing, round, clock, setMoment]);
  const beatMembers = playback.playing ? (playback.track?.members ?? null) : null;
  useLayoutEffect(() => {
    if (beatMembers === null) {
      setMemberStates(null);
      return;
    }
    const states: Record<string, PlaybackMemberState> = {};
    for (const [id, shown] of Object.entries(beatMembers)) {
      if (shown.hp === null && !shown.companion) continue;
      states[id] = {
        hp: shown.hp ?? 0,
        maxHp: party.find((member) => member.id === id)?.max_hp ?? shown.maxHp ?? 0,
        conditions: shown.conditions,
        dead: shown.down && shown.conditions.includes('dead'),
      };
    }
    setMemberStates(states);
  }, [beatMembers, party, setMemberStates]);
  useLayoutEffect(
    () => () => {
      setPlaying(false);
      setMoment(null);
      setMemberStates(null);
    },
    [setPlaying, setMoment, setMemberStates],
  );
}
