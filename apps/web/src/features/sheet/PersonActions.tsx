import { describeRejectionsText } from '@bxvtt/shared/text';
import { useState } from 'react';
import {
  useCanSend,
  useGameMode,
  usePlayerView,
  useTableStoreApi,
  useTableUi,
  useTextContext,
  type CompanyEntry,
} from '@/app';
import { Button } from '@/ui';
import { DismissDialog } from '../town';
import { focusWhenSettled, marchingOrderHeading } from './focusAfter';
import { HandOver } from './HandOver';
import { RetireMember } from './RetireMember';

/**
 * The one button in a sheet's header, by who the person is: **Retire** for a player character, **Dismiss** for a
 * retainer in town, **Hand over** for a companion, and **Remove from party** for anyone who is dead. It draws nothing
 * for a viewer who can't use it.
 */
export function PersonActions({ person }: { person: CompanyEntry }) {
  if (person.dead || person.kind === 'player_character') return <RetireMember person={person} />;
  if (person.kind === 'companion') return <HandOver person={person} />;
  return <DismissRetainer person={person} />;
}

/**
 * **Dismiss**, in town only. bxapi says why the party can't dismiss the retainer now. After the retainer leaves, the
 * sheet closes and focus moves to the party panel's **Marching order** heading, as after a retirement.
 */
function DismissRetainer({ person }: { person: CompanyEntry }) {
  const mode = useGameMode();
  const ctx = useTextContext();
  const allowed = useCanSend('dismiss_retainer', person.id).allowed;
  const rejections = usePlayerView()?.town_dismiss_rejections?.[person.id];
  const [open, setOpen] = useState(false);
  const store = useTableStoreApi();
  // The sheet's content goes with the retainer, and the dialog still reports that it closed.
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next || store.getState().game?.view.party.some((member) => member.id === person.id)) return;
    const { sheetMemberId, closeCharacterSheet } = useTableUi.getState();
    if (sheetMemberId === person.id) closeCharacterSheet();
    focusWhenSettled(marchingOrderHeading);
  };
  if (mode !== 'town' || !allowed || rejections === undefined) return null;
  const reason =
    rejections.length === 0
      ? undefined
      : describeRejectionsText(rejections.slice(0, 1), ctx, { command: 'dismiss_retainer' });
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        disabled={reason !== undefined}
        disabledReason={reason}
        onClick={() => setOpen(true)}
      >
        Dismiss
      </Button>
      <DismissDialog memberId={person.id} open={open} onOpenChange={onOpenChange} />
    </>
  );
}
