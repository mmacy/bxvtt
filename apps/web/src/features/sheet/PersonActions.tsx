import { describeRejectionsText } from '@bxvtt/shared/text';
import { useState } from 'react';
import { useCanSend, useGameMode, usePlayerView, useTextContext, type CompanyEntry } from '@/app';
import { Button } from '@/ui';
import { PlayerActions, RefereeLeaveInTown } from '@/features/friends';
import { DismissDialog } from '../town';
import { HandOver } from './HandOver';
import { RetireMember } from './RetireMember';

/**
 * The buttons in a sheet's header. In a game with no referee, the first ones say who plays the character and leave them in
 * town, and at a table with one, the referee leaves anyone in town. The other goes by who the person is: **Dismiss** for a retainer in town, **Hand over** for a companion, and at a
 * table with a referee, **Retire** for a player character and **Remove from party** for anyone who is dead. It draws
 * nothing for a viewer who can't use it.
 */
export function PersonActions({ person }: { person: CompanyEntry }) {
  return (
    <>
      <PlayerActions person={person} />
      <RefereeLeaveInTown person={person} />
      <MainAction person={person} />
    </>
  );
}

function MainAction({ person }: { person: CompanyEntry }) {
  if (person.dead || person.kind === 'player_character') return <RetireMember person={person} />;
  if (person.kind === 'companion') return <HandOver person={person} />;
  return <DismissRetainer person={person} />;
}

/** **Dismiss**, in town only. bxapi says why the party can't dismiss the retainer now. The sheet closes after they leave. */
function DismissRetainer({ person }: { person: CompanyEntry }) {
  const mode = useGameMode();
  const ctx = useTextContext();
  const allowed = useCanSend('dismiss_retainer', person.id).allowed;
  const rejections = usePlayerView()?.town_dismiss_rejections?.[person.id];
  const [open, setOpen] = useState(false);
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
      <DismissDialog memberId={person.id} open={open} onOpenChange={setOpen} />
    </>
  );
}
