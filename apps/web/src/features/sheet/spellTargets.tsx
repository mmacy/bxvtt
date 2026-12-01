/**
 * The target controls of a spell cast outside battle, shared by the cast dialog and the scroll dialog. Each usage's
 * `SpellModeView` states how many targets it takes and whether a cell or a door may be one, and `targetPlan` in
 * `@/app` reads it, so the controls follow it.
 */
import type { DoorTargetView, SpellModeView } from '@bxvtt/shared/bxapi';
import type { TargetPlan } from '@/app';
import { Checkbox, Field, Select } from '@/ui';
import styles from './sheet.module.css';

/** One creature or place a spell can go at. */
export interface TargetOption {
  value: string;
  label: string;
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

/** The reason a door spell can't go: no door beside the party is closed. */
export const NO_CLOSED_DOOR = "There's no closed door beside the party.";

/**
 * The doors a door spell can go at: each closed door in the view's `door_targets`, in the view's order. The value
 * is the door's `ref` exactly as bxapi gave it.
 *
 * @param doors - The view's `door_targets`, which a view from an older engine lacks.
 */
export function doorOptions(doors: readonly DoorTargetView[] | undefined): TargetOption[] {
  return (doors ?? [])
    .filter((door) => !door.door_open)
    .map((door) => ({ value: door.ref, label: `The door to the ${door.direction}` }));
}

/** What a cast offers for a usage: how it takes targets, the options, and whether the options are doors. */
export interface UsageTargets {
  /** How the usage takes its targets, or `null` when the dialog asks for none. */
  plan: TargetPlan | null;
  options: TargetOption[];
  /** Whether the usage takes a door (`accepts_doors`), so the control reads "Door". */
  doors: boolean;
}

/**
 * What a cast offers for a usage, from how many targets bxapi says it takes (`plan`) and, for a usage the referee
 * resolves, what the usage is aimed at (`manual_target`). The session checks no target of a manual usage, so
 * `manual_target` is what tells the dialog whether to ask for one:
 *
 * - `none` and `caster`: no target controls, and the cast sends no targets.
 * - `creature`: a single choice among the creatures, so the referee sees whom the caster named.
 * - `object_or_place`: a single choice of the party's cell, the only place a target can name, or nothing in town.
 * - Anything else, including a manual usage whose author left the field out: the usual controls for `plan`.
 *
 * A usage whose `accepts_doors` is true takes one door, from `door_targets`.
 *
 * @param mode - The usage.
 * @param plan - How the usage takes its targets, from `targetPlan`.
 * @param creatures - The creatures the caster can name.
 * @param cell - The party's cell reference, or `null` outside a dungeon.
 * @param doors - The view's `door_targets`.
 * @returns The plan, which is `null` when the dialog asks for no target, and the options to choose from.
 */
export function usageTargets(
  mode: SpellModeView,
  plan: TargetPlan,
  creatures: readonly TargetOption[],
  cell: string | null,
  doors?: readonly DoorTargetView[],
): UsageTargets {
  // A view from an older engine has no `accepts_doors`.
  if (mode.accepts_doors === true) return { plan: { kind: 'one' }, options: doorOptions(doors), doors: true };
  if (mode.manual) {
    switch (mode.manual_target) {
      case 'none':
      case 'caster':
        return { plan: null, options: [], doors: false };
      case 'creature':
        return { plan: { kind: 'one' }, options: [...creatures], doors: false };
      case 'object_or_place':
        return cell === null
          ? { plan: null, options: [], doors: false }
          : {
              plan: { kind: 'one' },
              options: [{ value: cell, label: 'Where the party stands' }],
              doors: false,
            };
      default:
        break;
    }
  }
  return { plan, options: targetOptions(mode, creatures, cell), doors: false };
}

/**
 * The targets to send for a usage, from what the player chose. A door spell with one closed door beside the party
 * goes at that door until the player chooses.
 */
export function usageChosenTargets(targets: UsageTargets, chosen: readonly string[]): string[] {
  const { plan, options, doors } = targets;
  if (plan === null) return [];
  const picked = chosenTargets(plan, options, chosen);
  const [only] = options;
  if (doors && picked.length === 0 && options.length === 1 && only !== undefined) return [only.value];
  return picked;
}

/**
 * Why the cast button is disabled for a usage's targets, or `null` when the targets are enough.
 *
 * @param targets - What the cast offers, from `usageTargets`.
 * @param missing - Whether the cast still needs a target, from `needsTarget`.
 */
export function targetsReason(targets: UsageTargets, missing: boolean): string | null {
  if (!missing) return null;
  if (!targets.doors) return 'Choose a target first.';
  return targets.options.length === 0 ? NO_CLOSED_DOOR : 'Choose a door.';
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

/** The target controls for one usage. */
export function SpellTargets({
  plan,
  options,
  targets,
  chosen,
  onChange,
  affects,
  doors = false,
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
  /** Whether the options are doors, from `usageTargets`. */
  doors?: boolean;
}) {
  switch (plan.kind) {
    case 'none':
      return <p className={styles.note}>The spell affects {affects}.</p>;
    case 'one':
      if (doors)
        return (
          <Field label="Door">
            <Select
              value={targets[0] ?? ''}
              onValueChange={(value) => onChange([value])}
              options={[...options]}
              placeholder="Choose a door"
              disabled={options.length === 0}
              disabledReason={options.length === 0 ? NO_CLOSED_DOOR : undefined}
            />
          </Field>
        );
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
