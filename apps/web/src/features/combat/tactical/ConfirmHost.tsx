/**
 * The dialog that asks before a step that can't be undone (spec 4.5). One host shows whichever confirmation is
 * waiting, with the kit's `ConfirmDialog` and its own focus behaviour. The words follow the battle, and the dialog closes
 * when the question is over.
 */
import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '@/ui';
import { useBattleNow } from './battleNow';
import type { Confirmation, Draft } from './confirm';
import { useLatestTacticalView, useMyCombatants, useTacticalSlice } from './hooks';
import { turnButton, usePickState } from './pick';

/**
 * How long new words show in an open dialog before its confirm button answers them, in milliseconds. A click or a key
 * that comes sooner was meant for the words before, such as the second click of a double click.
 */
export const NEW_WORDS_MS = 500;

interface Shown {
  confirmation: Confirmation;
  words: Draft;
  /** Whether the words took the place of others while the dialog was open. */
  replaced: boolean;
}

export function ConfirmHost() {
  const confirmation = usePickState((s) => s.confirmation);
  const ask = usePickState((s) => s.ask);
  const now = useBattleNow();
  const { fresh, held } = useTacticalSlice();
  const latest = useLatestTacticalView();
  const mine = useMyCombatants();
  // The dialog keeps its words while it closes, and for the moment in which the turns are older than the game.
  const [shown, setShown] = useState<Shown | null>(null);
  const [open, setOpen] = useState(false);
  const newWordsAt = useRef(-Infinity);
  useEffect(() => {
    newWordsAt.current = shown?.replaced === true ? performance.now() : -Infinity;
  }, [shown]);
  const unanswered = useRef(false);
  // While the board plays turns that the game took, the battle that the question was about is over.
  const about = confirmation?.memberIds;
  const over =
    now === null ||
    latest === null ||
    held ||
    (about !== undefined && !about.some((id) => mine.includes(id) && now.view.acting.includes(id)));
  const kept = shown?.confirmation === confirmation ? shown?.words : undefined;
  const words =
    confirmation === null || over ? null : fresh || kept === undefined ? confirmation.words(now) : kept;
  if (
    confirmation !== null &&
    words !== null &&
    (shown?.confirmation !== confirmation || !sameWords(shown.words, words))
  )
    setShown({ confirmation, words, replaced: open });
  if (open !== (words !== null)) setOpen(words !== null);
  const finished = confirmation !== null && words === null;
  useEffect(() => {
    if (finished) ask(null);
  }, [finished, ask]);
  if (!shown) return null;
  return (
    <ConfirmDialog
      open={words !== null}
      onOpenChange={(opens) => {
        const stays = unanswered.current;
        unanswered.current = false;
        // A confirmation that run() asked for is the next one waiting, and it stays. Only the one that closed goes.
        if (!opens && !stays && usePickState.getState().confirmation === shown.confirmation) ask(null);
      }}
      title={shown.words.title}
      description={shown.words.body}
      confirmLabel={shown.words.confirm}
      returnFocus={turnButton}
      onConfirm={() => {
        // The button still takes a click while the dialog of a question that is over closes.
        if (now === null || usePickState.getState().confirmation !== shown.confirmation) return;
        unanswered.current = performance.now() - newWordsAt.current < NEW_WORDS_MS;
        if (!unanswered.current) shown.confirmation.run(now);
      }}
    />
  );
}

function sameWords(a: Draft, b: Draft): boolean {
  return a.title === b.title && a.body === b.body && a.confirm === b.confirm;
}
