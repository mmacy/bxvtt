/**
 * The form that sets a retainer's terms, and that makes a companion a retainer. Both send `set_retainer`, with only the
 * fields the referee changed, so bxapi keeps the rest or gives a new retainer its usual terms.
 *
 * The form keeps what the referee edited and nothing else. Every other field shows the retainer's record as it is now, so
 * a debt that the party pays while the form is open stays paid.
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

/** An amount as the form shows it: whole gold pieces, the silver pieces above them, and any copper pieces left over. */
interface Coins {
  gp: number | null;
  sp: number | null;
  /** Left out when the amount has no copper in it, which hides the input. */
  cp?: number | null;
}

const SP_PER_GP = 10;
const CP_PER_SP = 10;
const CP_PER_GP = SP_PER_GP * CP_PER_SP;

function coinsOf(cp: number | undefined): Coins {
  if (cp === undefined) return { gp: null, sp: null };
  const coins = { gp: Math.floor(cp / CP_PER_GP), sp: Math.floor((cp % CP_PER_GP) / CP_PER_SP) };
  const copper = cp % CP_PER_SP;
  return copper === 0 ? coins : { ...coins, cp: copper };
}

function same(a: Coins, b: Coins): boolean {
  return a.gp === b.gp && a.sp === b.sp && a.cp === b.cp;
}

function isEmpty({ gp, sp, cp }: Coins): boolean {
  return gp === null && sp === null && (cp ?? null) === null;
}

/** Whether an amount isn't what the record says. An empty amount for a new retainer leaves the choice to bxapi. */
function changesAmount(amount: Coins, now: Coins): boolean {
  if (isEmpty(now)) return !isEmpty(amount);
  return inCopper(amount) !== inCopper(now);
}

function inCopper({ gp, sp, cp }: Coins): number {
  return (gp ?? 0) * CP_PER_GP + (sp ?? 0) * CP_PER_SP + (cp ?? 0);
}

/** An amount in gold, silver, and copper pieces under one label. */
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
        {value.cp !== undefined && (
          <span className={people.unitInput}>
            <NumberInput
              aria-label={`${label}, copper pieces`}
              value={value.cp}
              min={0}
              max={CP_PER_SP - 1}
              width={2}
              onChange={(cp) => onChange({ ...value, cp })}
            />
            <span aria-hidden="true">cp</span>
          </span>
        )}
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

/** The fields of the form. `null` is an empty field. */
interface Fields {
  employer: string | null;
  loyalty: number | null;
  wage: Coins;
  treasure: number | null;
  xp: number | null;
  owed: Coins;
  deserting: boolean;
}

/** The retainer's record as the form shows it. Someone who isn't a retainer yet has no terms. */
function fieldsOf(record: RetainerRecord | null): Fields {
  return {
    employer: record?.employer_id ?? null,
    loyalty: record?.loyalty ?? null,
    wage: coinsOf(record?.wage_cp_per_day),
    treasure: record?.treasure_share_pct ?? null,
    xp: record?.xp_share_pct ?? null,
    owed: coinsOf(record === null ? undefined : (record.owed_cp ?? 0)),
    deserting: record?.deserting ?? false,
  };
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
  const now = fieldsOf(record);
  const [edits, setEdits] = useState<Partial<Fields>>({});
  const { employer, loyalty, wage, treasure, xp, owed, deserting } = { ...now, ...edits };
  // A field that goes back to what the record says isn't an edit, so it follows the record again.
  const edit = <K extends keyof Fields>(key: K, value: Fields[K], unedited: boolean) =>
    setEdits((current) => {
      if (!unedited) return { ...current, [key]: value };
      const { [key]: _dropped, ...rest } = current;
      return rest as Partial<Fields>;
    });
  const [errors, setErrors] = useState<Record<string, string>>({});

  const hintId = useId();
  const title = record === null ? 'Make a retainer' : commandInfo('set_retainer').button;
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
  if (employer !== null && employer !== now.employer) changes.employer_id = employer;
  if (loyalty !== null && loyalty !== now.loyalty) changes.loyalty = loyalty;
  if (changesAmount(wage, now.wage)) changes.wage_cp_per_day = inCopper(wage);
  if (treasure !== null && treasure !== now.treasure) changes.treasure_share_pct = treasure;
  if (xp !== null && xp !== now.xp) changes.xp_share_pct = xp;
  if (changesAmount(owed, now.owed)) changes.owed_cp = inCopper(owed);
  if (deserting !== now.deserting) changes.deserting = deserting;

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
      role="group"
      aria-label={title}
      aria-describedby={record === null ? hintId : undefined}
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
          onValueChange={(next) => edit('employer', next, next === now.employer)}
        />
      </Field>
      {record === null && (
        <p id={hintId} className={people.hint}>
          Anything you leave empty gets the usual terms.
        </p>
      )}
      <Field label="Loyalty" error={errors.loyalty}>
        <NumberInput
          value={loyalty}
          {...integerLimits(specs?.get('loyalty'))}
          onChange={(next) => edit('loyalty', next, next === now.loyalty)}
        />
      </Field>
      <CoinsField
        label="Wage a day"
        value={wage}
        maxCp={integerLimits(specs?.get('wage_cp_per_day')).max}
        onChange={(next) => edit('wage', next, same(next, now.wage))}
      />
      <div className={people.two}>
        <PercentField
          label="Treasure share"
          value={treasure}
          limits={integerLimits(specs?.get('treasure_share_pct'))}
          error={errors.treasure}
          onChange={(next) => edit('treasure', next, next === now.treasure)}
        />
        <PercentField
          label="Experience share"
          value={xp}
          limits={integerLimits(specs?.get('xp_share_pct'))}
          error={errors.xp}
          onChange={(next) => edit('xp', next, next === now.xp)}
        />
      </div>
      <CoinsField
        label="Owed"
        value={owed}
        maxCp={integerLimits(specs?.get('owed_cp')).max}
        onChange={(next) => edit('owed', next, same(next, now.owed))}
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
          onCheckedChange={(next) => edit('deserting', next, next === now.deserting)}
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
          {title}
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
