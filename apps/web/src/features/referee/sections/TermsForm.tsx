/**
 * The form that sets a retainer's terms, and that makes a companion a retainer. Both send `set_retainer`, with only the
 * fields the referee changed, so bxapi keeps the rest or gives a new retainer its usual terms.
 */
import { commandInfo } from '@bxvtt/shared/text';
import { useEffect, useId, useRef, useState } from 'react';
import { useCompany, type GameCommand } from '@/app';
import { Button, Field, NumberInput, Select, Switch } from '@/ui';
import type { RetainerRecord } from '../model/adventure';
import {
  integerLimits,
  rangeSentence,
  SchemasGate,
  useCommandSpecs,
  type FieldSpecs,
} from '../schema/useFieldSpecs';
import { useCommandReason } from '../useCommandReason';
import people from './People.module.css';
import styles from './sections.module.css';

/** An amount as the form shows it: whole gold pieces and the silver pieces above them. */
interface Coins {
  gp: number | null;
  sp: number | null;
}

const SP_PER_GP = 10;
const CP_PER_SP = 10;
const CP_PER_GP = SP_PER_GP * CP_PER_SP;

function coinsOf(cp: number | undefined): Coins {
  if (cp === undefined) return { gp: null, sp: null };
  return { gp: Math.floor(cp / CP_PER_GP), sp: Math.floor((cp % CP_PER_GP) / CP_PER_SP) };
}

function same(a: Coins, b: Coins): boolean {
  return a.gp === b.gp && a.sp === b.sp;
}

function copper({ gp, sp }: Coins): number {
  return (gp ?? 0) * CP_PER_GP + (sp ?? 0) * CP_PER_SP;
}

/** An amount in gold and silver pieces under one label. */
function CoinsField({
  label,
  value,
  maxCp,
  onChange,
}: {
  label: string;
  value: Coins;
  maxCp: number | undefined;
  onChange: (value: Coins) => void;
}) {
  const labelId = useId();
  return (
    <div role="group" aria-labelledby={labelId} className={people.coins}>
      <span id={labelId} className={people.label}>
        {label}
      </span>
      <div className={people.coinInputs}>
        <span className={people.unitInput}>
          <NumberInput
            aria-label={`${label}, gold pieces`}
            value={value.gp}
            min={0}
            max={maxCp === undefined ? undefined : Math.floor(maxCp / CP_PER_GP)}
            width={5}
            onChange={(gp) => onChange({ ...value, gp })}
          />
          <span aria-hidden="true">gp</span>
        </span>
        <span className={people.unitInput}>
          <NumberInput
            aria-label={`${label}, silver pieces`}
            value={value.sp}
            min={0}
            max={SP_PER_GP - 1}
            width={2}
            onChange={(sp) => onChange({ ...value, sp })}
          />
          <span aria-hidden="true">sp</span>
        </span>
      </div>
    </div>
  );
}

/** A share as a percentage. */
function PercentField({
  label,
  value,
  limits,
  error,
  onChange,
}: {
  label: string;
  value: number | null;
  limits: { min?: number; max?: number };
  error: string | undefined;
  onChange: (value: number | null) => void;
}) {
  return (
    <Field label={label} error={error}>
      <span className={people.unitInput}>
        <NumberInput value={value} min={limits.min} max={limits.max} onChange={onChange} />
        <span>%</span>
      </span>
    </Field>
  );
}

export interface TermsFormProps {
  memberId: string;
  /** The retainer's record, or `null` to make the person a retainer. */
  record: RetainerRecord | null;
  inEncounter: boolean;
  busy: boolean;
  /** Sends the command. The form stays open while bxapi refuses it. */
  onSend: (command: GameCommand) => void;
  onCancel: () => void;
}

function Terms({
  specs,
  memberId,
  record,
  inEncounter,
  busy,
  onSend,
  onCancel,
}: TermsFormProps & { specs: FieldSpecs | undefined }) {
  const company = useCompany();
  const { available, reason } = useCommandReason('set_retainer');
  const [employer, setEmployer] = useState<string | null>(record?.employer_id ?? null);
  const [loyalty, setLoyalty] = useState<number | null>(record?.loyalty ?? null);
  const [wage, setWage] = useState<Coins>(coinsOf(record?.wage_cp_per_day));
  const [treasure, setTreasure] = useState<number | null>(record?.treasure_share_pct ?? null);
  const [xp, setXp] = useState<number | null>(record?.xp_share_pct ?? null);
  const [owed, setOwed] = useState<Coins>(coinsOf(record?.owed_cp ?? (record ? 0 : undefined)));
  const [deserting, setDeserting] = useState(record?.deserting ?? false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const form = useRef<HTMLDivElement>(null);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus();
  }, []);

  const characters = company.filter((person) => person.kind === 'player_character');
  const employers = [
    ...characters
      .filter((person) => !person.dead)
      .map((person) => ({ value: person.id, label: person.name })),
    ...characters
      .filter((person) => person.dead)
      .map((person) => ({ value: person.id, label: `${person.name}, dead` })),
  ];

  const changes: Omit<GameCommand, 'command_type'> = {};
  if (employer !== null && employer !== record?.employer_id) changes.employer_id = employer;
  if (loyalty !== null && loyalty !== record?.loyalty) changes.loyalty = loyalty;
  if (!same(wage, coinsOf(record?.wage_cp_per_day))) changes.wage_cp_per_day = copper(wage);
  if (treasure !== null && treasure !== record?.treasure_share_pct) changes.treasure_share_pct = treasure;
  if (xp !== null && xp !== record?.xp_share_pct) changes.xp_share_pct = xp;
  if (!same(owed, coinsOf(record?.owed_cp ?? (record ? 0 : undefined)))) changes.owed_cp = copper(owed);
  if (record !== null && deserting !== (record.deserting ?? false)) changes.deserting = deserting;

  // A retainer's own number can't be empty. For a new retainer, an empty number leaves the choice to bxapi.
  const emptied = record !== null && (loyalty === null || treasure === null || xp === null);
  const unchanged = record !== null && !emptied && Object.keys(changes).length === 0;

  const submit = () => {
    const next: Record<string, string> = {};
    if (employer === null) next.employer = 'Choose one.';
    if (record !== null) {
      if (loyalty === null) next.loyalty = rangeSentence(integerLimits(specs?.get('loyalty')));
      if (treasure === null) next.treasure = rangeSentence(integerLimits(specs?.get('treasure_share_pct')));
      if (xp === null) next.xp = rangeSentence(integerLimits(specs?.get('xp_share_pct')));
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    onSend({ command_type: 'set_retainer', member_id: memberId, ...changes });
  };

  return (
    <div
      ref={form}
      className={styles.form}
      onKeyDown={(event) => {
        // An open list closes on Escape itself, and has handled the event by then.
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
    >
      <Field label="Employer" error={errors.employer}>
        <Select
          options={employers}
          value={employer ?? ''}
          placeholder="Choose a character"
          onValueChange={setEmployer}
        />
      </Field>
      <Field label="Loyalty" error={errors.loyalty}>
        <NumberInput value={loyalty} {...integerLimits(specs?.get('loyalty'))} onChange={setLoyalty} />
      </Field>
      <CoinsField
        label="Wage a day"
        value={wage}
        maxCp={integerLimits(specs?.get('wage_cp_per_day')).max}
        onChange={setWage}
      />
      <div className={people.two}>
        <PercentField
          label="Treasure share"
          value={treasure}
          limits={integerLimits(specs?.get('treasure_share_pct'))}
          error={errors.treasure}
          onChange={setTreasure}
        />
        <PercentField
          label="Experience share"
          value={xp}
          limits={integerLimits(specs?.get('xp_share_pct'))}
          error={errors.xp}
          onChange={setXp}
        />
      </div>
      <CoinsField
        label="Owed"
        value={owed}
        maxCp={integerLimits(specs?.get('owed_cp')).max}
        onChange={setOwed}
      />
      {record !== null && (
        <Switch
          label="Deserting"
          description={
            inEncounter
              ? 'They can only flee, and they leave the party when the encounter ends.'
              : 'They leave the party as soon as you set the terms.'
          }
          checked={deserting}
          onCheckedChange={setDeserting}
        />
      )}
      <div className={styles.rowActions}>
        <Button
          size="sm"
          variant="primary"
          loading={busy}
          disabled={!available || unchanged}
          disabledReason={reason ?? "You haven't changed anything."}
          onClick={submit}
        >
          {record === null ? 'Make a retainer' : commandInfo('set_retainer').button}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** Sets a retainer's terms, or makes a companion a retainer. Focus starts on the employer. */
export function TermsForm(props: TermsFormProps) {
  const state = useCommandSpecs('set_retainer');
  return (
    <SchemasGate state={state}>{(specs) => <Terms {...props} specs={specs.set_retainer} />}</SchemasGate>
  );
}
