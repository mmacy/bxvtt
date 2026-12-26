/**
 * The dialog that asks before a step that can't be undone (spec 4.5). One host shows whichever confirmation is
 * waiting, with the kit's `ConfirmDialog` and its own focus behaviour. The words follow the battle, and the dialog closes
 * when the question is over.
 */
import { useEffect, useState } from 'react';
import { ConfirmDialog } from '@/ui';
import { useBattleNow } from './battleNow';
import type { Confirmation, Draft } from './confirm';
import { useLatestTacticalView, useTacticalSlice } from './hooks';
import { usePickState } from './pick';

interface Shown {
  confirmation: Confirmation;
  words: Draft;
}

export function ConfirmHost() {
  const confirmation = usePickState((s) => s.confirmation);
  const ask = usePickState((s) => s.ask);
  const now = useBattleNow();
  const { fresh, held } = useTacticalSlice();
  const latest = useLatestTacticalView();
  // The dialog keeps its words while it closes, and for the moment in which the turns are older than the game.
  const [shown, setShown] = useState<Shown | null>(null);
  // While the board plays turns that the game took, the battle that the question was about is over.
  const over = now === null || latest === null || held;
  const kept = shown?.confirmation === confirmation ? shown?.words : undefined;
  const words =
    confirmation === null || over ? null : fresh || kept === undefined ? confirmation.words(now) : kept;
  if (
    confirmation !== null &&
    words !== null &&
    (shown?.confirmation !== confirmation || !sameWords(shown.words, words))
  )
    setShown({ confirmation, words });
  const finished = confirmation !== null && words === null;
  useEffect(() => {
    if (finished) ask(null);
  }, [finished, ask]);
  if (!shown) return null;
  return (
    <ConfirmDialog
      open={words !== null}
      onOpenChange={(open) => {
        // A confirmation that run() asked for is the next one waiting, and it stays. Only the one that closed goes.
        if (!open && usePickState.getState().confirmation === shown.confirmation) ask(null);
      }}
      title={shown.words.title}
      description={shown.words.body}
      confirmLabel={shown.words.confirm}
      onConfirm={() => {
        if (now !== null) shown.confirmation.run(now);
      }}
    />
  );
}

function sameWords(a: Draft, b: Draft): boolean {
  return a.title === b.title && a.body === b.body && a.confirm === b.confirm;
}
