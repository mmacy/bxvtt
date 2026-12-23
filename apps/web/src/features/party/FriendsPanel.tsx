import { LIMITS, type Member, type TableDetail } from '@bxvtt/shared/protocol';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  describeProblem,
  displayStringProblem,
  getApi,
  underTitle,
  useFocusRescue,
  useIdentity,
  useTableStoreApi,
  useTableUser,
} from '@/app';
import { copyInviteLink, inviteLink, useTableRequest } from '@/features/lobby';
import {
  Avatar,
  Button,
  ConfirmDialog,
  CopyField,
  DropdownMenu,
  Field,
  IconButton,
  Panel,
  TextInput,
} from '@/ui';
import { characterLine } from './party';
import styles from './party.module.css';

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
      if (named.invite_code !== undefined) await copyInviteLink(named.invite_code, null);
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
function Invite({ table }: { table: TableDetail }) {
  const request = useTableRequest();
  const [naming, setNaming] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const code = table.invite_code;
  // The name form goes once the person has a name, and focus moves to the link.
  const rescue = useFocusRescue();

  const replace = async () => {
    // strings-ui.md has no notice for a replaced link. The new link in the field is what the person sees.
    await request(() => getApi().regenerateInviteCode(table.id), {
      errorTitle: "Couldn't replace invite link",
    });
  };

  return (
    <div ref={rescue} data-invite="" className={styles.invite}>
      <p className={styles.muted}>Anyone with this link can join, now or at any point in the game.</p>
      {code !== undefined ? (
        <>
          <CopyField
            value={inviteLink(code)}
            label="Invite link"
            copyLabel="Copy link"
            onCopy={() => void copyInviteLink(code, null)}
          />
          <Button size="sm" variant="ghost" icon="refresh" onClick={() => setReplacing(true)}>
            Replace link
          </Button>
          <ConfirmDialog
            open={replacing}
            onOpenChange={setReplacing}
            title="Replace the invite link?"
            description="The current link stops working. Everyone already in the game stays in it."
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

/** The people in the game with what each has in the party, and the invite link. A person alone sees only the link. */
export function FriendsPanel({ table }: { table: TableDetail }) {
  const me = useTableUser()?.id ?? null;
  const request = useTableRequest();
  const [removing, setRemoving] = useState<Member | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  /** Where focus goes when the question closes. The button that opened it goes with the person who was removed. */
  const afterRemoval = useRef<HTMLElement | null>(null);
  const friends = table.members.length > 1;
  const starter = me !== null && table.created_by === me;

  const remove = async (member: Member) => {
    const result = await request(() => getApi().removeMember(table.id, member.user_id), {
      success: `You removed ${member.name}.`,
      errorTitle: `Couldn't remove ${member.name}`,
    });
    if (result.ok)
      afterRemoval.current = panel.current?.querySelector<HTMLElement>('[data-invite] button') ?? null;
  };

  return (
    <Panel title={friends ? 'Friends' : 'Invite friends'}>
      <div ref={panel} className={styles.friends}>
        {friends && (
          <ul className={styles.people}>
            {table.members.map((member) => (
              <li key={member.user_id} className={styles.person}>
                <Avatar name={member.name} color={member.color} size="sm" decorative />
                <div className={styles.grow}>
                  <p className={styles.personName}>
                    {member.name}
                    {member.user_id === me && <span className={styles.muted}> (you)</span>}
                  </p>
                  <p className={styles.muted}>{characterLine(table.roster, member.user_id)}</p>
                </div>
                {starter && member.user_id !== me && (
                  <DropdownMenu
                    align="end"
                    trigger={
                      <IconButton
                        icon="more"
                        label={`More actions for ${member.name}`}
                        variant="ghost"
                        size="sm"
                      />
                    }
                    items={[
                      {
                        label: 'Remove from game',
                        icon: 'log-out',
                        danger: true,
                        onSelect: () => setRemoving(member),
                      },
                    ]}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        <Invite table={table} />
      </div>
      {removing !== null && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setRemoving(null)}
          title={`Remove ${removing.name} from the game?`}
          description={`${removing.name}'s characters stay in the party, and anyone can play them. The invite link is replaced, so the old one stops working.`}
          confirmLabel="Remove"
          tone="danger"
          returnFocus={afterRemoval}
          onConfirm={async () => {
            await remove(removing);
            setRemoving(null);
          }}
        />
      )}
    </Panel>
  );
}
