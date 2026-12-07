/**
 * What a level's wandering monster settings say, read the same way on every screen that shows them. A screen
 * words the check with `wanderingCheckLine` from `@bxvtt/shared/text`.
 */

/** The settings of a level's wandering monster check, as far as a screen reads them. */
export interface WanderingSettings {
  /** `false` keeps wandering monsters off the level. A document written before `enabled` existed leaves it out. */
  enabled?: boolean | null;
}

/**
 * Whether the level's referee turned its wandering monster checks off, so bxapi brings no wandering monsters to it.
 * Only `enabled: false` does. A level with a chance of 0 still checks: bxapi brings monsters after noise or under
 * bright light. A level with no `wandering` at all, which a sample read from its file can be, isn't off.
 *
 * @param wandering - The level's `wandering`, or nothing when the document lacks it.
 */
export function checksOff(wandering: WanderingSettings | null | undefined): boolean {
  return wandering?.enabled === false;
}

/**
 * W-09 and W-16: the label of a level's own wandering table when it adds a name, and `null` when it doesn't. A label
 * that repeats the level's label or the dungeon's name says nothing new.
 *
 * @param tableLabel - The table's own `label`.
 * @param levelLabel - The level's label, such as its name or "Level 2".
 * @param dungeonName - The dungeon's name.
 */
export function ownTableLabel(
  tableLabel: string | null | undefined,
  levelLabel: string,
  dungeonName: string | null | undefined,
): string | null {
  const label = tableLabel?.trim() ?? '';
  return label !== '' && label !== levelLabel && label !== dungeonName ? label : null;
}

/** The level's label outside a sentence: its name as written, or "Level 2" when it has none. */
export function levelLabelOf(level: { number: number; name?: string | null }): string {
  const name = level.name?.trim() ?? '';
  return name === '' ? `Level ${level.number}` : name;
}
