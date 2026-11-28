/**
 * The target controls of a spell cast outside battle, shared by the cast dialog and the scroll dialog. Each usage's
 * `SpellModeView` states how many targets it takes and whether a cell may be one, so the controls follow it.
 */
import type { SpellModeView } from '@bxvtt/shared/bxapi';
import { Checkbox, Field, Select } from '@/ui';
import styles from './sheet.module.css';

/** One creature or place a spell can go at. */
export interface TargetOption {
  value: string;
  label: string;
}

/**
 * The control a usage's targets take: `none` for a usage that takes no target, `one` for a single target, `missiles`
 * for one picker per missile, and `many` for any number.
 */
export type TargetPlan =
  { kind: 'none' } | { kind: 'one' } | { kind: 'missiles'; count: number } | { kind: 'many' };

/**
 * How a usage takes its targets.
 *
 * @param mode - The usage, from `spell_modes` or `reversed_spell_modes`.
 * @param missiles - How many missiles the cast shoots, from `missile_counts` or the usage's `scroll_missile_count`.
 *   Without a count, a usage that takes one target per missile takes any number, and bxapi refuses a wrong one.
 */
export function targetPlan(mode: SpellModeView, missiles: number | null | undefined): TargetPlan {
  if (mode.one_target_per_missile && typeof missiles === 'number' && missiles > 0) {
    return missiles === 1 ? { kind: 'one' } : { kind: 'missiles', count: missiles };
  }
  if (mode.max_targets === 0) return { kind: 'none' };
  if (mode.max_targets === 1) return { kind: 'one' };
  return { kind: 'many' };
}

/**
 * The options a usage can go at: the creatures, and the party's cell when the usage accepts a cell.
 *
 * @param mode - The usage.
 * @param creatures - The creatures the caster can name.
 * @param cell - The party's cell reference, or `null` outside a dungeon.
 */
export function targetOptions(
  mode: SpellModeView,
  creatures: readonly TargetOption[],
  cell: string | null,
): TargetOption[] {
  return [
    ...creatures,
    ...(mode.accepts_cells && cell ? [{ value: cell, label: 'Where the party stands' }] : []),
  ];
}

/**
 * The targets to send, from what the player chose. A choice the options no longer offer, such as the cell after a
 * switch to a usage that works only on creatures, is dropped. Each missile picker starts empty, because outside a
 * battle the first option is a party member.
 */
export function chosenTargets(
  plan: TargetPlan,
  options: readonly TargetOption[],
  chosen: readonly string[],
): string[] {
  const offered = (value: string | undefined): value is string =>
    value !== undefined && options.some((o) => o.value === value);
  switch (plan.kind) {
    case 'none':
      return [];
    case 'one':
      return offered(chosen[0]) ? [chosen[0]] : [];
    case 'missiles':
      return chosen.slice(0, plan.count).filter(offered);
    case 'many':
      return chosen.filter(offered);
  }
}

/** Whether the cast still needs a target before it can go. */
export function needsTarget(mode: SpellModeView, plan: TargetPlan, targets: readonly string[]): boolean {
  if (plan.kind === 'missiles') return targets.length < plan.count;
  return targets.length < mode.min_targets;
}

/** The target controls for one usage. */
export function SpellTargets({
  plan,
  options,
  targets,
  chosen,
  onChange,
  affects,
}: {
  plan: TargetPlan;
  options: readonly TargetOption[];
  /** The targets as `chosenTargets` returns them. */
  targets: readonly string[];
  /** What the player chose, by picker, which the missile pickers show. */
  chosen: readonly string[];
  onChange: (targets: string[]) => void;
  /** Who a usage that takes no target affects, such as the caster's name. */
  affects: string;
}) {
  switch (plan.kind) {
    case 'none':
      return <p className={styles.note}>The spell affects {affects}.</p>;
    case 'one':
      return (
        <Field label="Target">
          <Select
            value={targets[0] ?? ''}
            onValueChange={(value) => onChange([value])}
            options={[...options]}
            placeholder="Choose a target"
          />
        </Field>
      );
    case 'missiles':
      return (
        <fieldset className={styles.section}>
          <legend className={styles.slotLabel}>Missiles</legend>
          {Array.from({ length: plan.count }, (_, i) => (
            <Select
              key={i}
              size="sm"
              aria-label={`Missile ${i + 1}`}
              value={options.some((o) => o.value === chosen[i]) ? (chosen[i] ?? '') : ''}
              onValueChange={(value) =>
                onChange(
                  Array.from({ length: plan.count }, (_, at) => (at === i ? value : (chosen[at] ?? ''))),
                )
              }
              options={[...options]}
              placeholder="Choose a target"
            />
          ))}
        </fieldset>
      );
    case 'many':
      return (
        <fieldset className={styles.section}>
          <legend className={styles.slotLabel}>Targets</legend>
          {options.map((o) => (
            <Checkbox
              key={o.value}
              label={o.label}
              checked={targets.includes(o.value)}
              onCheckedChange={(checked) =>
                onChange(checked ? [...targets, o.value] : targets.filter((t) => t !== o.value))
              }
            />
          ))}
        </fieldset>
      );
  }
}
