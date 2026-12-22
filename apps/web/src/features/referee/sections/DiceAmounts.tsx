/**
 * Amounts a ruling can roll: the fixed or roll switch and the dice field that the damage, healing, coin, and time
 * forms share, and the two forms (coins and time) whose roll is a form of its own. bxapi parses the expression, so
 * the field sends what the referee typed and bxapi's refusal shows under the form.
 */
import { commandFieldOptionLabel, commandFieldText, commandInfo } from '@bxvtt/shared/text';
import { useState } from 'react';
import { Button, Field, Select, TextInput } from '@/ui';
import { CommandOutcome, useRefereeCommand, type CommandOutcomeState } from '../RefereeCommand';
import { unseenPackHint, useRefereeMembers } from '../members';
import { MemberPicker } from '../pickers';
import { defaultText, enumValues, type FieldSpecs } from '../schema/useFieldSpecs';
import { useCommandReason } from '../useCommandReason';
import { ModeSwitch } from './formParts';
import styles from './sections.module.css';

/** Whether a ruling's amount is a number the referee enters or dice that bxapi rolls. */
export type AmountMode = 'fixed' | 'roll';

/** An example expression for the field of each form: damage and healing, coins, and time. */
export const DICE_PLACEHOLDERS = { hitPoints: '2d6', coins: '1d6x100', time: '1d4' } as const;

/** What an empty dice field says. It is the sentence that every empty text field in these forms already shows. */
export const EMPTY_DICE = 'Enter a value.';

/** What the dice field says when bxapi refuses the expression in it. */
export const DICE_REFUSED =
  "The game can't read these dice, or they roll too high. Write them as 2d6, 1d6+1, or 1d6x100.";

/**
 * Whether a form's last outcome is bxapi refusing the dice expression it sent as `field`, such as `amount_dice`.
 * bxapi decides what a valid expression is, and its problem names the field, so the form shows
 * [`DICE_REFUSED`][DICE_REFUSED] on the dice field in place of the outcome.
 */
export function diceRefused(outcome: CommandOutcomeState | null, field: string): boolean {
  return outcome?.status === 'error' && (outcome.fields ?? []).includes(field);
}

/** The switch between a fixed amount and a roll, placed before the amount. */
export function AmountModeSwitch({
  value,
  onChange,
}: {
  value: AmountMode;
  onChange: (value: AmountMode) => void;
}) {
  return (
    <ModeSwitch<AmountMode>
      label="Amount"
      value={value}
      onChange={onChange}
      options={[
        { value: 'fixed', label: 'Fixed' },
        { value: 'roll', label: 'Roll' },
      ]}
    />
  );
}

/** The field for a dice expression, such as `2d6`. */
export function DiceField({
  value,
  onChange,
  placeholder,
  error,
  announce = false,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  error?: string;
  /** Announces the error when it appears, for bxapi's refusal, which arrives while focus is on the button. */
  announce?: boolean;
}) {
  return (
    <Field label="Dice" error={error} announceError={announce}>
      <TextInput
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

/** Rolls coins for one member: dice and the kind of coin, sent as `coins_dice` and `denomination`. */
export function GrantCoinsRollForm({
  specs,
  member,
  onMemberChange,
}: {
  specs: Readonly<Record<string, FieldSpecs>>;
  /** The receiver, kept by the caller so it survives a switch to the fixed form. */
  member: string | null;
  onMemberChange: (member: string | null) => void;
}) {
  const fields = specs.grant_coins;
  const denominations = enumValues(fields?.get('denomination'));
  const [dice, setDice] = useState('');
  const [coin, setCoin] = useState<string>(
    defaultText(fields?.get('denomination')) ?? denominations[0] ?? '',
  );
  const [error, setError] = useState<string | null>(null);
  const [diceError, setDiceError] = useState<string | null>(null);
  const { run, busy, outcome, clear } = useRefereeCommand();
  const refused = diceRefused(outcome, 'coins_dice');
  const { available, reason } = useCommandReason('grant_coins');
  const unseen = unseenPackHint(useRefereeMembers(), member);
  const submit = () => {
    setError(member ? null : 'Choose a member.');
    setDiceError(dice.trim() === '' ? EMPTY_DICE : null);
    if (!member || dice.trim() === '') return;
    void run({
      command_type: 'grant_coins',
      character_id: member,
      coins_dice: dice.trim(),
      denomination: coin,
    }).then((ok) => {
      if (ok) setDice('');
    });
  };
  return (
    <div className={styles.form}>
      <Field
        label={commandFieldText('grant_coins', 'character_id').label}
        hint={unseen ?? undefined}
        error={error ?? undefined}
      >
        <MemberPicker
          value={member}
          invalid={error !== null}
          onChange={(next) => {
            onMemberChange(next);
            setError(null);
          }}
        />
      </Field>
      <DiceField
        value={dice}
        onChange={setDice}
        placeholder={DICE_PLACEHOLDERS.coins}
        error={diceError ?? (refused ? DICE_REFUSED : undefined)}
        announce={diceError === null && refused}
      />
      <Field label={commandFieldText('grant_coins', 'denomination').label}>
        <Select
          options={denominations.map((value) => ({
            value,
            label: commandFieldOptionLabel('grant_coins', 'denomination', value),
          }))}
          value={coin}
          onValueChange={setCoin}
        />
      </Field>
      <div className={styles.rowActions}>
        <Button
          size="sm"
          variant="primary"
          loading={busy}
          disabled={!available}
          disabledReason={reason}
          onClick={submit}
        >
          {commandInfo('grant_coins').button}
        </Button>
      </div>
      <CommandOutcome outcome={refused ? null : outcome} onDismiss={clear} />
    </div>
  );
}

/** Rolls how long the clock advances: dice and the unit, sent as `n_dice` and `unit`. */
export function AdvanceTimeRollForm({ specs }: { specs: Readonly<Record<string, FieldSpecs>> }) {
  const units = enumValues(specs.advance_time?.get('unit'));
  const [dice, setDice] = useState('');
  const [unit, setUnit] = useState<string | null>(defaultText(specs.advance_time?.get('unit')) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [diceError, setDiceError] = useState<string | null>(null);
  const { run, busy, outcome, clear } = useRefereeCommand();
  const refused = diceRefused(outcome, 'n_dice');
  const { available, reason } = useCommandReason('advance_time');
  const submit = () => {
    setError(unit === null ? 'Choose one.' : null);
    setDiceError(dice.trim() === '' ? EMPTY_DICE : null);
    if (unit === null || dice.trim() === '') return;
    void run({ command_type: 'advance_time', n_dice: dice.trim(), unit }).then((ok) => {
      if (ok) setDice('');
    });
  };
  return (
    <div className={styles.form}>
      <DiceField
        value={dice}
        onChange={setDice}
        placeholder={DICE_PLACEHOLDERS.time}
        error={diceError ?? (refused ? DICE_REFUSED : undefined)}
        announce={diceError === null && refused}
      />
      <Field label={commandFieldText('advance_time', 'unit').label} error={error ?? undefined}>
        <Select
          options={units.map((value) => ({
            value,
            label: commandFieldOptionLabel('advance_time', 'unit', value),
          }))}
          value={unit ?? undefined}
          placeholder="Choose one"
          onValueChange={(next) => {
            setUnit(next);
            setError(null);
          }}
        />
      </Field>
      <div className={styles.rowActions}>
        <Button
          size="sm"
          variant="primary"
          loading={busy}
          disabled={!available}
          disabledReason={reason}
          onClick={submit}
        >
          {commandInfo('advance_time').button}
        </Button>
      </div>
      <CommandOutcome outcome={refused ? null : outcome} onDismiss={clear} />
    </div>
  );
}
