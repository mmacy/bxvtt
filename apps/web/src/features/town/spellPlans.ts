/**
 * What each caster prepares when the party rests before it sets out. A caster with one way to fill their slots gets those
 * spells, and a caster with a real choice makes it in the sheet's own dialog. The view states the slots, the spells, and
 * their levels, and bxapi decides whether a preparation is legal.
 */
import type { MemberView, PlayerView } from '@bxvtt/shared/bxapi';
import { capitalizeFirst, joinList, spellFormName, type TextContext } from '@bxvtt/shared/text';

/** One caster's preparation. */
export interface SpellPlan {
  member: MemberView;
  /** The spells to prepare, one ID for each copy, or `null` when the caster has a choice to make. */
  spells: readonly string[] | null;
}

/**
 * Plans one caster's spells. At each level, a single spell fills every slot, and as many spells as slots fill one each.
 * Anything else is a choice.
 *
 * @param member - The caster.
 * @param levels - The view's `spell_levels`.
 */
export function spellPlan(member: MemberView, levels: PlayerView['spell_levels']): SpellPlan {
  const spells: string[] = [];
  for (const [index, slots] of member.spell_slots.entries()) {
    const known = member.preparable_spells.filter((id) => levels[id] === index + 1);
    const [only] = known;
    if (slots === 0 || only === undefined) continue;
    if (known.length === 1) spells.push(...Array.from({ length: slots }, () => only));
    else if (known.length === slots) spells.push(...known);
    else return { member, spells: null };
  }
  return { member, spells: spells.length === 0 ? null : spells };
}

/** The line about one caster in the **Set out** dialog, such as "Thalion prepares Sleep." */
export function spellPlanText({ member, spells }: SpellPlan, ctx: TextContext): string {
  if (spells !== null) {
    const names = [...new Set(spells)].map((id) => capitalizeFirst(spellFormName(id, false, ctx)));
    return `${member.name} prepares ${joinList(names)}.`;
  }
  // The strings have no line for a caster who has a choice and has slept, so the banner's sentence serves.
  return member.needs_sleep_to_prepare
    ? `${member.name} chooses spells after the rest.`
    : `${member.name} can prepare spells now.`;
}
