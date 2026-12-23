import { useState } from 'react';
import { getApi, useApiAction, useIsReferee, useTableDetail, useTableStoreApi } from '@/app';
import { Button, ConfirmDialog, CopyField, toast } from '@/ui';
import styles from './lobby.module.css';

/** The invite link of a table, on this page's origin. */
export function inviteLink(inviteCode: string, origin: string = window.location.origin): string {
  return `${origin}/join/${inviteCode}`;
}

/**
 * Copies a table's invite link and confirms with a toast.
 *
 * @param inviteCode - The table's invite code.
 */
export async function copyInviteLink(inviteCode: string): Promise<void> {
  const link = inviteLink(inviteCode);
  try {
    await navigator.clipboard.writeText(link);
    toast.success('Invite link copied');
  } catch {
    toast.info('Copy the invite link', { description: link, duration: 15_000 });
  }
}

/** The invite link with a copy button. A referee can replace the link so the old one stops working. */
export function InvitePanel() {
  const table = useTableDetail();
  const referee = useIsReferee();
  const store = useTableStoreApi();
  const { run } = useApiAction();
  const [confirming, setConfirming] = useState(false);
  // The server sends the invite code to referees only.
  const inviteCode = table?.invite_code;
  if (table === null || inviteCode === undefined) return null;
  const link = inviteLink(inviteCode);

  const regenerate = async () => {
    const result = await run(() => getApi().regenerateInviteCode(table.id), {
      success: 'Invite link replaced',
      errorTitle: "Couldn't replace the invite link",
    });
    if (result.ok) store.getState().receiveTable(result.value);
  };

  return (
    <div className={styles.invite}>
      <p className={styles.note}>Anyone with this link can join.</p>
      <CopyField
        value={link}
        label="Invite link"
        copyLabel="Copy"
        onCopy={() => void copyInviteLink(inviteCode)}
      />
      {referee && (
        <>
          <Button size="sm" variant="ghost" icon="refresh" onClick={() => setConfirming(true)}>
            Replace invite link
          </Button>
          <ConfirmDialog
            open={confirming}
            onOpenChange={setConfirming}
            title="Replace invite link?"
            description="The current link stops working."
            confirmLabel="Replace invite link"
            onConfirm={regenerate}
          />
        </>
      )}
    </div>
  );
}
