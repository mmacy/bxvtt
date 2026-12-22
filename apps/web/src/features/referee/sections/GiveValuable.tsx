/**
 * The Act tab's "Give a gem or jewellery": puts one piece in a member's pack. The value and the weight are the
 * referee's to set or to leave to the dice and the usual weight, and bxapi names and prices the rest.
 */
import { commandFieldText, commandInfo } from '@bxvtt/shared/text';
import { useState } from 'react';
import { Button, Field, NumberInput, TextInput } from '@/ui';
import { CommandOutcome, useRefereeCommand } from '../RefereeCommand';
import { unseenPackHint, useRefereeMembers } from '../members';
import { MemberPicker } from '../pickers';
import {
  integerLimits,
  rangeSentence,
  SchemasGate,
  useCommandSpecs,
  type FieldSpecs,
} from '../schema/useFieldSpecs';
import { useCommandReason } from '../useCommandReason';
import { LabelledChoice } from './formParts';
import styles from './sections.module.css';

type Kind = 'gem' | 'jewellery';
type Amount = 'roll' | 'set';

function GiveValuableForm({ specs }: { specs: Readonly<Record<string, FieldSpecs>> }) {
  const fields = specs.grant_valuable;
  const valueLimits = integerLimits(fields?.get('value_gp'));
  const weightLimits = integerLimits(fields?.get('weight_coins'));
  const nameNode = fields?.get('name')?.node;
  const maxName = nameNode?.kind === 'string' ? nameNode.maxLength : undefined;
  const [member, setMember] = useState<string | null>(null);
  const unseen = unseenPackHint(useRefereeMembers(), member);
  const [kind, setKind] = useState<Kind>('gem');
  const [name, setName] = useState('');
  const [value, setValue] = useState<Amount>('roll');
  const [gold, setGold] = useState<number | null>(null);
  const [weight, setWeight] = useState<'usual' | 'set'>('usual');
  const [coins, setCoins] = useState<number | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { run, busy, outcome, clear } = useRefereeCommand();
  const { available, reason } = useCommandReason('grant_valuable');

  const outside = (amount: number | null, limits: { min?: number; max?: number }) =>
    amount === null ||
    (limits.min !== undefined && amount < limits.min) ||
    (limits.max !== undefined && amount > limits.max);

  const submit = () => {
    const next: Record<string, string> = {};
    if (!member) next.member = 'Choose a member.';
    if (value === 'set' && outside(gold, valueLimits)) next.value = rangeSentence(valueLimits);
    if (weight === 'set' && outside(coins, weightLimits)) next.weight = rangeSentence(weightLimits);
    setErrors(next);
    if (Object.keys(next).length > 0 || !member) return;
    void run({
      command_type: 'grant_valuable',
      character_id: member,
      kind,
      name: name.trim(),
      value_gp: value === 'set' ? gold : null,
      weight_coins: weight === 'set' ? coins : null,
    }).then((ok) => {
      if (ok) setName('');
    });
  };

  return (
    <div className={styles.form}>
      <Field
        label={commandFieldText('grant_valuable', 'character_id').label}
        hint={unseen ?? undefined}
        error={errors.member}
      >
        <MemberPicker
          value={member}
          invalid={errors.member !== undefined}
          onChange={(next) => {
            setMember(next);
            setErrors({});
          }}
        />
      </Field>
      <LabelledChoice
        label="Kind"
        value={kind}
        onChange={(next) => setKind(next as Kind)}
        options={[
          { value: 'gem', label: 'Gem' },
          { value: 'jewellery', label: 'Jewellery' },
        ]}
      />
      <Field label="Name" hint="Leave it empty to name it by its kind.">
        <TextInput
          value={name}
          maxLength={maxName}
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <LabelledChoice
        label="Value"
        value={value}
        onChange={(next) => setValue(next as Amount)}
        options={[
          { value: 'roll', label: 'Roll' },
          { value: 'set', label: 'Set' },
        ]}
      />
      {value === 'set' && (
        <Field label="Value in gold pieces" hideLabel error={errors.value}>
          <NumberInput
            value={gold}
            min={valueLimits.min}
            max={valueLimits.max}
            width={8}
            onChange={setGold}
          />
        </Field>
      )}
      <LabelledChoice
        label="Weight"
        value={weight}
        onChange={(next) => setWeight(next as 'usual' | 'set')}
        options={[
          { value: 'usual', label: 'Usual' },
          { value: 'set', label: 'Set' },
        ]}
      />
      {weight === 'set' && (
        <Field label="Weight in coins" hideLabel error={errors.weight}>
          <NumberInput
            value={coins}
            min={weightLimits.min}
            max={weightLimits.max}
            width={8}
            onChange={setCoins}
          />
        </Field>
      )}
      <div className={styles.rowActions}>
        <Button
          size="sm"
          variant="primary"
          loading={busy}
          disabled={!available}
          disabledReason={reason}
          onClick={submit}
        >
          {commandInfo('grant_valuable').button}
        </Button>
      </div>
      <CommandOutcome outcome={outcome} onDismiss={clear} />
    </div>
  );
}

/** Give a gem or a piece of jewellery to one member: the Act tab's "Give a gem or jewellery". */
export function GiveValuableAction() {
  const state = useCommandSpecs('grant_valuable');
  return <SchemasGate state={state}>{(specs) => <GiveValuableForm specs={specs} />}</SchemasGate>;
}
