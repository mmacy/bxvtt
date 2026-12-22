/**
 * Amounts a ruling can roll: the fixed or roll switch and the dice field that the damage, healing, coin, and time
 * forms share, and the two forms (coins and time) whose roll is a form of its own. bxapi parses the expression, so
 * the field sends what the referee typed and shows what bxapi says is wrong with it.
 */
import { commandFieldOptionLabel, commandFieldText, commandInfo } from '@bxvtt/shared/text';
import { useState } from 'react';
import { Button, Field, Select, TextInput } from '@/ui';
import { CommandOutcome, diceErrorOf, useRefereeCommand } from '../RefereeCommand';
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
  refusal,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  /** What the form finds wrong before it sends the dice. */
  error?: string | null;
  /** What bxapi says is wrong with the dice. It arrives while focus is on the button, so it's announced. */
  refusal: string | null;
}) {
  return (
    <Field label="Dice" error={error ?? refusal} announceError={(error ?? null) === null && refusal !== null}>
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
  const refusal = diceErrorOf(outcome, 'coins_dice');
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
        onChange={(next) => {
          setDice(next);
          if (refusal !== null) clear();
        }}
        placeholder={DICE_PLACEHOLDERS.coins}
        error={diceError}
        refusal={refusal}
      />
      <Field label={commandFieldText('grant_coins', 'denomination').label}>
        <Select
          options={denominations.map((value) => ({
            value,
            label: commandFieldOptionLabel('grant_coins', 'denomination', value),
          }))}
          value={coin}
          onValueChange={(next) => {
            // The most that the dice can roll depends on the coin.
            setCoin(next);
            if (refusal !== null) clear();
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
          {commandInfo('grant_coins').button}
        </Button>
      </div>
      <CommandOutcome outcome={refusal === null ? outcome : null} onDismiss={clear} />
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
  const refusal = diceErrorOf(outcome, 'n_dice');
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
        onChange={(next) => {
          setDice(next);
          if (refusal !== null) clear();
        }}
        placeholder={DICE_PLACEHOLDERS.time}
        error={diceError}
        refusal={refusal}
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
            // The most that the dice can roll depends on the unit.
            setUnit(next);
            setError(null);
            if (refusal !== null) clear();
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
      <CommandOutcome outcome={refusal === null ? outcome : null} onDismiss={clear} />
    </div>
  );
}
