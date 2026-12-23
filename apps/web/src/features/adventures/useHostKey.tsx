import { isProblem } from '@bxvtt/shared/client';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button, Dialog, Field, TextInput } from '@/ui';
import { keepHostKey, keyAccepted, needsHostKey, readHostKey } from './hostKey';
import styles from './adventures.module.css';

/** What a server with a host key asks for it before. */
export type KeyedAct = 'start_game' | 'add_adventure' | 'roll_dungeon';

const TITLE: Record<KeyedAct, string> = {
  start_game: 'Starting a game here needs the host key',
  add_adventure: 'Adding an adventure here needs the host key',
  roll_dungeon: 'Rolling a dungeon here needs the host key',
};
const HINT: Record<KeyedAct, string> = {
  start_game: 'Enter the host key from the server host to start a game.',
  add_adventure: 'Enter the host key from the server host to add an adventure.',
  roll_dungeon: 'Enter the host key from the server host to roll a dungeon.',
};
/** The action's own button, which the dialog repeats. */
const BUTTON: Record<KeyedAct, string> = {
  start_game: 'Play',
  add_adventure: 'Add an adventure',
  roll_dungeon: 'Roll',
};
const WRONG = "That host key isn't right. Check it with the server host.";

interface Ask {
  act: KeyedAct;
  /** Why the last key didn't work, or `undefined` on the first ask. */
  error?: string;
  answer: (key: string | null) => void;
}

/** The field for the host key, in a dialog of its own. */
function HostKeyDialog({ ask, busy }: { ask: Ask; busy: boolean }) {
  const [value, setValue] = useState('');
  const [empty, setEmpty] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const formId = 'host-key-form';
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const key = value.trim();
    setEmpty(key === '');
    if (key === '') input.current?.focus();
    else ask.answer(key);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && ask.answer(null)}
      size="sm"
      title={TITLE[ask.act]}
      initialFocus={input}
      footer={
        <>
          <Button variant="ghost" onClick={() => ask.answer(null)}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={busy}>
            {BUTTON[ask.act]}
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.form} onSubmit={submit}>
        <Field
          label="Host key"
          hint={HINT[ask.act]}
          error={empty ? HINT[ask.act] : busy ? undefined : ask.error}
          announceError
        >
          <TextInput
            ref={input}
            type="password"
            value={value}
            autoComplete="off"
            onChange={(event) => {
              setValue(event.target.value);
              setEmpty(false);
            }}
          />
        </Field>
      </form>
    </Dialog>
  );
}

/**
 * Sends a request that a server with a host key accepts only with the key. The person enters the key once in each browser,
 * and again when the server's key has changed.
 *
 * ```tsx
 * const { withHostKey, hostKeyDialog } = useHostKey();
 * const table = await withHostKey('start_game', (key) => getApi().createTable({ ...body, host_key: key }));
 * ```
 *
 * @returns `withHostKey`, which answers `null` when the person closes the dialog and throws any other refusal, and
 * `hostKeyDialog` to render.
 */
export function useHostKey(): {
  withHostKey: <T>(act: KeyedAct, request: (key: string | undefined) => Promise<T>) => Promise<T | null>;
  hostKeyDialog: ReactNode;
} {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const waiting = useRef<Ask | null>(null);
  // Leaving the page answers for the person, so the request that waits for the key ends.
  useEffect(() => () => waiting.current?.answer(null), []);

  const askFor = (act: KeyedAct, error?: string) =>
    new Promise<string | null>((resolve) => {
      const next: Ask = { act, error, answer: resolve };
      waiting.current = next;
      setBusy(false);
      setAsk(next);
    });
  const close = () => {
    waiting.current = null;
    setBusy(false);
    setAsk(null);
  };

  const withHostKey = async <T,>(
    act: KeyedAct,
    request: (key: string | undefined) => Promise<T>,
  ): Promise<T | null> => {
    let key = readHostKey();
    let error: string | undefined;
    let needed = await needsHostKey();
    try {
      for (;;) {
        if (needed) {
          key = await askFor(act, error);
          if (key === null) return null;
          setBusy(true);
        }
        try {
          const value = await request(key ?? undefined);
          if (key !== null) keepHostKey(key);
          return value;
        } catch (problem) {
          if (key !== null && keyAccepted(problem)) keepHostKey(key);
          if (!isProblem(problem, 'host_key_required')) throw problem;
          error = key === null ? undefined : WRONG;
          keepHostKey(null);
          needed = true;
        }
      }
    } finally {
      close();
    }
  };

  return {
    withHostKey,
    hostKeyDialog: ask === null ? null : <HostKeyDialog ask={ask} busy={busy} />,
  };
}
