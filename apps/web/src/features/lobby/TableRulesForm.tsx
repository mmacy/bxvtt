import type { Ruleset, StartingRuleset, StartingRulesetId, UpdateTableRequest } from '@bxvtt/shared/protocol';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { underTitle, useApiAction, useTableDetail, useTableStoreApi, useUpdateTable } from '@/app';
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  Field,
  NumberInput,
  Select,
  Skeleton,
  Switch,
  cx,
  toast,
} from '@/ui';
import {
  CHANGEABLE_RULES,
  CREATION_PRESET_NAMES,
  GAME_PLAY_FIELDS,
  PLAY_RULE_FIELDS,
  RULES_FOR_PLAY,
  booleanRulePatch,
  creationRulesOfPreset,
  hasStandardPlayRules,
  matchCreationPreset,
  playRuleDescription,
  hintIsAbove,
  playRuleHint,
  playRulesOf,
  selectRulePatch,
  type NumberPlayRule,
  type PlayRule,
  type PlayRuleGroup,
} from './rules';
import { Row } from './TableSettingsSummary';
import { HintedSwitch } from './HintedSwitch';
import { useStartingRulesets, type StartingRulesetsState } from './startingRulesets';
import styles from './lobby.module.css';

/** The settings a rules change sends. */
type RulesChange = NonNullable<UpdateTableRequest['settings']>;

/** How long a number field waits after the last step before it sends the number, in milliseconds. */
const NUMBER_DELAY_MS = 600;

/** The most ability score rerolls a referee can set as a number. */
const MAX_REROLLS = 99;

const STARTING_IDS: readonly StartingRulesetId[] = ['standard', 'creation_house_rules'];

function isStartingId(value: string): value is StartingRulesetId {
  return STARTING_IDS.some((id) => id === value);
}

/**
 * Sends one change of the table's rules, and says so in a toast when the server refuses it. `saving` is true while
 * a change is on its way, so the form can hold its switches until the server answers.
 */
function useRulesUpdate() {
  const table = useTableDetail();
  const store = useTableStoreApi();
  const { run, pending } = useApiAction();
  const updateTable = useUpdateTable();
  const tableId = table?.id ?? null;
  const save = async (settings: RulesChange): Promise<boolean> => {
    if (tableId === null) return false;
    const result = await run(() => updateTable(tableId, { settings }), { display: 'inline' });
    if (result.ok) {
      store.getState().receiveTable(result.value);
      return true;
    }
    const { problem } = result;
    toast.error("Couldn't change the rules", {
      description: problem.code === 'validation_error' ? 'Reload the page.' : underTitle(problem),
      id: `problem-${problem.code}`,
    });
    return false;
  };
  return { save, saving: pending };
}

/**
 * A number that goes to the server when the field loses focus, when the referee presses Enter, and a moment after the
 * last step, never on each keystroke. A number still waiting when the form closes goes to the server then.
 */
function useDelayedNumber(stored: number | null, onSave: (value: number) => Promise<boolean>) {
  // A number the referee chose that isn't stored yet. The field shows the stored number otherwise.
  const [local, setLocal] = useState<number | null>(null);
  const pending = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveRef = useRef(onSave);
  useEffect(() => {
    saveRef.current = onSave;
  });

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
      // A number the referee chose just before the form closed still reaches the table.
      if (pending.current !== null) void saveRef.current(pending.current);
    },
    [],
  );

  const stop = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
  };

  const flush = () => {
    const value = pending.current;
    stop();
    if (value === null) return;
    // Success shows the stored number, and a refusal shows the number the table still has. A newer number the
    // referee chose meanwhile stays on screen until it's saved too.
    void saveRef.current(value).then(() => setLocal((current) => (current === value ? null : current)));
  };

  /** Shows the stored number again and sends nothing. */
  const reset = () => {
    stop();
    setLocal(null);
  };

  return {
    shown: local ?? stored,
    reset,
    choose: (value: number | null) => {
      // An empty field keeps the stored number.
      if (value === null) return reset();
      setLocal(value);
      pending.current = value;
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(flush, NUMBER_DELAY_MS);
    },
    /** For the element around the field, which sends the number as soon as the referee is done with it. */
    handlers: {
      onBlur: (event: FocusEvent<HTMLDivElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget)) flush();
      },
      onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key === 'Enter') flush();
      },
    },
  };
}

/** The ability score rerolls house rule: a number from 0 to 99, or unlimited. */
function RerollsField({
  stored,
  saving,
  onSave,
}: {
  stored: number | null;
  /** Whether another rules change is on its way, which holds the Unlimited box. */
  saving: boolean;
  onSave: (value: number | null) => Promise<boolean>;
}) {
  const inputId = useId();
  const hintId = useId();
  // The last number the referee had, so unchecking Unlimited returns to it.
  const [remembered, setRemembered] = useState<number>(stored ?? 0);
  const number = useDelayedNumber(stored, onSave);

  const unlimited = stored === null;
  return (
    <div className={cx(styles.ruleSelect, styles.ruleNumber)}>
      <div>
        <label htmlFor={inputId} className={styles.ruleLabel}>
          Ability score rerolls
        </label>
        <p id={hintId} className={styles.ruleDescription}>
          How many times each player can roll new ability scores for one character.
        </p>
      </div>
      <div className={styles.rerollsRow} {...number.handlers}>
        <NumberInput
          id={inputId}
          aria-describedby={hintId}
          value={unlimited ? null : number.shown}
          min={0}
          max={MAX_REROLLS}
          // Unlimited leaves no number to read, so the field is off then.
          disabled={unlimited}
          decrementLabel="Fewer rerolls"
          incrementLabel="More rerolls"
          maxReason="For more than 99, choose Unlimited."
          onChange={(value) => {
            if (value !== null) setRemembered(value);
            number.choose(value);
          }}
        />
        <Checkbox
          label="Unlimited"
          checked={unlimited}
          readOnly={saving}
          onCheckedChange={(checked) => {
            number.reset();
            if (checked && stored !== null) setRemembered(stored);
            void onSave(checked ? null : remembered);
          }}
        />
      </div>
    </div>
  );
}

/** A section heading with its hint. */
function RulesSection({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className={styles.rulesSection} aria-labelledby={id}>
      <div className={styles.rulesSectionHead}>
        <h3 id={id} className={styles.subTitle}>
          {title}
        </h3>
        {hint !== undefined && <p className={styles.note}>{hint}</p>}
      </div>
      <ul className={styles.ruleList}>{children}</ul>
    </section>
  );
}

/** Why the presets are missing, once `GET /api/rulesets` failed. */
const PRESETS_FAILED = "Couldn't load the presets. Reload the page.";

/** The starting ruleset with an ID, once the presets load. */
function presetOf(starting: StartingRulesetsState, id: StartingRulesetId): StartingRuleset | undefined {
  return starting.items?.find((item) => item.id === id);
}

/**
 * The "Creating characters" settings: a preset, the SRD's optional rules for creating a character, and the house
 * rules. Each change applies to characters rolled after it. The referee's table settings dialog shows it.
 */
export function CreatingCharactersForm() {
  const table = useTableDetail();
  const starting = useStartingRulesets();
  const { save, saving } = useRulesUpdate();
  if (table === null) return null;
  const settings = table.settings;
  const ruleset = settings.ruleset;
  // The switches hold while a change is on its way, so two quick toggles never send overlapping changes.
  // Read-only keeps focus on the switch the referee just pressed.
  const switchesReadOnly = saving;
  const matched = starting.items === null ? null : matchCreationPreset(ruleset, starting.items);

  return (
    <div className={styles.rules}>
      <Field
        label="Preset"
        hint="Choosing one sets Hit die reroll, 4d6 drop lowest, and Maximum hit points."
        error={starting.failed ? PRESETS_FAILED : undefined}
      >
        {starting.items === null && !starting.failed ? (
          <Skeleton shape="block" height={36} />
        ) : (
          <Select
            value={matched ?? ''}
            placeholder={starting.items === null ? undefined : 'Custom'}
            // Custom is the table's state, not an empty choice, so it reads like a value.
            placeholderTone="value"
            disabled={starting.items === null}
            options={STARTING_IDS.map((id) => ({ value: id, label: CREATION_PRESET_NAMES[id] }))}
            onValueChange={(value) => {
              if (!isStartingId(value) || value === matched) return;
              // The three switches it changes sit right below it, so it asks nothing first.
              const chosen = presetOf(starting, value);
              if (chosen !== undefined) void save({ ruleset: creationRulesOfPreset(chosen) });
            }}
          />
        )}
      </Field>

      <RulesSection title="Optional rules" hint="From the SRD.">
        <li className={styles.rule}>
          <Switch
            label="Sub-par characters"
            description="A player whose ability scores are very poor can discard the character and start again."
            labelPosition="start"
            readOnly={switchesReadOnly}
            checked={settings.sub_par_restart}
            onCheckedChange={(checked) => void save({ sub_par_restart: checked })}
          />
        </li>
        <li className={styles.rule}>
          <Switch
            label="Hit die reroll"
            description="A first-level character rolls the hit die again whenever it comes up 1 or 2, before adding the Constitution modifier."
            labelPosition="start"
            readOnly={switchesReadOnly}
            checked={ruleset.hp_reroll_at_first_level}
            onCheckedChange={(checked) => void save({ ruleset: { hp_reroll_at_first_level: checked } })}
          />
        </li>
      </RulesSection>

      <RulesSection title="House rules" hint="Not in the SRD.">
        <li className={styles.rule}>
          <Switch
            label="4d6 drop lowest"
            description="Each ability score is the total of the highest three of four d6, instead of 3d6."
            labelPosition="start"
            readOnly={switchesReadOnly}
            checked={ruleset.ability_score_method === '4d6_drop_lowest'}
            onCheckedChange={(checked) =>
              void save({ ruleset: { ability_score_method: checked ? '4d6_drop_lowest' : '3d6' } })
            }
          />
        </li>
        <li className={styles.rule}>
          <RerollsField
            stored={settings.ability_score_rerolls}
            saving={saving}
            onSave={(value) => save({ ability_score_rerolls: value })}
          />
        </li>
        <li className={styles.rule}>
          <Switch
            label="Maximum hit points"
            description="A first-level character starts with the highest number on the hit die instead of rolling it."
            labelPosition="start"
            readOnly={switchesReadOnly}
            checked={ruleset.max_hp_at_first_level}
            onCheckedChange={(checked) => void save({ ruleset: { max_hp_at_first_level: checked } })}
          />
        </li>
      </RulesSection>
    </div>
  );
}

/** A rule of play that is a percentage. */
function PercentRule({
  rule,
  stored,
  description,
  onSave,
}: {
  rule: NumberPlayRule;
  stored: number;
  description: string;
  onSave: (patch: RulesChange) => Promise<boolean>;
}) {
  const inputId = useId();
  const hintId = useId();
  const number = useDelayedNumber(stored, (value) => onSave({ ruleset: { [rule.key]: value } }));
  return (
    <div className={cx(styles.ruleSelect, styles.ruleNumber)}>
      <div>
        <label htmlFor={inputId} className={styles.ruleLabel}>
          {rule.label}
        </label>
        <p id={hintId} className={styles.ruleDescription}>
          {description}
        </p>
      </div>
      <div className={styles.percentRow} {...number.handlers}>
        <NumberInput
          id={inputId}
          aria-describedby={hintId}
          value={number.shown}
          min={rule.minimum}
          max={rule.maximum}
          onChange={number.choose}
        />
        <span aria-hidden>%</span>
      </div>
    </div>
  );
}

/** One rule of play: a switch, a percentage, or a select with the description of the chosen value. */
function PlayRuleRow({
  rule,
  saving,
  onSave,
}: {
  rule: PlayRule;
  saving: boolean;
  onSave: (patch: RulesChange) => Promise<boolean>;
}) {
  const table = useTableDetail();
  const starting = useStartingRulesets();
  const id = useId();
  if (table === null) return null;
  const ruleset = table.settings.ruleset;
  if (table.phase === 'between' && (rule.key === 'xp_award_timing' || rule.key === 'deprivation_penalties')) {
    return (
      <dl className={styles.summaryList}>
        <Row label={rule.label}>
          {rule.kind === 'select'
            ? rule.options.find((o) => o.value === ruleset[rule.key])?.label
            : ruleset.deprivation_penalties
              ? 'On'
              : 'Off'}
        </Row>
      </dl>
    );
  }
  // A rule that doesn't apply stays on screen with its stored value, and says why.
  const hint = playRuleHint(rule.key, ruleset);
  if (rule.kind === 'number') {
    return (
      <PercentRule
        rule={rule}
        stored={ruleset[rule.key]}
        description={playRuleDescription(rule, presetOf(starting, 'standard'))}
        onSave={onSave}
      />
    );
  }
  if (rule.kind === 'boolean') {
    return (
      <HintedSwitch
        label={rule.label}
        description={rule.description}
        hint={hint}
        hintIsAbove={hintIsAbove(rule.key, ruleset)}
        labelPosition="start"
        readOnly={saving}
        checked={ruleset[rule.key]}
        onCheckedChange={(checked) => void onSave({ ruleset: booleanRulePatch(rule, checked) })}
      />
    );
  }
  return (
    <div className={styles.ruleSelect}>
      <div>
        <label htmlFor={id} className={cx(styles.ruleLabel, hint !== null && styles.ruleLabelOff)}>
          {rule.label}
        </label>
        <p className={styles.ruleDescription}>
          {rule.options.find((option) => option.value === ruleset[rule.key])?.description ?? rule.description}
        </p>
        {hint !== null && (
          <p id={`${id}-hint`} className={styles.ruleHint}>
            {hint}
          </p>
        )}
      </div>
      <Select
        id={id}
        disabled={hint !== null}
        aria-describedby={hint === null ? undefined : `${id}-hint`}
        value={ruleset[rule.key]}
        options={rule.options.map((option) => ({ value: option.value, label: option.label }))}
        onValueChange={(value) => {
          const patch = selectRulePatch(rule, value);
          if (patch !== null) void onSave({ ruleset: patch });
        }}
      />
    </div>
  );
}

/** The rules of play in one group, in the order the settings list them. */
function PlayRuleSection({
  fields,
  group,
  title,
  hint,
  saving,
  onSave,
}: {
  /** The rules that the table can change. */
  fields: ReadonlyArray<keyof Ruleset>;
  group: PlayRuleGroup;
  title: string;
  hint?: string;
  saving: boolean;
  onSave: (patch: RulesChange) => Promise<boolean>;
}) {
  return (
    <RulesSection title={title} hint={hint}>
      {RULES_FOR_PLAY.filter((rule) => rule.group === group && fields.includes(rule.key)).map((rule) => (
        <li key={rule.key} className={styles.rule}>
          <PlayRuleRow rule={rule} saving={saving} onSave={onSave} />
        </li>
      ))}
    </RulesSection>
  );
}

/**
 * The "Rules of play" settings: whether the rules match the defaults, the SRD's optional rules, the rules
 * for retainers and companions, and the house rules. Each change applies to the next new game. The referee's table settings dialog shows it.
 */
export function RulesOfPlayForm() {
  const table = useTableDetail();
  const starting = useStartingRulesets();
  const { save, saving } = useRulesUpdate();
  const [confirm, setConfirm] = useState(false);
  const rules = useRef<HTMLDivElement>(null);
  // Focus Encumbrance when the player restores the default rules and the button disappears.
  const firstRule = useRef<HTMLElement | null>(null);
  if (table === null) return null;
  const standard = presetOf(starting, 'standard');
  const fields = table.kind === 'no_referee' ? GAME_PLAY_FIELDS : PLAY_RULE_FIELDS;
  const between = table.phase === 'between';
  const reset = between ? 'Use defaults' : 'Use default rules';
  const compared = between ? CHANGEABLE_RULES : fields;
  const isStandard =
    standard && starting.items
      ? hasStandardPlayRules(table.settings.ruleset, starting.items, compared)
      : null;

  return (
    <div ref={rules} className={styles.rules}>
      {(!between || standard) && (
        <div className={styles.presetRow}>
          <span className={styles.ruleLabel}>{between ? 'Other rules' : 'Preset'}</span>
          {starting.failed ? (
            <p className={styles.ruleHint}>{PRESETS_FAILED}</p>
          ) : isStandard === null ? (
            <Skeleton width="var(--space-24)" />
          ) : (
            <>
              <Badge tone="neutral">{isStandard ? (between ? 'Default' : 'Default rules') : 'Custom'}</Badge>
              {!isStandard && (
                <Button size="sm" variant="secondary" onClick={() => setConfirm(true)}>
                  {reset}
                </Button>
              )}
            </>
          )}
        </div>
      )}

      <PlayRuleSection
        fields={fields}
        group="optional"
        title="Optional rules"
        hint="From the SRD."
        saving={saving}
        onSave={save}
      />
      <PlayRuleSection
        fields={fields}
        group="retainers"
        title="Retainers and companions"
        saving={saving}
        onSave={save}
      />
      <PlayRuleSection
        fields={fields}
        group="house"
        title="House rules"
        hint="Not in the SRD."
        saving={saving}
        onSave={save}
      />

      {confirm && standard !== undefined && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setConfirm(false);
          }}
          title={between ? 'Use defaults for the other rules?' : 'Use default rules?'}
          description={
            between
              ? 'You lose your changes to those rules.'
              : 'This discards your changes to the rules of play.'
          }
          confirmLabel={reset}
          tone="danger"
          returnFocus={firstRule}
          onConfirm={async () => {
            firstRule.current = rules.current?.querySelector<HTMLElement>('[role="combobox"]') ?? null;
            await save({ ruleset: playRulesOf(standard, compared) });
          }}
        />
      )}
    </div>
  );
}
