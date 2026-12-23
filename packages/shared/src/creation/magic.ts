/** The parts of a class's entry in bxapi's catalog that say what magic the class casts. */
export interface MagicClass {
  id: string;
  abilities: readonly { tag: string; params?: unknown }[];
}

/** A spell list the class casts from, read from its magic ability, and whether the magic is arcane. */
export interface ClassMagic {
  kind: 'arcane' | 'divine';
  spellList: string;
}

/**
 * The magic a class casts, from the `arcane_magic` or `divine_magic` special ability in its entry.
 *
 * @param detail - The class entry.
 * @returns The kind and spell list, or `null` for a class that casts no spells.
 */
export function classMagic(detail: MagicClass | null | undefined): ClassMagic | null {
  if (!detail) return null;
  for (const ability of detail.abilities) {
    if (ability.tag !== 'arcane_magic' && ability.tag !== 'divine_magic') continue;
    const params = ability.params as Record<string, unknown> | undefined;
    const list = typeof params?.spell_list === 'string' ? params.spell_list : detail.id;
    return { kind: ability.tag === 'arcane_magic' ? 'arcane' : 'divine', spellList: list };
  }
  return null;
}
