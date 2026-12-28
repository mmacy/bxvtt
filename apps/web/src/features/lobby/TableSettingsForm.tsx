import { LIMITS, type UpdateTableRequest } from '@bxvtt/shared/protocol';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  displayStringProblem,
  useApiAction,
  useRulesInPlay,
  useTableDetail,
  useTableStoreApi,
  useUpdateTable,
} from '@/app';
import { Field, RadioGroup, Select, Switch, TextInput } from '@/ui';
import { HintedSwitch } from './HintedSwitch';
import { autoResolveHint } from './rules';
import styles from './lobby.module.css';

const NO_CALLER = 'none';

/** Sends one change of the table's name or settings, and says so in a toast when the server refuses it. */
function useTableUpdate() {
  const table = useTableDetail();
  const store = useTableStoreApi();
  const { run, pending } = useApiAction();
  const updateTable = useUpdateTable();
  const tableId = table?.id ?? null;
  const update = async (body: UpdateTableRequest) => {
    if (tableId === null) return;
    const result = await run(() => updateTable(tableId, body), {
      errorTitle: "Couldn't change the table settings",
    });
    if (result.ok) store.getState().receiveTable(result.value);
  };
  return { update, pending };
}

/**
 * The table's name, which saves the way every other setting does: when the field loses focus, when the referee
 * presses Enter, and when the dialog closes with an edited name in the field. An invalid name shows the field's
 * error and saves nothing. The referee's table settings dialog shows it.
 */
export function TableNameForm() {
  const table = useTableDetail();
  const { update } = useTableUpdate();
  const [name, setName] = useState(table?.name ?? '');
  const [nameError, setNameError] = useState<string | null>(null);
  // The table's name when the field last matched it. When another referee renames the table, an unedited field
  // shows the new name, and an edited one keeps the edit, so the field never sends back a name nobody typed.
  const [shown, setShown] = useState(table?.name ?? '');
  // The name on its way to the server, so a blur and the dialog closing right after it don't rename the table twice.
  const sending = useRef<string | null>(null);
  const current = table?.name ?? null;
  if (current !== null && current !== shown) {
    setShown(current);
    if (name.trim() === shown) setName(current);
  }

  /** Saves the name in the field when it is valid and differs from the table's, and returns its problem if any. */
  const save = (value: string): string | null => {
    if (current === null) return null;
    const trimmed = value.trim();
    if (trimmed === current || trimmed === sending.current) return null;
    const invalid = displayStringProblem(trimmed, LIMITS.tableName);
    if (invalid !== null) return invalid;
    sending.current = trimmed;
    void update({ name: trimmed }).finally(() => {
      if (sending.current === trimmed) sending.current = null;
    });
    return null;
  };

  // The field leaves the page when the dialog closes, by X or Esc, and no blur reaches it then, so the name saves
  // as the form unmounts.
  const saveOnClose = useRef<() => void>(() => undefined);
  useEffect(() => {
    saveOnClose.current = () => {
      save(name);
    };
  });
  useEffect(() => () => saveOnClose.current(), []);

  if (table === null) return null;

  const commit = () => setNameError(save(name));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    commit();
  };

  return (
    <form onSubmit={submit}>
      <Field label="Table name" error={nameError ?? undefined}>
        <TextInput
          value={name}
          maxLength={LIMITS.tableName}
          onChange={(event) => setName(event.target.value)}
          onBlur={commit}
        />
      </Field>
    </form>
  );
}

/**
 * The "Running the table" settings: who moves the party, the caller, automatic round resolution, and autosave.
 * Each change applies at once. The referee's table settings dialog shows it in the lobby and during play.
 */
export function RunningTableForm() {
  const table = useTableDetail();
  const rulesInPlay = useRulesInPlay();
  const { update, pending } = useTableUpdate();
  if (table === null) return null;
  const settings = table.settings;
  // The switch works in the battle of the game in play, whatever the rules for the next game are.
  const play = rulesInPlay ?? settings.ruleset;
  // The caller can act for the party whoever moves it, so the select works in both modes.
  const callerHint =
    table.phase === 'lobby'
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

      <Field label="Caller" hint={callerHint}>
        <Select
          value={settings.caller_user_id ?? NO_CALLER}
          disabled={pending}
          options={callerOptions}
          onValueChange={(value) =>
            void update({ settings: { caller_user_id: value === NO_CALLER ? null : value } })
          }
        />
      </Field>

      <HintedSwitch
        label="Resolve rounds automatically"
        description="A battle round resolves as soon as every character who can act has declared."
        hint={autoResolveHint(play)}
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
