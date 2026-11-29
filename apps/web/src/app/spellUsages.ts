/**
 * How a spell's usages take their targets, read from the player view. The battle composer and the character sheet's
 * cast and scroll dialogs both read a usage here, so a change to how bxapi states a usage reaches both.
 *
 * Each dialog keeps its own controls. The sheet's missile pickers start empty, and the composer's start on a target
 * the round preview accepts.
 */
import type { MemberView, PlayerView, SpellModeView } from '@bxvtt/shared/bxapi';

const NO_USAGES: readonly SpellModeView[] = [];

/**
 * The usages of a spell form, from `spell_modes`, or `reversed_spell_modes` for the reverse, in the order the form
 * lists them. A spell the view doesn't list, as in a view from a stored game, has none.
 *
 * @param view - The player view.
 * @param spellId - The spell.
 * @param reversed - Whether the form is the reverse.
 */
export function spellUsages(
  view: Pick<PlayerView, 'spell_modes' | 'reversed_spell_modes'> | null | undefined,
  spellId: string,
  reversed: boolean,
): readonly SpellModeView[] {
  return (reversed ? view?.reversed_spell_modes : view?.spell_modes)?.[spellId] ?? NO_USAGES;
}

/**
 * The usage the player chose, or the form's first usage when the player hasn't chosen or chose a key the form
 * doesn't list, such as a key of the other form.
 */
export function chosenUsage(usages: readonly SpellModeView[], key: string | null): SpellModeView | undefined {
  return usages.find((usage) => usage.key === key) ?? usages[0];
}

/**
 * The option label for each usage of a spell form: the usage's `display_name`, such as "Blind a creature". A form
 * with a single usage has nothing to choose between, and osrlib labels that usage from its key, so its one option
 * takes the form's name instead.
 *
 * @param usages - The usages of the form being cast.
 * @param formName - The name of the form being cast, as the dialog's title names it, such as "Darkness".
 */
export function usageOptions(
  usages: readonly Pick<SpellModeView, 'key' | 'display_name'>[],
  formName: string,
): Array<{ value: string; label: string }> {
  return usages.map((usage) => ({
    value: usage.key,
    label: usages.length === 1 ? formName : usage.display_name,
  }));
}

/**
 * How many targets a member's cast of a usage takes, for a usage that takes one target per missile, from the
 * member's `mode_missile_counts[spell_id][usage.key]`, or `reversed_mode_missile_counts` for the reverse. A view
 * from a game stored before osrlib 2.15 has only `missile_counts`, which gives the count of each spell's first
 * missile usage, so the function falls back to it there.
 *
 * @returns The count, or `null` for any other usage, and for a view recorded before osrlib 2.12, which has no
 *   counts. bxapi then judges the number of targets.
 */
export function memberMissileCount(
  member: Partial<
    Pick<
      MemberView,
      'mode_missile_counts' | 'reversed_mode_missile_counts' | 'missile_counts' | 'reversed_missile_counts'
    >
  >,
  spellId: string,
  reversed: boolean,
  usage: Pick<SpellModeView, 'key' | 'one_target_per_missile'>,
): number | null {
  if (!usage.one_target_per_missile) return null;
  // A member from a stored view can lack either map at run time, whatever the generated type says.
  const modeCounts: Readonly<Record<string, Readonly<Record<string, number>>>> | undefined = reversed
    ? member.reversed_mode_missile_counts
    : member.mode_missile_counts;
  const byUsage = modeCounts?.[spellId];
  // A view that states the spell's usages says which of them take a count, so another usage gets none. A stored
  // view from before osrlib 2.15 has no entry for the spell, and only `missile_counts` states the count of its
  // first missile usage. Delete the fallback once no such view can be restored.
  if (byUsage !== undefined) {
    const count = byUsage[usage.key];
    return typeof count === 'number' ? count : null;
  }
  const firstCounts: Readonly<Record<string, number>> | undefined = reversed
    ? member.reversed_missile_counts
    : member.missile_counts;
  const first = firstCounts?.[spellId];
  return typeof first === 'number' ? first : null;
}

/**
 * How many targets a reading of a usage from a scroll takes, for a usage that takes one target per missile, from
 * `scroll_missile_count`. Every reader sends this many, whatever their level.
 *
 * @returns The count, or `null` for any other usage and for a spell no built-in class casts.
 */
export function scrollMissileCount(
  usage: Pick<SpellModeView, 'one_target_per_missile' | 'scroll_missile_count'>,
): number | null {
  if (!usage.one_target_per_missile) return null;
  return typeof usage.scroll_missile_count === 'number' ? usage.scroll_missile_count : null;
}

/**
 * How a usage takes its targets by ID: `none` for a usage that takes no target, `one` for a single target,
 * `missiles` for one target per missile, and `many` for any number. Whether a battle cast names a group instead is
 * the usage's `target_group`.
 */
export type TargetPlan =
  { kind: 'none' } | { kind: 'one' } | { kind: 'missiles'; count: number } | { kind: 'many' };

/**
 * How a usage takes its targets.
 *
 * @param usage - The usage, from `spellUsages`.
 * @param missiles - How many missiles the cast shoots, from `memberMissileCount` or `scrollMissileCount`. Without
 *   a count, a usage that takes one target per missile takes any number, and bxapi refuses a wrong one.
 */
export function targetPlan(
  usage: Pick<SpellModeView, 'one_target_per_missile' | 'max_targets'>,
  missiles: number | null | undefined,
): TargetPlan {
  if (usage.one_target_per_missile && typeof missiles === 'number' && missiles > 0) {
    return missiles === 1 ? { kind: 'one' } : { kind: 'missiles', count: missiles };
  }
  if (usage.max_targets === 0) return { kind: 'none' };
  if (usage.max_targets === 1) return { kind: 'one' };
  return { kind: 'many' };
}

/** Whether a cast still needs a target before it can go: a target for each missile, or the usage's fewest. */
export function needsTarget(
  usage: Pick<SpellModeView, 'min_targets'>,
  plan: TargetPlan,
  targets: readonly string[],
): boolean {
  if (plan.kind === 'missiles') return targets.length < plan.count;
  return targets.length < usage.min_targets;
}
