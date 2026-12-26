/**
 * Which side of a battle a spell is meant for, so a screen can offer its targets in a useful order. Nothing here says
 * whom a spell may target: bxapi judges that, and it accepts either side for most spells.
 */
import type { SpellTemplate } from '../bxapi';

/** A side of a battle, as `TacticalCombatantView.side` names it. */
export type SpellSide = 'party' | 'monsters';

/** What the rules catalog states about one usage of a spell. */
export type CatalogUsage = SpellTemplate['modes'][number];

/** The usage of a spell with the given key, in its normal form or its reverse. */
export function catalogUsage(
  spell: SpellTemplate | null,
  key: string | null | undefined,
  reversed: boolean | undefined,
): CatalogUsage | undefined {
  const form = reversed ? spell?.reversed_form : spell;
  return form?.modes.find((usage) => usage.key === key);
}

/**
 * The side that a usage is meant for, read from its saving throw and its effect in the rules catalog. A usage that
 * allows a saving throw is meant for monsters, whatever its effect.
 *
 * It is `null` when the catalog doesn't tell: a usage with no effect, one that acts on a door or ends magic, or an
 * effect of a kind that this function doesn't know.
 *
 * @param usage - The usage, or `undefined` while the spell's entry hasn't loaded.
 */
export function spellSide(usage: Pick<CatalogUsage, 'effect' | 'save'> | undefined): SpellSide | null {
  const effect = usage?.effect;
  if (!effect) return null;
  if (usage.save) return 'monsters';
  switch (effect.kind) {
    case 'damage':
    case 'kill':
      return 'monsters';
    case 'condition':
      return effect.condition === 'invisible' ? 'party' : 'monsters';
    case 'heal':
    case 'cure':
    case 'restore_life':
    case 'modifiers':
    case 'attach_only':
      return 'party';
    default:
      return null;
  }
}
