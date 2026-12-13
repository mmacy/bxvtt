import { LIMITS, type UpdateTableRequest } from '@bxvtt/shared/protocol';
import { useState, type FormEvent } from 'react';
import { displayStringProblem, getApi, useApiAction, useTableDetail, useTableStoreApi } from '@/app';
import { Button, Field, RadioGroup, Select, Switch, TextInput } from '@/ui';
import { HintedSwitch } from './HintedSwitch';
import { autoResolveHint } from './rules';
import styles from './lobby.module.css';

const NO_CALLER = 'none';

/** Sends one change of the table's name or settings, and says so in a toast when the server refuses it. */
function useTableUpdate() {
  const table = useTableDetail();
  const store = useTableStoreApi();
  const { run, pending } = useApiAction();
  const tableId = table?.id ?? null;
  const update = async (body: UpdateTableRequest, success?: string) => {
    if (tableId === null) return;
    const result = await run(() => getApi().updateTable(tableId, body), {
      success,
      errorTitle: "Couldn't change the table settings",
    });
    if (result.ok) store.getState().receiveTable(result.value);
  };
  return { update, pending };
}

/** The table's name, with the button that renames the table. The referee's table settings dialog shows it. */
export function TableNameForm() {
  const table = useTableDetail();
  const { update } = useTableUpdate();
  const [name, setName] = useState(table?.name ?? '');
  const [nameError, setNameError] = useState<string | null>(null);
  if (table === null) return null;

  const rename = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed === table.name) return;
    const invalid = displayStringProblem(trimmed, LIMITS.tableName);
    setNameError(invalid);
    if (invalid === null) void update({ name: trimmed }, 'Table renamed');
  };

  return (
    <form className={styles.renameRow} onSubmit={rename}>
      <Field label="Table name" error={nameError ?? undefined} className={styles.grow}>
        <TextInput
          value={name}
          maxLength={LIMITS.tableName}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <Button
        type="submit"
        variant="secondary"
        disabled={name.trim() === '' || name.trim() === table.name}
        disabledReason={name.trim() === '' ? 'Enter a table name.' : 'Type a new name for the table first.'}
      >
        Rename
      </Button>
    </form>
  );
}

/**
 * The "Running the table" settings: who moves the party, the caller, automatic round resolution, and autosave.
 * Each change applies at once. The referee's table settings dialog shows it in the lobby and during play.
 */
export function RunningTableForm() {
  const table = useTableDetail();
  const { update, pending } = useTableUpdate();
  if (table === null) return null;
  const settings = table.settings;
  // The caller matters only while the caller moves the party, so the select keeps its value and says why it's off.
  const callerOff = settings.party_control === 'anyone';
  const callerHint = callerOff
    ? 'Applies only when the caller moves the party.'
    : table.phase === 'lobby'
      ? 'When the game starts without a caller, the player whose character leads the marching order becomes the caller.'
      : undefined;

  const callerOptions = [
    { value: NO_CALLER, label: 'No caller' },
    ...table.members.map((member) => ({ value: member.user_id, label: member.name })),
  ];

  return (
    <div className={styles.settings}>
      <fieldset className={styles.fieldset} disabled={pending}>
        <legend className={styles.legend}>Who moves the party</legend>
        <RadioGroup
          aria-label="Who moves the party"
          value={settings.party_control}
          onValueChange={(value) => {
            if (value === 'caller' || value === 'anyone') void update({ settings: { party_control: value } });
          }}
          options={[
            {
              value: 'caller',
              label: 'The caller',
              description: 'One player speaks for the party and controls movement, doors, and searches.',
            },
            {
              value: 'anyone',
              label: 'Anyone with a character',
              description: 'Every player with a character can move the party, open doors, and search.',
            },
          ]}
        />
      </fieldset>

      <Field label="Caller" hint={callerHint} disabled={callerOff}>
        <Select
          value={settings.caller_user_id ?? NO_CALLER}
          disabled={callerOff || pending}
          options={callerOptions}
          onValueChange={(value) =>
            void update({ settings: { caller_user_id: value === NO_CALLER ? null : value } })
          }
        />
      </Field>

      <HintedSwitch
        label="Resolve rounds automatically"
        description="A battle round resolves as soon as every character who can act has declared, instead of waiting for the caller or referee."
        hint={autoResolveHint(settings.ruleset)}
        checked={settings.auto_resolve}
        // The switches hold while a change is on its way.
        readOnly={pending}
        labelPosition="start"
        onCheckedChange={(checked) => void update({ settings: { auto_resolve: checked } })}
      />
      <Switch
        label="Save automatically"
        description={`The game saves when the party enters a dungeon, changes levels, encounters monsters, or returns to town, and keeps the newest ${LIMITS.autosaves}.`}
        checked={settings.autosave}
        readOnly={pending}
        labelPosition="start"
        onCheckedChange={(checked) => void update({ settings: { autosave: checked } })}
      />
    </div>
  );
}
