import type { StartingRuleset, StartingRulesetId, UpdateTableRequest } from '@bxvtt/shared/protocol';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { getApi, underTitle, useApiAction, useTableDetail, useTableStoreApi } from '@/app';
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
  CREATION_PRESET_NAMES,
  RULES_FOR_PLAY,
  booleanRulePatch,
  creationRulesOfPreset,
  hasStandardPlayRules,
  matchCreationPreset,
  playRuleHint,
  playRulesOf,
  selectRulePatch,
  type BooleanPlayRule,
  type PlayRuleGroup,
  type SelectPlayRule,
} from './rules';
import { HintedSwitch } from './HintedSwitch';
import { useStartingRulesets, type StartingRulesetsState } from './startingRulesets';
import styles from './lobby.module.css';

/** The settings a rules change sends. */
type RulesChange = NonNullable<UpdateTableRequest['settings']>;

/** How long the rerolls field waits after the last step before it sends the number, in milliseconds. */
const REROLLS_DELAY_MS = 600;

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
  const tableId = table?.id ?? null;
  const save = async (settings: RulesChange): Promise<boolean> => {
    if (tableId === null) return false;
    const result = await run(() => getApi().updateTable(tableId, { settings }), { display: 'inline' });
    if (result.ok) {
      store.getState().receiveTable(result.value);
      return true;
    }
    const { problem } = result;
    toast.error("Couldn't change the rules", {
      description:
        problem.code === 'validation_error' ? 'Reload the page and try again.' : underTitle(problem),
      id: `problem-${problem.code}`,
    });
    return false;
  };
  return { save, saving: pending };
}

/**
 * The ability score rerolls house rule: a number from 0 to 99, or unlimited. The number goes to the server when the
 * field loses focus, when the referee presses Enter, and a moment after the last step, never on each keystroke. A
 * number still waiting when the form closes goes to the server then.
 */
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
  // A number the referee chose that isn't stored yet. The field shows the stored number otherwise.
  const [local, setLocal] = useState<number | null>(null);
  // The last number the referee had, so unchecking Unlimited returns to it.
  const [remembered, setRemembered] = useState<number>(stored ?? 0);
  const pending = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveRef = useRef(onSave);
  useEffect(() => {
    saveRef.current = onSave;
  });
  const shown = local ?? stored;

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
      // A number the referee chose just before the form closed still reaches the table.
      if (pending.current !== null) void saveRef.current(pending.current);
    },
    [],
  );

  const cancel = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
  };

  const flush = () => {
    const value = pending.current;
    cancel();
    if (value === null) return;
    // Success shows the stored number, and a refusal shows the number the table still has. A newer number the
    // referee chose meanwhile stays on screen until it's saved too.
    void saveRef.current(value).then(() => setLocal((current) => (current === value ? null : current)));
  };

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
      <div
        className={styles.rerollsRow}
        onBlur={(event: FocusEvent<HTMLDivElement>) => {
          if (!event.currentTarget.contains(event.relatedTarget)) flush();
        }}
        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
          if (event.key === 'Enter') flush();
        }}
      >
        <NumberInput
          id={inputId}
          aria-describedby={hintId}
          value={unlimited ? null : shown}
          min={0}
          max={MAX_REROLLS}
          // Unlimited leaves no number to read, so the field is off then.
          disabled={unlimited}
          decrementLabel="Fewer rerolls"
          incrementLabel="More rerolls"
          maxReason="For more than 99, choose Unlimited."
          onChange={(value) => {
            if (value === null) {
              // An empty field keeps the stored number.
              cancel();
              setLocal(null);
              return;
            }
            setLocal(value);
            setRemembered(value);
            pending.current = value;
            if (timer.current !== null) clearTimeout(timer.current);
            timer.current = setTimeout(flush, REROLLS_DELAY_MS);
          }}
        />
        <Checkbox
          label="Unlimited"
          checked={unlimited}
          readOnly={saving}
          onCheckedChange={(checked) => {
            cancel();
            setLocal(null);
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
const PRESETS_FAILED = "Couldn't load the presets. Reload the page to try again.";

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

      <RulesSection title="Optional rules" hint="Optional rules from the SRD.">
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

      <RulesSection title="House rules" hint="Rules that aren't in the SRD.">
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

/** One rule of play: a switch, or a select with the description of the chosen value. */
function PlayRule({
  rule,
  saving,
  onSave,
}: {
  rule: BooleanPlayRule | SelectPlayRule;
  saving: boolean;
  onSave: (patch: RulesChange) => void;
}) {
  const table = useTableDetail();
  const id = useId();
  if (table === null) return null;
  const ruleset = table.settings.ruleset;
  // A rule that doesn't apply stays on screen with its stored value, and says why.
  const hint = playRuleHint(rule.key, ruleset);
  if (rule.kind === 'boolean') {
    return (
      <HintedSwitch
        label={rule.label}
        description={rule.description}
        hint={hint}
        labelPosition="start"
        readOnly={saving}
        checked={ruleset[rule.key]}
        onCheckedChange={(checked) => onSave({ ruleset: booleanRulePatch(rule, checked) })}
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
          if (patch !== null) onSave({ ruleset: patch });
        }}
      />
    </div>
  );
}

/** The rules of play in one group, in the order the settings list them. */
function PlayRuleSection({
  group,
  title,
  hint,
  saving,
  onSave,
}: {
  group: PlayRuleGroup;
  title: string;
  hint: string;
  saving: boolean;
  onSave: (patch: RulesChange) => void;
}) {
  return (
    <RulesSection title={title} hint={hint}>
      {RULES_FOR_PLAY.filter((rule) => rule.group === group).map((rule) => (
        <li key={rule.key} className={styles.rule}>
          <PlayRule rule={rule} saving={saving} onSave={onSave} />
        </li>
      ))}
    </RulesSection>
  );
}

/**
 * The "Rules of play" settings: whether the rules match standard B/X, the SRD's optional rules, and the house rules.
 * Each change applies to the next new game. The referee's table settings dialog shows it.
 */
export function RulesOfPlayForm() {
  const table = useTableDetail();
  const starting = useStartingRulesets();
  const { save, saving } = useRulesUpdate();
  const [confirm, setConfirm] = useState(false);
  const rules = useRef<HTMLDivElement>(null);
  // The first control of the tab, the Encumbrance select, which takes focus once standard B/X removes the button.
  const firstRule = useRef<HTMLElement | null>(null);
  if (table === null) return null;
  const standard = presetOf(starting, 'standard');
  const isStandard =
    starting.items === null ? null : hasStandardPlayRules(table.settings.ruleset, starting.items);
  const onSave = (patch: RulesChange) => void save(patch);

  return (
    <div ref={rules} className={styles.rules}>
      <div className={styles.presetRow}>
        <span className={styles.ruleLabel}>Preset</span>
        {starting.failed ? (
          <p className={styles.ruleHint}>{PRESETS_FAILED}</p>
        ) : isStandard === null ? (
          <Skeleton width="var(--space-24)" />
        ) : (
          <>
            <Badge tone="neutral">{isStandard ? 'Standard B/X' : 'Custom'}</Badge>
            {!isStandard && (
              <Button size="sm" variant="secondary" onClick={() => setConfirm(true)}>
                Use standard B/X
              </Button>
            )}
          </>
        )}
      </div>

      <PlayRuleSection
        group="optional"
        title="Optional rules"
        hint="Optional rules from the SRD."
        saving={saving}
        onSave={onSave}
      />
      <PlayRuleSection
        group="house"
        title="House rules"
        hint="Rules that aren't in the SRD."
        saving={saving}
        onSave={onSave}
      />

      {confirm && standard !== undefined && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setConfirm(false);
          }}
          title="Use standard B/X rules of play?"
          description="This sets every rule of play to standard B/X and discards the changes you made."
          confirmLabel="Use standard B/X"
          tone="danger"
          returnFocus={firstRule}
          onConfirm={async () => {
            firstRule.current = rules.current?.querySelector<HTMLElement>('[role="combobox"]') ?? null;
            await save({ ruleset: playRulesOf(standard) });
          }}
        />
      )}
    </div>
  );
}
