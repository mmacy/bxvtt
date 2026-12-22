/** The sheet a referee plans a companion's action from. The playback reads it too, so it imports nothing of the app. */
import type { CompanionView, MemberView } from '@bxvtt/shared/bxapi';
import type { RefereeState } from '@bxvtt/shared/protocol';
import { classCatalogName, magicItemTemplateName } from '@bxvtt/shared/text';

/**
 * The parts of a character sheet that a fight's screens read. A `MemberView` has them all, and {@link companionSheet}
 * builds them for a companion whom the referee controls.
 */
export type ActingMember = Pick<
  MemberView,
  | 'id'
  | 'name'
  | 'class_id'
  | 'class_name'
  | 'level'
  | 'current_hp'
  | 'max_hp'
  | 'conditions'
  | 'inventory'
  | 'memorized_spells'
  | 'spell_book'
> &
  Partial<
    Pick<
      MemberView,
      | 'spell_slots'
      | 'thief_skills'
      | 'reverses_at'
      | 'missile_counts'
      | 'reversed_missile_counts'
      | 'mode_missile_counts'
      | 'reversed_mode_missile_counts'
    >
  >;

type RefereeMember = RefereeState['party']['members'][number];

/** The parts of a class's entry in the rules catalog, or of an adventure's own class, that a sheet is built from. */
export interface ClassParts {
  abilities: ReadonlyArray<{ tag: string }>;
  thief_skills: ReadonlyArray<{ level: number }>;
  progression: ReadonlyArray<{ level: number; spell_slots?: readonly number[] }>;
}

/**
 * What a member's class says that the referee state doesn't: their thief skills and spell slots at their level, and when
 * a caster chooses the form of a spell that reverses, as the player view says it for everyone else.
 *
 * @param member - The member, with the level to read.
 * @param entry - The entry of the member's class.
 */
export function withClass(member: ActingMember, entry: ClassParts): ActingMember {
  const skills = entry.thief_skills.find((row) => row.level === member.level);
  const slots = entry.progression.find((row) => row.level === member.level)?.spell_slots;
  const casts = (tag: string) => entry.abilities.some((ability) => ability.tag === tag);
  return {
    ...member,
    ...(skills === undefined ? {} : { thief_skills: { ...skills } }),
    ...(slots === undefined ? {} : { spell_slots: [...slots] }),
    reverses_at: casts('divine_magic') ? 'cast' : casts('arcane_magic') ? 'memorize' : null,
  };
}

/**
 * The sheet a referee plans a companion's action from, out of the companion's entry in the referee state. It holds the
 * true class and hit points, so pass it only to what a referee with the lens on sees.
 *
 * An enchanted item's entry in the referee state has no name or qualities. What the companion wields takes them from
 * the player view's entry, which shows what the party can see in their hands, and the rest take the catalog's name.
 *
 * @param sheet - The companion's entry in the referee state's `party.members`.
 * @param companion - The companion's entry in the player view.
 */
export function companionSheet(sheet: RefereeMember, companion: CompanionView): ActingMember {
  const { inventory } = sheet;
  const wielded = (inventory?.wielded ?? []).map((item) => {
    if (item.instance_type !== 'magic_item') return item;
    return companion.wielded.find((entry) => entry['instance_id'] === item.instance_id) ?? item;
  });
  const items = (inventory?.items ?? []).map((item) =>
    item.instance_type === 'magic_item' ? { ...item, name: magicItemTemplateName(item.template_id) } : item,
  );
  const built: ActingMember = {
    id: companion.id,
    name: companion.name,
    class_id: sheet.class_id,
    class_name: sheet.custom_class?.name ?? classCatalogName(sheet.class_id) ?? '',
    level: sheet.level,
    current_hp: sheet.current_hp,
    max_hp: sheet.max_hp,
    conditions: [...new Set(sheet.conditions.map((condition) => condition.condition))],
    inventory: { ...inventory, items, wielded },
    memorized_spells: sheet.memorized_spells.map((spell) => ({ ...spell })),
    spell_book: [...sheet.spell_book],
  };
  // The rules catalog has no entry for an adventure's own class. Its definition is on the sheet.
  return sheet.custom_class == null ? built : withClass(built, sheet.custom_class);
}

/**
 * The sheet of a companion whom the referee controls, or `null` without the referee state, which is so for a player
 * and with the lens off.
 */
export function sheetOfCompanion(
  companion: CompanionView,
  referee: Pick<RefereeState, 'party'> | null | undefined,
): ActingMember | null {
  const sheet = referee?.party.members.find((member) => member.id === companion.id);
  return sheet === undefined ? null : companionSheet(sheet, companion);
}
