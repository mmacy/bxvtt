/**
 * The "ready for the dungeon?" checklist. It reads who is hurt, who has spells to prepare, and what the party carries.
 * Nothing here is a rule: the party can go without any of it.
 */
import type { MemberView, SuppliesView } from '@bxvtt/shared/bxapi';
import { count, joinList } from '@bxvtt/shared/text';
import { countCarried, readInventory } from './inventory';
import { healthLines } from './members';

/** One line of the checklist. */
export interface Suggestion {
  /** A stable key for the line. */
  key: 'health' | 'spells' | 'light' | 'tinder' | 'rations' | 'water' | 'rope';
  /** What to check, such as "Light source". */
  title: string;
  /** Whether someone in the party carries it. */
  covered: boolean;
  /** Who carries it, or who goes without. Empty when there is nothing to add. */
  detail: string;
  /** What a screen reader hears after the title, when "missing" doesn't fit. Empty when the title says it all. */
  status?: string;
  /** What the check found, as a sentence. The **Set out** dialog says it when the line is not covered. */
  gap: string;
  /** Text to search the outfitter for when the line is not covered. */
  search: string;
}

const LIGHT_IDS = ['torch', 'lantern'] as const;
const RATION_IDS = ['rations_standard', 'rations_iron'] as const;

/**
 * The living members who carry one of the items. A dead member's pack is of use only after someone takes from it,
 * so it doesn't count, as `PlayerView.supplies` doesn't count it either.
 */
function carriers(party: readonly MemberView[], ids: readonly string[]): string[] {
  return party
    .filter((member) => {
      if (member.conditions.includes('dead')) return false;
      const inventory = readInventory(member);
      return ids.some((id) => countCarried(inventory, id) > 0);
    })
    .map((member) => member.name);
}

/**
 * What the check found when no living member carries one of the items. A dead member can still have one in their pack,
 * which the party brought home with them.
 */
function noneCarried(party: readonly MemberView[], ids: readonly string[], what: string): string {
  const onTheDead = party.some(
    (member) =>
      member.conditions.includes('dead') && ids.some((id) => countCarried(readInventory(member), id) > 0),
  );
  return `${onTheDead ? 'Only the dead carry' : 'Nobody carries'} ${what}.`;
}

/** The verb for a list of carriers: "Brenna carries", "Brenna and Tamsin carry". */
function carry(list: readonly string[]): string {
  return `${joinList([...list])} ${list.length === 1 ? 'carries' : 'carry'}`;
}

/** The names of the members with these ids, with the verb: "Clarence goes", "Flarg and Clarence go". */
function goHungry(party: readonly MemberView[], ids: readonly string[]): string {
  const list = ids.map((id) => party.find((member) => member.id === id)?.name ?? 'A party member');
  return `${joinList(list)} ${list.length === 1 ? 'goes' : 'go'} hungry`;
}

/** What the food and water lines read from the player view, as the supply badges do. */
export interface ChecklistSupplies {
  /** The player view's `supplies`, or `null` for a view that states none. */
  supplies: SuppliesView | null;
  /** Whether the game's hunger rule is on (`Ruleset.deprivation_penalties`). */
  hunger: boolean;
}

/**
 * Builds the checklist from the party's health and packs. The health line shows only while someone needs a temple. With
 * the hunger rule on, the rations line also needs the party's
 * rations to last a day, and a waterskin line follows it, both read from the player view's `supplies`.
 *
 * @param party - The party in marching order.
 * @param spellsAdvice - What to say about casters with spells to prepare, or nothing when there are none.
 * @param food - The player view's supplies and the game's hunger rule.
 * @param told - The IDs of the dead whom something else on the page names, so the health line leaves them out.
 */
export function readinessChecklist(
  party: readonly MemberView[],
  spellsAdvice?: { detail: string; status: string },
  food: ChecklistSupplies = { supplies: null, hunger: false },
  told: readonly string[] = [],
): Suggestion[] {
  const light = carriers(party, LIGHT_IDS);
  const tinder = carriers(party, ['tinder_box']);
  const rations = carriers(party, RATION_IDS);
  const rope = carriers(party, ['rope']);
  const health = healthLines(
    party.filter((member) => !(told.includes(member.id) && member.conditions.includes('dead'))),
  ).join(' ');
  const spells: Suggestion[] =
    spellsAdvice === undefined
      ? []
      : [
          {
            key: 'spells',
            title: 'Spells to prepare',
            covered: false,
            detail: spellsAdvice.detail,
            status: spellsAdvice.status,
            gap: spellsAdvice.detail,
            search: '',
          },
        ];
  return [
    ...(health === ''
      ? []
      : [
          {
            key: 'health' as const,
            title: health,
            covered: false,
            detail: '',
            status: '',
            gap: health,
            search: '',
          },
        ]),
    ...spells,
    {
      key: 'light',
      title: 'Light source',
      covered: light.length > 0,
      detail: light.length > 0 ? `${carry(light)} torches or a lantern.` : '',
      gap: noneCarried(party, LIGHT_IDS, 'torches or a lantern'),
      search: 'torch',
    },
    {
      key: 'tinder',
      title: 'Tinder box',
      covered: tinder.length > 0,
      detail: tinder.length > 0 ? `${carry(tinder)} a tinder box.` : '',
      gap: noneCarried(party, ['tinder_box'], 'a tinder box'),
      search: 'tinder',
    },
    rationsLine(party, rations, food),
    ...waterLine(party, food),
    {
      key: 'rope',
      title: 'Rope',
      covered: rope.length > 0,
      detail: rope.length > 0 ? `${carry(rope)} rope.` : '',
      gap: noneCarried(party, ['rope'], 'rope'),
      search: 'rope',
    },
  ];
}

/**
 * The rations line. Someone carrying rations covers it, and with the hunger rule on, only when the party's rations
 * last a day (`food_days`). Otherwise it names the members in `food_short_first_ids`, who go hungry first.
 */
function rationsLine(
  party: readonly MemberView[],
  rations: readonly string[],
  food: ChecklistSupplies,
): Suggestion {
  const gap = noneCarried(party, RATION_IDS, 'rations');
  const line = { key: 'rations', title: 'Rations', gap, search: 'rations' } as const;
  if (rations.length === 0) return { ...line, covered: false, detail: '' };
  const supplies = food.supplies;
  if (food.hunger && supplies !== null) {
    if (supplies.food_days === 0 && supplies.food_short_first_ids.length > 0) {
      const hungry = `${goHungry(party, supplies.food_short_first_ids)} on the first day out of town.`;
      return { ...line, covered: false, detail: hungry, status: 'too few', gap: hungry };
    }
    if (supplies.food_days > 0)
      return {
        ...line,
        covered: true,
        detail: `The party's rations last ${count(supplies.food_days, 'day')}.`,
      };
  }
  return { ...line, covered: true, detail: `${carry(rations)} rations.` };
}

/**
 * The waterskin line, with the hunger rule on and a view that states who goes thirsty (`water_short_ids`). One
 * waterskin waters the whole party, so the list names every member or nobody. Nothing otherwise.
 */
function waterLine(party: readonly MemberView[], food: ChecklistSupplies): Suggestion[] {
  const supplies = food.supplies;
  // A view from osrlib 2.16.0 or earlier states no water fields.
  if (!food.hunger || supplies === null || !('water_short_ids' in supplies)) return [];
  const gap = 'Everyone goes thirsty on the first day out of town.';
  const line = { key: 'water', title: 'Waterskin', gap, search: 'waterskin' } as const;
  if (supplies.water_short_ids.length > 0) return [{ ...line, covered: false, detail: gap }];
  const waterskins = carriers(party, ['waterskin']);
  const detail =
    waterskins.length === 0
      ? ''
      : waterskins.length === 1
        ? `${carry(waterskins)} a waterskin.`
        : `${carry(waterskins)} waterskins.`;
  return [{ ...line, covered: true, detail }];
}

/** The lines that nothing covers. */
export function gaps(checklist: readonly Suggestion[]): Suggestion[] {
  return checklist.filter((suggestion) => !suggestion.covered);
}
