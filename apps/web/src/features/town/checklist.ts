/**
 * The "ready for the dungeon?" checklist. It reads what the party carries and suggests what a party usually
 * wants before it leaves. Nothing here is a rule: every line is advice, and the party can go without any of it.
 */
import type { MemberView, SuppliesView } from '@bxvtt/shared/bxapi';
import { count, joinList } from '@bxvtt/shared/text';
import { countCarried, readInventory } from './inventory';

/** One line of advice. */
export interface Suggestion {
  /** A stable key for the line. */
  key: 'spells' | 'light' | 'tinder' | 'rations' | 'water' | 'rope';
  /** What to carry, such as "Light source". The leave dialog lists it when the line is not covered. */
  title: string;
  /** Whether someone in the party carries it. */
  covered: boolean;
  /** Who carries it, or why it matters when nobody does. Empty when there is nothing to add. */
  detail: string;
  /** What a screen reader hears after the title, when "nobody has it yet" doesn't fit. */
  status?: string;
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
 * Builds the checklist from the party's packs. With the hunger rule on, the rations line also needs the party's
 * rations to last a day, and a waterskin line follows it, both read from the player view's `supplies`.
 *
 * @param party - The party in marching order.
 * @param spellsAdvice - What to say about casters with spells to prepare, or nothing when there are none.
 * @param food - The player view's supplies and the game's hunger rule.
 */
export function readinessChecklist(
  party: readonly MemberView[],
  spellsAdvice?: { detail: string; status: string },
  food: ChecklistSupplies = { supplies: null, hunger: false },
): Suggestion[] {
  const light = carriers(party, LIGHT_IDS);
  const tinder = carriers(party, ['tinder_box']);
  const rations = carriers(party, RATION_IDS);
  const rope = carriers(party, ['rope']);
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
            search: '',
          },
        ];
  return [
    ...spells,
    {
      key: 'light',
      title: 'Light source',
      covered: light.length > 0,
      detail:
        light.length > 0
          ? `${carry(light)} torches or a lantern.`
          : 'Bring torches or a lantern to see underground.',
      search: 'torch',
    },
    {
      key: 'tinder',
      title: 'Tinder box',
      covered: tinder.length > 0,
      detail:
        tinder.length > 0
          ? `${carry(tinder)} a tinder box.`
          : 'You need a tinder box to light torches and lanterns.',
      search: 'tinder',
    },
    rationsLine(party, rations, food),
    ...waterLine(party, food),
    {
      key: 'rope',
      title: 'Rope',
      covered: rope.length > 0,
      detail: rope.length > 0 ? `${carry(rope)} rope.` : 'Bring rope for pits, ledges, and climbing.',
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
  const line = { key: 'rations', title: 'Rations', search: 'rations' } as const;
  if (rations.length === 0)
    return { ...line, covered: false, detail: 'Pack food for multi-day expeditions.' };
  const supplies = food.supplies;
  if (food.hunger && supplies !== null) {
    if (supplies.food_days === 0 && supplies.food_short_first_ids.length > 0) {
      return {
        ...line,
        covered: false,
        detail: `${goHungry(party, supplies.food_short_first_ids)} on the first day out of town.`,
        status: 'too few',
      };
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
  const line = { key: 'water', title: 'Waterskin', search: 'waterskin' } as const;
  if (supplies.water_short_ids.length > 0)
    return [{ ...line, covered: false, detail: 'Everyone goes thirsty on the first day out of town.' }];
  const waterskins = carriers(party, ['waterskin']);
  const detail =
    waterskins.length === 0
      ? ''
      : waterskins.length === 1
        ? `${carry(waterskins)} a waterskin.`
        : `${carry(waterskins)} waterskins.`;
  return [{ ...line, covered: true, detail }];
}

/** The suggestions nobody in the party covers. */
export function gaps(checklist: readonly Suggestion[]): Suggestion[] {
  return checklist.filter((suggestion) => !suggestion.covered);
}
