/**
 * The close of an encounter that ends with no battle fought after a parley, an evasion, the monsters leaving, a
 * turning, or an escape from a chase. A battle counts as fought once a round resolves in it. The encounter panel closes
 * with no summary, so the stage says once, in a polite live region, how the encounter ended. In a game with no referee, the
 * line beside the actions says it instead to the person who ended it. Focus that was in the panel moves to the scene
 * panel's title, or to the stage when the scene panel isn't shown. Every other end, such as a victory with no battle, gets
 * the summary.
 */
import type { FeedEntry } from '@bxvtt/shared/protocol';
import {
  PARTY_ESCAPES_CHASE,
  describeEvent,
  describeEvents,
  encounterAudience,
  encounterOutcomeSentence,
  extendContextWithEntryNames,
  type TextContext,
} from '@bxvtt/shared/text';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent } from 'react';
import { create } from 'zustand';
import { useEncounter, useFeed, useShownMode, useTextContext, type TableStore } from '@/app';
import { useMapFeedback } from '@/features/explore';
import { StageLiveRegion } from '@/ui';
import { showAftermath, type AftermathOptions } from './Aftermath';
import { CLOSED_QUIETLY, encounterHadBattle, entryHasBattle, isMeetingEntry } from './fight';

type GameEntry = Extract<FeedEntry, { kind: 'game' }>;

interface EncounterEndState {
  /** The feed `seq` that the encounter closed last with no summary began after, or `null`. */
  afterSeq: number | null;
  close: (afterSeq: number) => void;
  /** Forgets the last close, when the next encounter opens. */
  open: () => void;
}

const useEncounterEnd = create<EncounterEndState>((set) => ({
  afterSeq: null,
  close: (afterSeq) => set({ afterSeq }),
  open: () => set({ afterSeq: null }),
}));

/** Forgets the last encounter that closed with no summary, so its announcement never reads a later encounter. */
export function openEncounter(): void {
  useEncounterEnd.getState().open();
}

/**
 * Whether the game that an encounter or a battle was in has given way to another one, as when someone restores a save.
 * The encounter then never ended, so it has no summary and nothing to announce, and the stage shows the game as it is.
 *
 * @param store - The table store.
 * @param sessionId - The game's session while the encounter ran.
 */
export function gameGaveWay(store: TableStore, sessionId: string | null): boolean {
  return (store.getState().game?.session_id ?? null) !== sessionId;
}

/** The outcome of the encounter that `entry` ended, or `null` when it ended none. */
function endedOutcome(entry: GameEntry): string | null {
  const ended = entry.events.find((event) => event.event_type === 'encounter_ended');
  return ended?.event_type === 'encounter_ended' ? ended.outcome : null;
}

/**
 * The sentence to announce for the first encounter end after `afterSeq`, or `null` while the entry hasn't arrived.
 * An escape from a chase reads as the chase's own line, and every other end as its outcome sentence.
 */
function endSentence(feed: readonly FeedEntry[], afterSeq: number, ctx: TextContext): string | null {
  for (const entry of feed) {
    if (entry.kind !== 'game' || entry.seq <= afterSeq) continue;
    const sentence = sentenceOf(entry, ctx);
    if (sentence !== null) return sentence;
  }
  return null;
}

/** How the encounter that `entry` ended ended, `''` when it gets a summary, or `null` when the entry ended none. */
function sentenceOf(entry: GameEntry, ctx: TextContext): string | null {
  const outcome = endedOutcome(entry);
  if (outcome === null) return null;
  if (!CLOSED_QUIETLY.has(outcome)) return '';
  if (outcome === 'escaped') return PARTY_ESCAPES_CHASE;
  return encounterOutcomeSentence(outcome, encounterAudience(extendContextWithEntryNames(ctx, entry.names)));
}

/**
 * Whether the line beside the actions says all that the reader's own act did: it ended the encounter with no summary, in
 * a game with no referee. A screen reader hears the line, so the card that closes leaves the entry out. An act that did
 * more, such as a parley that changed how the creatures feel, isn't one, because the line says only the end.
 *
 * @param state - The table store's state.
 * @param entry - The entry of the act.
 */
export function lineTellsEnd(
  { table, user, feed, baseTextContext }: ReturnType<TableStore['getState']>,
  entry: GameEntry,
): boolean {
  if (table?.kind !== 'no_referee' || user === null || entry.user_id !== user.id) return false;
  const outcome = endedOutcome(entry);
  if (outcome === null || !CLOSED_QUIETLY.has(outcome)) return false;
  const lines = describeEvents(entry.events, baseTextContext, { only: 'player', messages: entry.messages });
  if (lines.some((line) => line.eventType !== 'encounter_ended')) return false;
  return !encounterHadBattle(feed.filter((each) => each.seq <= entry.seq));
}

/**
 * Calls `then` with the feed entry of the game state at `revision` once it has arrived, or with `null` when a later
 * entry arrives first. A game state can arrive before its entry.
 */
function whenEntryArrives(
  store: TableStore,
  revision: number,
  then: (entry: GameEntry | null) => void,
): void {
  const check = (): boolean => {
    const { feed, game } = store.getState();
    // The entries of a game that a restore left behind have revisions of their own.
    const entry = feed.find(
      (candidate): candidate is GameEntry =>
        candidate.kind === 'game' &&
        candidate.revision >= revision &&
        candidate.session_id === game?.session_id,
    );
    if (entry === undefined) return false;
    then(entry.revision === revision ? entry : null);
    return true;
  };
  if (check()) return;
  const stop = store.subscribe(() => {
    if (check()) stop();
  });
}

/**
 * Closes an encounter whose panel, or whose battle board, has just left the stage for exploring or the town. A battle
 * in which a round resolved, or an end that can't close quietly, such as a victory, shows the summary. Any other end,
 * including a battle broken off before a round resolved, records the close for the announcement and moves focus
 * that was inside the panel. The decision waits for the entry of the command that ended the encounter, which can
 * arrive after the game state and can hold a whole battle, as when the monsters' morale breaks as the battle begins.
 *
 * @param afterSeq - The feed `seq` the encounter began after, so the announcement reads this encounter's end.
 * @param focused - The element of the panel that has focus, or that had it last, or a parent of that element in the
 *   panel. `null` when focus is elsewhere, so it stays there.
 * @param aftermath - What the summary needs from the battle board, when the board is what closed.
 */
export function closeEncounter(
  store: TableStore,
  afterSeq: number,
  focused: HTMLElement | null,
  aftermath: AftermathOptions = {},
): void {
  const state = store.getState();
  if (encounterHadBattle(state.feed)) {
    showAftermath(store, aftermath);
    return;
  }
  const endRevision = aftermath.endRevision ?? state.game?.revision;
  if (endRevision === undefined) return;
  whenEntryArrives(store, endRevision, (entry) => {
    const outcome = entry === null ? null : endedOutcome(entry);
    if (entry === null || entryHasBattle(entry) || outcome === null || !CLOSED_QUIETLY.has(outcome)) {
      showAftermath(store, { ...aftermath, endRevision });
      return;
    }
    const { table, user, baseTextContext } = store.getState();
    // In a game with no referee the line beside the actions says what the person's own act did, and a screen reader hears
    // the line. Everyone else hears the stage.
    if (table?.kind === 'no_referee' && user !== null && entry.user_id === user.id) {
      // A thing whose trap carries the party away from calm creatures says all that it did, in order, and so the end too.
      if (entry.command_type !== 'use_feature')
        useMapFeedback.getState().say(sentenceOf(entry, baseTextContext) ?? '', 'info');
    } else useEncounterEnd.getState().close(afterSeq);
    if (focused === null) return;
    // On a phone the scene panel shows once the stage renders the mode after the encounter. Elsewhere the room heads the
    // page column, beside the stage.
    requestAnimationFrame(() => {
      // Someone who has moved to something else in the meantime, such as the map, keeps it.
      const active = document.activeElement;
      if (active !== null && active !== document.body && !focused.contains(active)) return;
      const title = [...document.querySelectorAll<HTMLElement>('[data-scene-title]')].find(
        (each) => each.closest('[hidden]') === null,
      );
      if (title !== undefined) title.focus();
      else document.querySelector<HTMLElement>('main')?.focus();
    });
  });
}

/**
 * Follows focus in a panel and in the popovers that it opens. A popover's content is outside the panel in the page, and
 * a popover that closes leaves focus on nothing until its button takes it back. An encounter can end in either moment,
 * so `document.activeElement` alone can't tell whether the panel had focus.
 *
 * @returns `onFocus` for the panel's root, and `lastFocused`, which gives the element of the panel or its popovers that
 *   had focus last, or `null` when something else has taken focus since.
 */
export function usePanelFocus(): {
  onFocus: (event: FocusEvent<HTMLElement>) => void;
  lastFocused: () => HTMLElement | null;
} {
  const last = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    // This runs before React calls `onFocus`, which React also calls for focus in a popover that the panel opened.
    const forget = () => {
      last.current = null;
    };
    document.addEventListener('focusin', forget, true);
    return () => document.removeEventListener('focusin', forget, true);
  }, []);
  const onFocus = useCallback((event: FocusEvent<HTMLElement>) => {
    last.current = event.target;
  }, []);
  const lastFocused = useCallback(() => last.current, []);
  return { onFocus, lastFocused };
}

/**
 * Announces how an encounter that closed with no battle ended, once its feed entry arrives: the outcome sentence
 * that the feed shows, such as "The party and the goblins come to terms." Renders a visually hidden live region.
 */
export function EncounterEndAnnouncer() {
  const afterSeq = useEncounterEnd((s) => s.afterSeq);
  const feed = useFeed();
  const ctx = useTextContext();
  const [shown, setShown] = useState<{ afterSeq: number | null; text: string | null }>({
    afterSeq: null,
    text: null,
  });
  // A new close clears the last announcement, so the same sentence twice is spoken twice. The sentence is set once,
  // when the entry arrives, and stays.
  if (afterSeq !== shown.afterSeq) setShown({ afterSeq, text: null });
  else if (afterSeq !== null && shown.text === null) {
    const text = endSentence(feed, afterSeq, ctx);
    if (text !== null) setShown({ afterSeq, text });
  }
  return <StageLiveRegion className="visually-hidden">{shown.text ?? ''}</StageLiveRegion>;
}

/**
 * Reads whom the party meets as an encounter begins, the author's line about them, and the journal entry that the
 * adventure adds there, once, when they arrive. The feed stays quiet when it's hidden and about the reader's own moves, so the stage reads both to
 * everyone, the person who met the creatures too. The fight's summary leaves the journal entry out, and the journal note
 * shows no entry of a fight that gets a summary. An entry that was there when the page loaded stays quiet. Renders a
 * visually hidden live region. It also gives an encounter the focus that its start takes away.
 */
export function MeetingAnnouncer() {
  useEncounterFocus();
  const feed = useFeed();
  const ctx = useTextContext();
  const met = useEncounter() !== null;
  const lastSeq = feed.at(-1)?.seq ?? 0;
  // The meeting's entry can arrive before the game that has the encounter, so its text waits for nothing.
  const [read, setRead] = useState({ seq: lastSeq, text: '', met });
  if (lastSeq > read.seq) {
    const texts = feed.flatMap((entry) =>
      entry.kind === 'game' && entry.seq > read.seq ? meetingTexts(entry, ctx) : [],
    );
    setRead({ ...read, seq: lastSeq, ...(texts.length > 0 && { text: texts.join(' ') }) });
  } else if (met !== read.met) {
    setRead({ ...read, met, ...(!met && { text: '' }) });
  }
  // Once the encounter is over, the region is empty, so nobody reads of creatures that are gone.
  return <StageLiveRegion className="visually-hidden">{read.text}</StageLiveRegion>;
}

/** What a game entry says about a meeting that it holds, or nothing. */
function meetingTexts(entry: GameEntry, ctx: TextContext): string[] {
  const started = entry.events.find((event) => event.event_type === 'encounter_started');
  if (started === undefined) return [];
  const journal = isMeetingEntry(entry)
    ? entry.events.flatMap((event) =>
        event.event_type === 'journal_entry_added' && event.visibility !== 'referee' ? [event.text] : [],
      )
    : [];
  // An event recorded before osrlib 2.38 has no line.
  const description: string | undefined = started.description;
  const line = description?.trim() ?? '';
  return [
    describeEvent(started, extendContextWithEntryNames(ctx, entry.names)).text,
    ...(line === '' ? [] : [line]),
    ...(journal.length > 0 ? [`Journal entry. ${journal.join(' ')}`] : []),
  ];
}

/**
 * Moves focus to the encounter's heading when an encounter begins, or turns into a chase, and takes away the control
 * that had focus, such as a door's button or **Flee**. Focus on anything still in the page, such as the map, stays. A
 * page that loads into an encounter leaves focus alone.
 */
function useEncounterFocus(): void {
  const mode = useShownMode();
  const chase = useEncounter()?.pursuit_gap_feet != null;
  const now = mode !== 'encounter' ? null : chase ? 'chase' : 'meeting';
  const before = useRef(now);
  useEffect(() => {
    const changed = before.current !== now;
    before.current = now;
    if (!changed || now === null) return;
    // A menu or a dialog that closes gives focus back to its button a moment later, and the button may be gone.
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active !== null && active !== document.body) return;
      document.querySelector<HTMLElement>('[data-encounter-title]')?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [now]);
}
