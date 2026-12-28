/**
 * A complete, validated form for any referee command, built from the command's JSON schema. The quick actions
 * reuse it wherever a purpose-built form would add nothing, and the command console renders it for every
 * command bxapi offers, including commands added after this client was written.
 */
import { hexError } from '../wilderness/Placement';
import { commandInfo } from '@bxvtt/shared/text';
import { useCallback, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useCommandSchema, useParty } from '@/app';
import { Banner, Button, Icon, Skeleton } from '@/ui';
import { grantOverloads } from '../../town/overload';
import { CommandOutcome, useRefereeCommand } from '../RefereeCommand';
import styles from '../referee.module.css';
import { useCommandReason } from '../useCommandReason';
import { useRefereeData } from '../useReferee';
import { integerLimits, rangeSentence } from './useFieldSpecs';
import { FieldList, FormEnvContext, type FormEnv } from './fields';
import {
  buildCommand,
  commandFields,
  emptyValue,
  initialValue,
  validateFields,
  type FieldSpec,
  type FormErrors,
  type FormValue,
  type JsonSchema,
} from './model';

export interface CommandFormProps {
  commandType: string;
  /** Values the form sends without showing their fields. */
  fixed?: Record<string, unknown>;
  /** Values the form starts with, over the schema's defaults. */
  initial?: Record<string, unknown>;
  /** Fields not to show. They keep their defaults. */
  hide?: readonly string[];
  /**
   * Fields that the schema lets stay empty, because the command takes one of two forms, but that the form starts
   * filled in, such as the coins of `grant_coins` when the form hides the dice.
   */
  startSet?: readonly string[];
  /** Shows `source`, which records who issued the command, and hides nothing else. */
  showSource?: boolean;
  submitLabel?: string;
  /** Clears the form after bxapi accepts the command, for one-off text such as a journal entry. */
  resetOnAccept?: boolean;
  /** Content between the fields and the send button, such as a note about the command. */
  children?: ReactNode;
  onAccepted?: () => void;
  /** Called with the values after each change, for a caller that keeps a value when it swaps this form for another. */
  onValuesChange?: (values: Record<string, FormValue>) => void;
  /**
   * Sends through a command hook the caller owns, so the caller shows one outcome for this form and its other
   * controls. The form then shows no outcome of its own.
   */
  command?: ReturnType<typeof useRefereeCommand>;
}

/**
 * The line under a coin grant that would leave the receiver unable to move, from the arithmetic that the engine's
 * guide for the views states: each coin weighs 1. It never blocks the grant.
 */
function GrantCoinsWarning({ values }: { values: Record<string, unknown> }) {
  const party = useParty();
  const receiver = party.find((member) => member.id === values.character_id);
  const coins = typeof values.coins === 'object' && values.coins !== null ? values.coins : {};
  const given: Record<string, number> = {};
  for (const [metal, amount] of Object.entries(coins)) if (typeof amount === 'number') given[metal] = amount;
  if (receiver === undefined || !grantOverloads(receiver, given)) return null;
  return (
    <p className={styles.grantWarning}>
      <Icon name="warning" size={14} />
      <span>{`${receiver.name} could carry too much to move with these coins.`}</span>
    </p>
  );
}

/**
 * The schema can't state which fields a choice needs. For example, `remove_coins` takes coins or a value, and a form that names neither has
 * nothing to send. It is worked out from the values as they are, so a click right after typing sees it.
 */
function eitherOrErrors(
  commandType: string,
  fields: readonly FieldSpec[],
  values: Record<string, FormValue>,
): FormErrors {
  if (
    commandType === 'place_party' &&
    (values.location as { kind?: string } | undefined)?.kind === 'wilderness'
  ) {
    const error = hexError(values.hex);
    return error ? { hex: error } : {};
  }
  if (commandType !== 'remove_coins' || values.coins !== undefined || values.value_cp !== undefined)
    return {};
  return { value_cp: rangeSentence(integerLimits(fields.find((field) => field.name === 'value_cp'))) };
}

/** Loads a command's schema and renders its form. */
export function CommandForm(props: CommandFormProps) {
  const schema = useCommandSchema(props.commandType);
  if (schema.loading) {
    return (
      <div className={styles.form} aria-busy="true">
        <Skeleton lines={3} />
      </div>
    );
  }
  if (schema.error || !schema.data) {
    return (
      <Banner
        tone="danger"
        title="Couldn't load command form"
        actions={
          <Button size="sm" variant="secondary" onClick={schema.retry}>
            Try again
          </Button>
        }
      >
        {schema.error?.detail}
      </Banner>
    );
  }
  return (
    <SchemaForm
      key={props.commandType}
      {...props}
      schema={schema.data.json_schema as unknown as JsonSchema}
    />
  );
}

function startValues(
  fields: readonly FieldSpec[],
  initial: Record<string, unknown> | undefined,
  startSet: readonly string[] | undefined,
) {
  const values: Record<string, FormValue> = {};
  for (const field of fields) {
    const value =
      startSet?.includes(field.name) && field.node.kind === 'nullable'
        ? emptyValue(field.node.inner)
        : initialValue(field);
    if (value !== undefined) values[field.name] = value;
  }
  return { ...values, ...initial };
}

/** The form for one schema. Exported for tests that pass a schema directly. */
export function SchemaForm({
  commandType,
  schema,
  fixed,
  initial,
  hide,
  startSet,
  showSource = false,
  submitLabel,
  resetOnAccept = false,
  children,
  onAccepted,
  onValuesChange,
  command,
}: CommandFormProps & { schema: JsonSchema }) {
  const data = useRefereeData();
  const { available, reason } = useCommandReason(commandType);
  const fields = useMemo(() => commandFields(schema), [schema]);
  const [values, setValues] = useState(() => startValues(fields, initial, startSet));
  const [showErrors, setShowErrors] = useState(false);
  const [extraErrors, setExtraErrors] = useState<FormErrors>({});
  const [blocked, setBlocked] = useState<string | null>(null);
  const own = useRefereeCommand();
  const { run, busy, outcome, clear } = command ?? own;

  const merged = useMemo(() => ({ ...values, ...fixed }), [values, fixed]);
  const errors = useMemo(
    () => ({
      ...validateFields(fields, merged),
      ...eitherOrErrors(commandType, fields, merged),
      ...extraErrors,
    }),
    [commandType, fields, merged, extraErrors],
  );
  const setExtraError = useCallback((path: string, message: string | null) => {
    setExtraErrors((current) => {
      if (message === null) {
        if (!(path in current)) return current;
        const { [path]: _removed, ...rest } = current;
        return rest;
      }
      return current[path] === message ? current : { ...current, [path]: message };
    });
  }, []);

  const hidden = useMemo(() => {
    const set = new Set<string>([...(hide ?? []), ...Object.keys(fixed ?? {})]);
    // `source` is a note about who issued the command, which the referee's forms don't ask for.
    if (!showSource) set.add('source');
    if (commandType === 'place_party') {
      set.add('hex');
      if ((values.location as { kind?: string } | undefined)?.kind !== 'town') set.add('ends_expedition');
    }
    return set;
  }, [hide, fixed, showSource, commandType, values.location]);

  // What bxapi says is wrong with the dice shows on their field. The outcome says it for a field the form doesn't show.
  const diceErrors = outcome?.status === 'error' ? outcome.diceErrors : undefined;
  const refusedFields = Object.keys(diceErrors ?? {});
  const refusalShows =
    refusedFields.length > 0 &&
    refusedFields.every((name) => !hidden.has(name) && fields.some((field) => field.name === name));

  const env: FormEnv = useMemo(
    () => ({
      commandType,
      data,
      errors,
      showErrors,
      refused: refusalShows ? diceErrors : undefined,
      setExtraError,
      setBlocked,
      fixed: fixed ?? {},
    }),
    [commandType, data, errors, showErrors, refusalShows, diceErrors, setExtraError, fixed],
  );

  const info = commandInfo(commandType);
  const errorCount = Object.keys(errors).length;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (blocked !== null) return;
    if (errorCount > 0) {
      setShowErrors(true);
      clear();
      return;
    }
    const accepted = await run(buildCommand(commandType, merged));
    if (accepted) {
      setShowErrors(false);
      if (resetOnAccept) setValues(startValues(fields, initial, startSet));
      onAccepted?.();
    }
  };

  return (
    <FormEnvContext.Provider value={env}>
      <form className={styles.form} onSubmit={submit} noValidate aria-label={info.label}>
        <FieldList
          fields={fields}
          values={values}
          onValuesChange={(next) => {
            setValues(next);
            onValuesChange?.(next);
            if (outcome?.status !== 'accepted') clear();
          }}
          path=""
          parentName={null}
          depth={0}
          hidden={hidden}
        />
        {commandType === 'grant_coins' && <GrantCoinsWarning values={merged} />}
        {children}
        {showErrors && errorCount > 0 && (
          <p className={styles.formError} role="alert">
            {errorCount === 1 ? 'Fix 1 highlighted field.' : `Fix ${errorCount} highlighted fields.`}
          </p>
        )}
        <div className={styles.actions}>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            loading={busy}
            disabled={!available || blocked !== null}
            disabledReason={reason ?? blocked}
          >
            {submitLabel ?? info.button}
          </Button>
          {reason !== null && <span className={styles.muted}>{reason}</span>}
        </div>
        {!command && <CommandOutcome outcome={refusalShows ? null : outcome} onDismiss={clear} />}
      </form>
    </FormEnvContext.Provider>
  );
}
