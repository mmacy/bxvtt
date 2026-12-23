import { LIMITS } from '@bxvtt/shared/protocol';
import { isProblem } from '@bxvtt/shared/client';
import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  describeProblem,
  displayStringProblem,
  getApi,
  useApiAction,
  useIdentity,
  useTableDefaults,
} from '@/app';
import { Button, Card, ConfirmDialog, Field, LinkButton, TextInput } from '@/ui';
import styles from './home.module.css';

/**
 * The note that the user's new tables start with their default settings, with the link that clears it. Once the
 * default is cleared, the note goes and focus moves to `afterClear`.
 */
function DefaultSettingsNote({ afterClear }: { afterClear: RefObject<HTMLElement | null> }) {
  const { defaults, receive } = useTableDefaults();
  const { run } = useApiAction();
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      {defaults !== null && (
        <p className={styles.defaultNote}>
          The table starts with your default settings.{' '}
          <LinkButton tone="inline" onClick={() => setConfirm(true)}>
            Clear default
          </LinkButton>
        </p>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        returnFocus={afterClear}
        title="Clear your default settings?"
        description="New tables you create will start with the standard settings. Tables you already created keep theirs."
        confirmLabel="Clear default"
        tone="danger"
        onConfirm={async () => {
          const result = await run(() => getApi().clearTableDefaults(), {
            errorTitle: "Couldn't clear your default settings",
          });
          if (result.ok) receive(null);
        }}
      />
    </>
  );
}

/** The card that makes a table with a referee. A person with no name yet chooses one here, because their players see it. */
export function CreateTable() {
  const navigate = useNavigate();
  const user = useIdentity((s) => s.user);
  const createUser = useIdentity((s) => s.create);
  const updateUser = useIdentity((s) => s.update);
  const nameless = user === null || user.name === '';
  const nameInput = useRef<HTMLInputElement>(null);
  const personInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [person, setPerson] = useState('');
  const [personError, setPersonError] = useState<string | null>(null);
  const [hostKey, setHostKey] = useState('');
  const [needsKey, setNeedsKey] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The person pressed the button that this form replaces, so focus moves to its first field.
  useEffect(() => {
    (personInput.current ?? nameInput.current)?.focus();
  }, []);

  // The server says whether creating a table needs the host key, so the field shows before the first attempt.
  useEffect(() => {
    let cancelled = false;
    getApi()
      .health()
      .then(
        (health) => !cancelled && health.host_key_required === true && setNeedsKey(true),
        // A failed health check leaves the form as it is. Creating the table reports the problem.
        () => undefined,
      );
    return () => {
      cancelled = true;
    };
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    const chosen = person.trim();
    if (nameless) {
      const wrong =
        chosen === '' ? 'Enter your display name.' : displayStringProblem(chosen, LIMITS.userName);
      setPersonError(wrong);
      if (wrong !== null) {
        personInput.current?.focus();
        return;
      }
    }
    if (trimmed === '') {
      setError('Enter a table name.');
      return;
    }
    const invalid = displayStringProblem(trimmed, LIMITS.tableName);
    if (invalid !== null) {
      setError(invalid);
      return;
    }
    setBusy(true);
    setError(null);
    setKeyError(null);
    try {
      if (user === null) await createUser(chosen);
      else if (nameless) await updateUser({ name: chosen });
      const table = await getApi().createTable({
        name: trimmed,
        ...(needsKey && hostKey.trim() !== '' ? { host_key: hostKey.trim() } : {}),
      });
      navigate(`/tables/${table.id}`);
    } catch (problem) {
      if (isProblem(problem, 'host_key_required')) {
        const hadKey = needsKey && hostKey.trim() !== '';
        setNeedsKey(true);
        setKeyError(
          hadKey
            ? "That host key isn't right. Check it with the server host."
            : 'Enter the host key from the server host to create a table.',
        );
      } else if (isProblem(problem, 'forbidden')) {
        // The server's sentence names the limit and how to make room, so it stands without a generic title.
        setError(problem.problem.detail);
      } else {
        const message = describeProblem(problem);
        setError(`${message.title}. ${message.detail}`);
      }
      setBusy(false);
    }
  };

  return (
    <Card padding="lg" className={styles.sideCard}>
      <form className={styles.form} onSubmit={(event) => void submit(event)}>
        <h2 className={styles.cardTitle}>Create a table</h2>
        <p className={styles.cardLead}>
          You become the referee and get an invite link for your players in the lobby.
        </p>
        {user !== null && <DefaultSettingsNote afterClear={nameInput} />}
        {nameless && (
          <Field label="Your name" hint="Your players see this name." error={personError ?? undefined}>
            <TextInput
              ref={personInput}
              value={person}
              autoComplete="nickname"
              maxLength={LIMITS.userName}
              onChange={(event) => setPerson(event.target.value)}
            />
          </Field>
        )}
        <Field label="Table name" error={error ?? undefined}>
          <TextInput
            ref={nameInput}
            value={name}
            maxLength={LIMITS.tableName}
            placeholder="Thursday at the Drowned Bell"
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        {needsKey && (
          <Field label="Host key" error={keyError ?? undefined} hint="Ask the server host for this key.">
            <TextInput
              type="password"
              value={hostKey}
              autoComplete="off"
              autoFocus={keyError !== null}
              onChange={(event) => setHostKey(event.target.value)}
            />
          </Field>
        )}
        <Button type="submit" variant="primary" icon="plus" loading={busy}>
          Create table
        </Button>
      </form>
    </Card>
  );
}
