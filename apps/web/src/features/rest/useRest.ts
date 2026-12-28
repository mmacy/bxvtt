/** Sending a rest, and saying what it did. */
import { useCallback } from 'react';
import { useNoReferee, usePlayerView, useSendCommand, useTextContext } from '@/app';
import { contextAfter, outcomeText, useMapFeedback } from '@/features/explore';
import { useStoryShown } from '@/features/feed';
import { toast } from '@/ui';
import { restTime, type RestKind } from './restPreview';

/** What came of a rest or a preparation. `message` is the reason it failed, or `null` when a notice already says it. */
export type StepResult = { ok: true } | { ok: false; message: string | null };

/** What came of a rest. `outcome` is what the rest did, for a screen that doesn't show the story. */
type RestResult = { ok: true; outcome: string | null } | { ok: false; message: string | null };

/**
 * What a button that rests the party for a night says, with the length that the rest card shows: "Rest 8 hours", or "Rest
 * overnight" when the view has none.
 */
export function useNightRestLabel(): string {
  const view = usePlayerView();
  const rests = view?.rests ?? [];
  return rests.some(({ kind }) => kind === 'night') ? `Rest ${restTime(rests, 'night')}` : 'Rest overnight';
}

/** The command for a rest. A rest of one day leaves out `days`, as bxapi writes it. */
export function restCommand(kind: RestKind, days: number) {
  return { command_type: 'rest', kind, ...(kind === 'day' && days > 1 ? { days } : {}) };
}

/**
 * Sends `rest` in town.
 *
 * @returns `rest(kind, days)`, which says what came of it, and whether a command is in flight.
 */
export function useRest(): {
  rest: (kind: RestKind, days?: number) => Promise<RestResult>;
  pending: boolean;
} {
  const { send, pending } = useSendCommand();
  const ctx = useTextContext();
  const rest = useCallback(
    async (kind: RestKind, days = 1): Promise<RestResult> => {
      const result = await send(restCommand(kind, days), { display: 'inline' });
      if (result.status === 'accepted') {
        const { events, messages, game } = result.result;
        const after = contextAfter(ctx, game, 'rest');
        return { ok: true, outcome: outcomeText(events, messages, after, false) };
      }
      return { ok: false, message: result.message };
    },
    [send, ctx],
  );
  return { rest, pending };
}

/**
 * Tells the viewer what a rest did while the story, which says it too, is out of sight, as it is on a phone: in the line
 * beside the actions in a game with no referee, and in a toast at a table with one.
 */
export function useTellOutcome(): (outcome: string | null) => void {
  const noReferee = useNoReferee();
  const storyShown = useStoryShown();
  const say = useMapFeedback((s) => s.say);
  return useCallback(
    (outcome) => {
      if (outcome === null || storyShown) return;
      if (noReferee) say(outcome, 'info');
      else toast.info(outcome, { id: 'town-outcome' });
    },
    [noReferee, storyShown, say],
  );
}
