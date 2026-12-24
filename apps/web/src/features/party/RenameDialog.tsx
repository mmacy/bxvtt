import { LIMITS, type RosterEntry } from '@bxvtt/shared/protocol';
import { useId, useRef, useState, type FormEvent } from 'react';
import { getApi, useMyCharacters, useTableId } from '@/app';
import { useTableRequest } from '@/features/lobby';
import { characterNameProblem } from '@/features/wizard';
import { Button, Dialog, Field, TextInput } from '@/ui';

/**
 * Renames a character before the adventure begins. The page renders it only for the person who plays the character, and
 * only while it is open.
 */
export function RenameDialog({
  entry,
  onClose,
}: {
  entry: Pick<RosterEntry, 'id' | 'name' | 'ready_made'>;
  onClose: () => void;
}) {
  const tableId = useTableId();
  const request = useTableRequest();
  const { refresh } = useMyCharacters();
  // A friend's screen can't rename this character, so the title keeps the name that the dialog opened with.
  const [before] = useState(entry.name);
  const [name, setName] = useState(entry.name);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const form = useId();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const next = name.trim();
    const invalid = characterNameProblem(next);
    setError(invalid);
    if (invalid !== null) {
      input.current?.focus();
      return;
    }
    if (next === before) return onClose();
    setBusy(true);
    const result = await request(() => getApi().renameRosterEntry(tableId, entry.id, next), {
      errorTitle: `Couldn't rename ${before}`,
    });
    setBusy(false);
    if (!result.ok) return;
    if (entry.ready_made !== true) void refresh();
    onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`Rename ${before}`}
      size="sm"
      initialFocus={input}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={form} variant="primary" loading={busy}>
            Rename
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={(event) => void submit(event)} noValidate>
        <Field label="Name" error={error ?? undefined}>
          <TextInput
            ref={input}
            value={name}
            autoComplete="off"
            maxLength={LIMITS.characterName}
            onFocus={(event) => event.target.select()}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
      </form>
    </Dialog>
  );
}
