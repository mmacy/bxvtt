import { readPastedLink } from '@bxvtt/shared/client';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Card, Field, TextInput } from '@/ui';
import { holdReturnSecret } from './returnSecret';
import styles from './home.module.css';

/**
 * Where a pasted link leads: the page that joins a game, or the page that signs this browser in. A return link's secret
 * comes apart from the path, so that the address never has it.
 *
 * @param text - What the person pasted.
 * @returns The page's path, with the secret of a return link, or the sentence that says what is wrong with the text.
 */
export function linkTarget(text: string): { to: string; secret?: string } | { error: string } {
  const link = readPastedLink(text);
  switch (link.kind) {
    case 'invite':
      return { to: `/join/${encodeURIComponent(link.code)}` };
    case 'return':
      return { to: '/return', secret: link.secret };
    case 'empty':
      return { error: 'Paste an invite link or a return link.' };
    case 'unknown':
      return { error: "That isn't an invite link or a return link." };
  }
}

/** The one field that opens a link, whether it invites the person to a game or brings their games to this browser. */
export function OpenLink() {
  const navigate = useNavigate();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const target = linkTarget(value);
    if ('error' in target) {
      setError(target.error);
      return;
    }
    if (target.secret !== undefined) holdReturnSecret(target.secret);
    void navigate(target.to);
  };
  return (
    <Card padding="lg">
      <form className={styles.form} onSubmit={submit}>
        <h2 className={styles.cardTitle}>Open a link</h2>
        <Field
          label="Link"
          hint="A friend's invite link joins their game, and your return link brings your games to this browser."
          error={error ?? undefined}
          announceError
        >
          <TextInput
            value={value}
            autoComplete="off"
            onChange={(event) => {
              setValue(event.target.value);
              setError(null);
            }}
          />
        </Field>
        <Button type="submit" variant="secondary" icon="arrow-right">
          Open
        </Button>
      </form>
    </Card>
  );
}
