import { LIMITS, type TableDetail } from '@bxvtt/shared/protocol';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  describeProblem,
  displayStringProblem,
  getApi,
  underTitle,
  useFocusRescue,
  useIdentity,
  useTableDetail,
  useTableStoreApi,
  useTableUi,
} from '@/app';
import { copyInviteLink, inviteLink } from '@/features/lobby/InvitePanel';
import { useTableRequest } from '@/features/lobby/useTableRequest';
import { Button, ConfirmDialog, CopyField, Dialog, Field, TextInput } from '@/ui';
import styles from './friends.module.css';

/**
 * Asks for the person's name, once, before their friends see it. The server sends the invite code only to a person with
 * a name, so the form names them, reads the code, and copies the link.
 */
function NameForLink({ table }: { table: TableDetail }) {
  const store = useTableStoreApi();
  const update = useIdentity((s) => s.update);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // The person pressed the button that this form replaces, so focus moves to its field.
  useEffect(() => input.current?.focus(), []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const trimmed = name.trim();
    const invalid = trimmed === '' ? 'Enter your name.' : displayStringProblem(trimmed, LIMITS.userName);
    setError(invalid);
    if (invalid !== null) {
      input.current?.focus();
      return;
    }
    setBusy(true);
    try {
      await update({ name: trimmed });
      const named = await getApi().getTable(table.id);
      if (named.invite_code !== undefined) await copyInviteLink(named.invite_code);
      // The link takes the form's place.
      store.getState().receiveTable(named);
    } catch (problem) {
      setError(underTitle(describeProblem(problem)));
      setBusy(false);
    }
  };

  return (
    <form className={styles.nameForm} onSubmit={(event) => void submit(event)} noValidate>
      <Field label="Your name" hint="Your friends see this name." error={error ?? undefined}>
        <TextInput
          ref={input}
          value={name}
          autoComplete="nickname"
          maxLength={LIMITS.userName}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <Button type="submit" variant="secondary" icon="copy" loading={busy}>
        Copy link
      </Button>
    </form>
  );
}

/** The invite link, or the way to one for a person who has no name yet. */
export function Invite({ table }: { table: TableDetail }) {
  const request = useTableRequest();
  const [naming, setNaming] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const code = table.invite_code;
  // The name form goes once the person has a name, and focus moves to the link.
  const rescue = useFocusRescue();

  const replace = async () => {
    await request(() => getApi().regenerateInviteCode(table.id), {
      success: 'Invite link replaced',
      errorTitle: "Couldn't replace the invite link",
    });
  };

  return (
    <div ref={rescue} data-invite="" className={styles.invite}>
      <p className={styles.muted}>Anyone with this link can join.</p>
      {code !== undefined ? (
        <>
          <CopyField
            value={inviteLink(code)}
            label="Invite link"
            copyLabel="Copy link"
            onCopy={() => void copyInviteLink(code)}
          />
          <Button size="sm" variant="ghost" icon="refresh" onClick={() => setReplacing(true)}>
            Replace link
          </Button>
          <ConfirmDialog
            open={replacing}
            onOpenChange={setReplacing}
            title="Replace the invite link?"
            description="The current link stops working."
            confirmLabel="Replace link"
            onConfirm={replace}
          />
        </>
      ) : naming ? (
        <NameForLink table={table} />
      ) : (
        <Button variant="secondary" icon="copy" onClick={() => setNaming(true)}>
          Copy link
        </Button>
      )}
    </div>
  );
}

/**
 * The dialog with the invite link, on the play screen. **Invite friends** in the game menu, the button with a plus beside
 * the people, and the one in the **Friends** popover open it.
 */
export function InviteDialog() {
  const table = useTableDetail();
  const open = useTableUi((s) => s.inviteOpen);
  const setOpen = useTableUi((s) => s.setInviteOpen);
  if (table?.kind !== 'no_referee') return null;
  return (
    <Dialog stays open={open} onOpenChange={setOpen} title="Invite friends" size="sm">
      <Invite table={table} />
    </Dialog>
  );
}
