/**
 * The Act tab's two forms for what happens to a party member outside the rules: hit points (`damage_member` and
 * `heal_member`) and conditions (`set_member_condition` and `clear_member_condition`). Each form reads its limits and
 * its choices from the command's schema, and bxapi decides what the command does.
 */
import { commandFieldOptionLabel, commandFieldText } from '@bxvtt/shared/text';
import { useState } from 'react';
import { useParty, type GameCommand } from '@/app';
import { Button, Checkbox, Field, NumberInput, Select } from '@/ui';
import { CommandOutcome, useRefereeCommand } from '../RefereeCommand';
import {
  enumValues,
  integerLimits,
  rangeSentence,
  SchemasGate,
  useCommandSpecs,
  type FieldSpecs,
} from '../schema/useFieldSpecs';
import { LabelledChoice, ModeSwitch } from './formParts';
import { useCommandReason } from '../useCommandReason';
import styles from './sections.module.css';

const NONE = '__none__';

/** Whether a member is dead, from the conditions the view states. */
function isDead(conditions: readonly string[]): boolean {
  return conditions.includes('dead');
}

/** The party in marching order, each named with the hit points the view states, or "dead". */
function MemberField({
  value,
  onChange,
  error,
}: {
  value: string | null;
  onChange: (value: string) => void;
  error?: string;
}) {
  const party = useParty();
  const options = party.map((member) => ({
    value: member.id,
    label: isDead(member.conditions)
      ? `${member.name}, dead`
      : `${member.name}, ${member.current_hp} of ${member.max_hp} hit points`,
  }));
  return (
    <Field label="Member" error={error}>
      <Select options={options} value={value ?? ''} placeholder="Choose a member" onValueChange={onChange} />
    </Field>
  );
}

type Mode = 'damage' | 'heal';

function HitPointsForm({ specs }: { specs: Readonly<Record<string, FieldSpecs>> }) {
  const damageFields = specs.damage_member;
  const healFields = specs.heal_member;
  const [member, setMember] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('damage');
  const [damage, setDamage] = useState<number | null>(null);
  const [element, setElement] = useState(NONE);
  const [destructive, setDestructive] = useState(false);
  const [healed, setHealed] = useState<number | null>(null);
  const kinds = enumValues(healFields?.get('healing_source'));
  const [kind, setKind] = useState<string>(() =>
    String(healFields?.get('healing_source')?.default ?? kinds[0] ?? 'magical'),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { run, busy, outcome, clear } = useRefereeCommand();
  const damageLimits = integerLimits(damageFields?.get('amount'));
  const healLimits = integerLimits(healFields?.get('amount'));
  const damageReason = useCommandReason('damage_member');
  const healReason = useCommandReason('heal_member');

  const check = (amount: number | null, limits: { min?: number; max?: number }): Record<string, string> => {
    const next: Record<string, string> = {};
    if (!member) next.member = 'Choose a member.';
    const outside =
      amount === null ||
      (limits.min !== undefined && amount < limits.min) ||
      (limits.max !== undefined && amount > limits.max);
    if (outside) next.amount = rangeSentence(limits);
    setErrors(next);
    return next;
  };

  const deal = () => {
    if (Object.keys(check(damage, damageLimits)).length > 0 || !member || damage === null) return;
    const command: GameCommand = { command_type: 'damage_member', character_id: member, amount: damage };
    if (element !== NONE) command.element = element;
    if (destructive) command.destructive = true;
    void run(command).then((ok) => {
      if (ok) setDamage(null);
    });
  };
  const heal = () => {
    if (Object.keys(check(healed, healLimits)).length > 0 || !member || healed === null) return;
    void run({
      command_type: 'heal_member',
      character_id: member,
      amount: healed,
      healing_source: kind,
    }).then((ok) => {
      if (ok) setHealed(null);
    });
  };

  return (
    <div className={styles.form}>
      <MemberField
        value={member}
        onChange={(next) => {
          setMember(next);
          setErrors({});
        }}
        error={errors.member}
      />
      <ModeSwitch<Mode>
        label="Damage or heal"
        value={mode}
        onChange={(next) => {
          setMode(next);
          setErrors({});
          clear();
        }}
        options={[
          { value: 'damage', label: 'Damage' },
          { value: 'heal', label: 'Heal' },
        ]}
      />
      {mode === 'damage' ? (
        <>
          <Field label="Damage" error={errors.amount}>
            <NumberInput
              value={damage}
              min={damageLimits.min}
              max={damageLimits.max}
              width={5}
              onChange={setDamage}
            />
          </Field>
          <Field label="Element">
            <Select
              options={[
                { value: NONE, label: 'None' },
                ...enumValues(damageFields?.get('element')).map((value) => ({
                  value,
                  label: commandFieldOptionLabel('damage_member', 'element', value),
                })),
              ]}
              value={element}
              onValueChange={setElement}
            />
          </Field>
          <Checkbox
            label="Destroys belongings"
            description={commandFieldText('damage_member', 'destructive').help}
            checked={destructive}
            onCheckedChange={setDestructive}
          />
          <div className={styles.rowActions}>
            <Button
              size="sm"
              variant="danger"
              loading={busy}
              disabled={!damageReason.available}
              disabledReason={damageReason.reason}
              onClick={deal}
            >
              Deal damage
            </Button>
          </div>
        </>
      ) : (
        <>
          <Field label="Hit points" error={errors.amount}>
            <NumberInput
              value={healed}
              min={healLimits.min}
              max={healLimits.max}
              width={5}
              onChange={setHealed}
            />
          </Field>
          <LabelledChoice
            label="Kind of healing"
            value={kind}
            onChange={setKind}
            options={kinds.map((value) => ({
              value,
              label: commandFieldOptionLabel('heal_member', 'healing_source', value),
            }))}
          />
          <div className={styles.rowActions}>
            <Button
              size="sm"
              variant="primary"
              loading={busy}
              disabled={!healReason.available}
              disabledReason={healReason.reason}
              onClick={heal}
            >
              Heal
            </Button>
          </div>
        </>
      )}
      <CommandOutcome outcome={outcome} onDismiss={clear} />
    </div>
  );
}

/** Damage or heal one member: the Act tab's "Damage or heal a member". */
export function HitPointsAction() {
  const state = useCommandSpecs('damage_member', 'heal_member');
  return <SchemasGate state={state}>{(specs) => <HitPointsForm specs={specs} />}</SchemasGate>;
}

type Change = 'set' | 'clear';
const UNTIL_CLEARED = 'until_cleared';
const ROUNDS = 'rounds';

function ConditionsForm({ specs }: { specs: Readonly<Record<string, FieldSpecs>> }) {
  const party = useParty();
  const [member, setMember] = useState<string | null>(null);
  const [change, setChange] = useState<Change>('set');
  const [condition, setCondition] = useState<string | null>(null);
  const [lasts, setLasts] = useState(UNTIL_CLEARED);
  const [rounds, setRounds] = useState<number | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { run, busy, outcome, clear } = useRefereeCommand();
  const setReason = useCommandReason('set_member_condition');
  const clearReason = useCommandReason('clear_member_condition');
  const roundLimits = integerLimits(specs.set_member_condition?.get('rounds'));
  const settable = enumValues(specs.set_member_condition?.get('condition'));
  const clearable = new Set(enumValues(specs.clear_member_condition?.get('condition')));
  const chosen = party.find((m) => m.id === member);
  // The member's own conditions, in the order the view states them, that the clear command takes.
  const held = (chosen?.conditions ?? []).filter((c) => clearable.has(c));
  const noneToClear =
    chosen !== undefined && held.length === 0 ? `${chosen.name} has no condition to clear.` : null;
  const label = (command: string, value: string) => commandFieldOptionLabel(command, 'condition', value);
  // A new choice clears the last outcome, such as a condition the engine won't set by a ruling.
  const chooseCondition = (next: string) => {
    setCondition(next);
    clear();
  };

  const send = () => {
    const next: Record<string, string> = {};
    if (!member) next.member = 'Choose a member.';
    if (!condition) next.condition = 'Choose a condition.';
    const timed = change === 'set' && lasts === ROUNDS;
    if (
      timed &&
      (rounds === null ||
        (roundLimits.min !== undefined && rounds < roundLimits.min) ||
        (roundLimits.max !== undefined && rounds > roundLimits.max))
    )
      next.rounds = rangeSentence(roundLimits);
    setErrors(next);
    if (Object.keys(next).length > 0 || !member || !condition) return;
    const command: GameCommand =
      change === 'set'
        ? { command_type: 'set_member_condition', character_id: member, condition }
        : { command_type: 'clear_member_condition', character_id: member, condition };
    if (timed && rounds !== null) command.rounds = rounds;
    void run(command).then((ok) => {
      if (ok && change === 'clear') setCondition(null);
    });
  };

  return (
    <div className={styles.form}>
      <MemberField
        value={member}
        onChange={(next) => {
          setMember(next);
          setCondition(null);
          setErrors({});
          clear();
        }}
        error={errors.member}
      />
      <ModeSwitch<Change>
        label="Set or clear"
        value={change}
        onChange={(next) => {
          setChange(next);
          setCondition(null);
          setErrors({});
          clear();
        }}
        options={[
          { value: 'set', label: 'Set condition' },
          { value: 'clear', label: 'Clear condition' },
        ]}
      />
      {change === 'set' ? (
        <>
          <Field label="Condition" error={errors.condition}>
            <Select
              options={settable.map((value) => ({ value, label: label('set_member_condition', value) }))}
              value={condition ?? ''}
              placeholder="Choose a condition"
              onValueChange={chooseCondition}
            />
          </Field>
          <LabelledChoice
            label="Lasts"
            value={lasts}
            onChange={setLasts}
            options={[
              { value: UNTIL_CLEARED, label: 'Until cleared' },
              { value: ROUNDS, label: 'Rounds' },
            ]}
          />
          {lasts === ROUNDS && (
            <Field label="Rounds" error={errors.rounds}>
              <NumberInput
                value={rounds}
                min={roundLimits.min}
                max={roundLimits.max}
                width={8}
                onChange={setRounds}
              />
            </Field>
          )}
          <div className={styles.rowActions}>
            <Button
              size="sm"
              variant="primary"
              loading={busy}
              disabled={!setReason.available}
              disabledReason={setReason.reason}
              onClick={send}
            >
              Set condition
            </Button>
          </div>
        </>
      ) : (
        <>
          <Field label="Condition" error={errors.condition}>
            <Select
              options={held.map((value) => ({ value, label: label('clear_member_condition', value) }))}
              value={condition ?? ''}
              placeholder="Choose a condition"
              disabled={chosen === undefined || noneToClear !== null}
              disabledReason={noneToClear ?? 'Choose a member first.'}
              onValueChange={chooseCondition}
            />
          </Field>
          <div className={styles.rowActions}>
            <Button
              size="sm"
              variant="primary"
              loading={busy}
              disabled={!clearReason.available || noneToClear !== null}
              disabledReason={noneToClear ?? clearReason.reason}
              onClick={send}
            >
              Clear condition
            </Button>
          </div>
        </>
      )}
      <CommandOutcome outcome={outcome} onDismiss={clear} />
    </div>
  );
}

/** Set or clear one member's condition: the Act tab's "Set or clear a condition". */
export function ConditionsAction() {
  const state = useCommandSpecs('set_member_condition', 'clear_member_condition');
  return <SchemasGate state={state}>{(specs) => <ConditionsForm specs={specs} />}</SchemasGate>;
}
