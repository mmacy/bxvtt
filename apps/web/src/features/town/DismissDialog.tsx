/** The dialog that lets a retainer go. The town's list of employers and the retainer's sheet both open it. */
import type { MemberView } from '@bxvtt/shared/bxapi';
import { formatCopper, possessive } from '@bxvtt/shared/text';
import { useEffect, type RefObject } from 'react';
import { usePartyMember, usePlayerView, useSendCommand } from '@/app';
import { ConfirmDialog } from '@/ui';

/** What a retainer takes and leaves in every case but one. Someone turned to stone keeps everything. */
const GEAR = 'They keep their own gear, and the party keeps any coins, treasure, and magic items they carry.';

/** The lowest `reputation` that bxapi gives an employer. A debt left unpaid doesn't change it further. */
const WORST_REPUTATION = -2;

/**
 * What happens when the party dismisses a retainer: whether they're paid, what it does to the employer's reputation,
 * and who keeps what.
 *
 * @param retainer - The retainer.
 * @param employer - The player character they work for, or `null` when the employer isn't in the party.
 * @param fundsCp - The party's coin in copper pieces, from `PlayerView.town_settle_funds_cp`.
 */
export function dismissalText(
  retainer: Pick<MemberView, 'conditions' | 'retainer'>,
  employer: Pick<MemberView, 'name' | 'reputation'> | null,
  fundsCp: number,
): string {
  if (retainer.conditions.includes('petrified'))
    return "They're turned to stone. The party leaves them behind with everything they carry.";
  const owed = retainer.retainer?.owed_cp ?? 0;
  if (owed === 0) return `They leave the party for good. ${GEAR}`;
  if (fundsCp >= owed)
    return `The party pays the ${formatCopper(owed)} it owes them, and they leave for good. ${GEAR}`;
  const pays =
    fundsCp === 0
      ? `The party can't pay the ${formatCopper(owed)} it owes them`
      : `The party can pay only ${formatCopper(fundsCp)} of the ${formatCopper(owed)} it owes them`;
  const lowered =
    employer !== null && (employer.reputation ?? 0) > WORST_REPUTATION
      ? `, so ${possessive(employer.name)} reputation as an employer gets worse`
      : '';
  return `${pays}${lowered}. ${GEAR}`;
}

export interface DismissDialogProps {
  /** The retainer, such as `character-0005`. */
  memberId: string;
  open: boolean;
  /** Called with `false` when the dialog closes, whether or not the retainer was dismissed. */
  onOpenChange: (open: boolean) => void;
  /** Takes focus when the retainer is gone and the button that opened the dialog went with them. */
  returnFocus?: RefObject<HTMLElement | null>;
}

/**
 * Asks before the party dismisses a retainer, and sends `dismiss_retainer`. It says what the party pays and who keeps
 * what. A refusal shows as a toast.
 *
 * Open it only in town, for someone who may give the retainer's orders, while the retainer's entry in
 * `PlayerView.town_dismiss_rejections` is an empty list.
 */
export function DismissDialog({ memberId, open, onOpenChange, returnFocus }: DismissDialogProps) {
  const view = usePlayerView();
  const member = usePartyMember(memberId);
  const employer = usePartyMember(member?.retainer?.employer_id);
  const { send } = useSendCommand();
  const gone = member?.retainer == null;

  // Someone else can dismiss the retainer while the question is open.
  useEffect(() => {
    if (open && gone) onOpenChange(false);
  }, [open, gone, onOpenChange]);

  if (gone) return null;
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Dismiss ${member.name}?`}
      description={dismissalText(member, employer, view?.town_settle_funds_cp ?? 0)}
      confirmLabel="Dismiss"
      tone="danger"
      onConfirm={async () => {
        await send({ command_type: 'dismiss_retainer', member_id: memberId });
      }}
      {...(returnFocus === undefined ? {} : { returnFocus })}
    />
  );
}
