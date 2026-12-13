/**
 * The close of an encounter that ends with no battle, such as after a parley, an evasion, the monsters leaving, or a
 * turning. The encounter panel closes with no summary, so the stage says once, in a polite live region, how the
 * encounter ended, and focus that was in the panel moves to the scene panel's title, or to the stage when the scene
 * panel isn't shown.
 */
import type { FeedEntry } from '@bxvtt/shared/protocol';
import {
  encounterAudience,
  encounterOutcomeSentence,
  extendContextWithEntryNames,
  type TextContext,
} from '@bxvtt/shared/text';
import { useState } from 'react';
import { create } from 'zustand';
import { useFeed, useTextContext } from '@/app';
import { StageLiveRegion } from '@/ui';

/** The outcomes of an encounter that can end with no battle, which the stage announces. */
const ANNOUNCED: ReadonlySet<string> = new Set(['parley', 'evaded', 'departed', 'turned']);

interface EncounterEndState {
  /** The feed `seq` that the encounter closed last with no battle began after, or `null`. */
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

/** Forgets the last encounter that closed with no battle, so its announcement never reads a later encounter. */
export function openEncounter(): void {
  useEncounterEnd.getState().open();
}

/**
 * The sentence to announce for the first encounter end after `afterSeq`: the outcome sentence for an outcome that
 * can follow no battle, an empty string for another outcome, or `null` while the entry hasn't arrived.
 */
function endSentence(feed: readonly FeedEntry[], afterSeq: number, ctx: TextContext): string | null {
  for (const entry of feed) {
    if (entry.kind !== 'game' || entry.seq <= afterSeq) continue;
    const ended = entry.events.find((event) => event.event_type === 'encounter_ended');
    if (ended === undefined || ended.event_type !== 'encounter_ended') continue;
    if (!ANNOUNCED.has(ended.outcome)) return '';
    const named = extendContextWithEntryNames(ctx, entry.names);
    return encounterOutcomeSentence(ended.outcome, encounterAudience(named));
  }
  return null;
}

/**
 * Records that the encounter panel closed with no battle fought, and moves focus that was inside the panel.
 *
 * @param afterSeq - The feed `seq` the encounter began after, so the announcement reads this encounter's end.
 * @param focused - The panel's root when focus is inside the panel, while the panel is still in the page, or `null`.
 */
export function closeEncounterWithoutBattle(afterSeq: number, focused: HTMLElement | null): void {
  useEncounterEnd.getState().close(afterSeq);
  if (focused === null) return;
  const stage = focused.closest('main');
  // The scene panel shows once the stage renders the mode after the encounter.
  requestAnimationFrame(() => {
    const title = stage?.querySelector<HTMLElement>('[data-scene-title]') ?? null;
    if (title !== null && title.closest('[hidden]') === null) title.focus();
    else stage?.focus();
  });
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
