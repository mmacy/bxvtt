import type { Member, TableDetail } from '@bxvtt/shared/protocol';
import type { RefObject } from 'react';
import { getApi, useSeats } from '@/app';
import { useTableRequest } from '@/features/lobby/useTableRequest';
import { ConfirmDialog, type MenuEntry } from '@/ui';

/** The item of a person's menu that asks before it removes them. Only the person who started the game has it. */
export function removeItem(onSelect: () => void): MenuEntry {
  return { label: 'Remove from game', icon: 'log-out', danger: true, onSelect };
}

/** Asks before a person leaves the game for good. Their characters stay in the party with no player. */
export function RemovePersonDialog({
  table,
  member,
  onClose,
  onRemoved,
  returnFocus,
}: {
  table: TableDetail;
  /** The person, or `null` while the dialog is closed. */
  member: Pick<Member, 'user_id' | 'name'> | null;
  onClose: () => void;
  onRemoved?: () => void;
  /** Where focus goes, because the button that opened the dialog goes with the person. */
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const request = useTableRequest();
  const seats = useSeats();
  if (member === null) return null;
  const plays =
    table.phase === 'lobby'
      ? table.roster.some((entry) => entry.owner_user_id === member.user_id)
      : seats.some((seat) => seat.user_id === member.user_id);
  const { name } = member;
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Remove ${name} from the game?`}
      description={`${plays ? `${name}'s characters stay in the party, and anyone can play them. ` : ''}The current invite link stops working.`}
      confirmLabel="Remove"
      tone="danger"
      returnFocus={returnFocus}
      onConfirm={async () => {
        const result = await request(() => getApi().removeMember(table.id, member.user_id), {
          errorTitle: `Couldn't remove ${name}`,
        });
        if (result.ok) onRemoved?.();
        onClose();
      }}
    />
  );
}
