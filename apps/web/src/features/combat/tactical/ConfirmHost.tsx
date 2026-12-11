/**
 * The dialog that asks before a step that can't be undone (spec 4.5). One host shows whichever confirmation is
 * waiting, with the kit's `ConfirmDialog` and its own focus behaviour.
 */
import { useState } from 'react';
import { ConfirmDialog } from '@/ui';
import type { Confirmation } from './confirm';
import { usePickState } from './pick';

export function ConfirmHost() {
  const confirmation = usePickState((s) => s.confirmation);
  const ask = usePickState((s) => s.ask);
  // The dialog keeps its words while it closes.
  const [shown, setShown] = useState<Confirmation | null>(null);
  if (confirmation && confirmation !== shown) setShown(confirmation);
  if (!shown) return null;
  return (
    <ConfirmDialog
      open={confirmation !== null}
      onOpenChange={(open) => {
        // A confirmation that run() asked for is the next one waiting, and it stays. Only the one that closed goes.
        if (!open && usePickState.getState().confirmation === shown) ask(null);
      }}
      title={shown.title}
      description={shown.body}
      confirmLabel={shown.confirm}
      onConfirm={() => shown.run()}
    />
  );
}
