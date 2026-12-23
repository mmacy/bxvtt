import type { CharacterSummary } from '@bxvtt/shared/protocol';
import { classLabel } from '@bxvtt/shared/text';
import { useState } from 'react';
import { getApi, useApiAction, useTableDetail, useTableStoreApi } from '@/app';
import { Button, Checkbox, Dialog } from '@/ui';
import styles from './party.module.css';

/** The dialog where a person picks the characters they made earlier that join the party. */
export function StoredCharacters({
  characters,
  onClose,
}: {
  /** The person's characters that aren't in the party. */
  characters: readonly CharacterSummary[];
  onClose: () => void;
}) {
  const table = useTableDetail();
  const store = useTableStoreApi();
  const { run } = useApiAction();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  if (table === null) return null;
  const picked = characters.filter((character) => chosen.has(character.id));

  const add = async () => {
    setBusy(true);
    let refused = false;
    // One after another, so they join in the order of the list. The first refusal stops the rest.
    for (const { id, name } of picked) {
      const result = await run(() => getApi().addToRoster(table.id, id), {
        errorTitle: `Couldn't add ${name} to the party`,
      });
      refused = !result.ok;
      if (!result.ok) break;
      store.getState().receiveTable(result.value);
    }
    setBusy(false);
    if (!refused) onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Use your characters"
      description="They join as you made them."
      size="sm"
      footer={
        <Button variant="primary" loading={busy} disabled={picked.length === 0} onClick={() => void add()}>
          Add to party
        </Button>
      }
    >
      <ul className={styles.stored}>
        {characters.map((character) => (
          <li key={character.id}>
            <Checkbox
              label={character.name}
              description={`Level ${character.level} ${classLabel(character.class_id)}`}
              checked={chosen.has(character.id)}
              disabled={busy}
              onCheckedChange={(checked) => {
                const next = new Set(chosen);
                if (checked) next.add(character.id);
                else next.delete(character.id);
                setChosen(next);
              }}
            />
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
