/**
 * Quick kits: a shopping list for each class, in the order a new adventurer buys. A kit is a suggestion. The
 * server still checks every purchase and every item to equip when the character is made.
 */
import type { EquipmentSummary } from '../bxapi';
import {
  capitalizeFirst,
  emptyContext,
  equipmentLotSize,
  itemLabel,
  itemPhrase,
  resolveItemNoun,
} from '../text';

/**
 * One line of a kit: the first option the purse covers is bought. A line with `with` is a launcher and its
 * ammunition, which the kit buys together or not at all, because a shot uses up ammunition and a launcher with none
 * can't shoot.
 */
interface KitLine {
  options: string[];
  quantity?: number;
  equip?: boolean;
  /** An item bought with the chosen option, in `lots` lots, on the same terms. */
  with?: { id: string; lots: number };
}

const BASICS: KitLine[] = [
  { options: ['backpack'] },
  { options: ['tinder_box'] },
  { options: ['torch'] },
  { options: ['rations_standard'] },
  { options: ['waterskin'] },
];

const KITS: Record<string, { label: string; lines: KitLine[] }> = {
  fighter: {
    label: 'Soldier',
    lines: [
      { options: ['sword'], equip: true },
      { options: ['chainmail', 'leather'], equip: true },
      { options: ['shield'], equip: true },
      ...BASICS,
      { options: ['rope'] },
      { options: ['dagger'] },
      { options: ['iron_spikes'] },
    ],
  },
  cleric: {
    label: 'Temple acolyte',
    lines: [
      { options: ['mace'], equip: true },
      { options: ['chainmail', 'leather'], equip: true },
      { options: ['shield'], equip: true },
      ...BASICS,
      { options: ['holy_symbol'] },
      { options: ['holy_water'] },
    ],
  },
  magic_user: {
    label: 'Apprentice',
    lines: [
      { options: ['dagger'], equip: true },
      ...BASICS,
      { options: ['oil_flask'], quantity: 2 },
      { options: ['lantern'] },
      { options: ['sack_small'] },
    ],
  },
  thief: {
    label: 'Cutpurse',
    lines: [
      { options: ['leather'], equip: true },
      { options: ['short_sword'], equip: true },
      { options: ['thieves_tools'] },
      ...BASICS,
      { options: ['rope'] },
      { options: ['dagger'] },
      { options: ['iron_spikes'] },
    ],
  },
  dwarf: {
    label: 'Delver',
    lines: [
      { options: ['war_hammer', 'hand_axe'], equip: true },
      { options: ['chainmail', 'leather'], equip: true },
      { options: ['shield'], equip: true },
      ...BASICS,
      { options: ['rope'] },
      { options: ['iron_spikes'] },
      { options: ['crowbar'] },
    ],
  },
  elf: {
    label: 'Wayfarer',
    lines: [
      { options: ['sword'], equip: true },
      { options: ['chainmail', 'leather'], equip: true },
      { options: ['shield'], equip: true },
      ...BASICS,
      { options: ['short_bow'], with: { id: 'arrows', lots: 1 } },
    ],
  },
  halfling: {
    label: 'Hedge scout',
    lines: [
      { options: ['short_sword'], equip: true },
      { options: ['leather'], equip: true },
      { options: ['shield'], equip: true },
      { options: ['sling'], with: { id: 'sling_stones', lots: 20 } },
      ...BASICS,
    ],
  },
};

/** A cart line. `quantity` counts purchase lots, as bxapi sells them. */
export interface CartLine {
  itemId: string;
  quantity: number;
}

/** What applying a kit puts in the cart. */
export interface KitResult {
  cart: CartLine[];
  equip: string[];
  /** The kit's lines the purse couldn't cover, each as what it buys: a launcher and its ammunition are one line. */
  skipped: CartLine[][];
}

/** The name of a class's kit, or `null` when the class has none. */
export function kitLabel(classId: string | null): string | null {
  return classId === null ? null : (KITS[classId]?.label ?? null);
}

/**
 * Fills a cart from a class's kit, buying each line in order while the gold lasts. With unknown gold, it buys
 * the first option of every line.
 *
 * @param classId - The class.
 * @param equipment - The equipment catalog, for prices.
 * @param gold - The gold to spend, or `null` when it isn't known.
 */
export function applyKit(
  classId: string,
  equipment: readonly EquipmentSummary[],
  gold: number | null,
): KitResult {
  const kit = KITS[classId];
  const result: KitResult = { cart: [], equip: [], skipped: [] };
  if (!kit) return result;
  const price = new Map(equipment.map((item) => [item.id, item.cost_gp]));
  let left = gold ?? Number.POSITIVE_INFINITY;
  for (const line of kit.lines) {
    const quantity = line.quantity ?? 1;
    const each = line.with === undefined ? 0 : price.get(line.with.id);
    const extra = each === undefined ? undefined : each * (line.with?.lots ?? 0);
    const choice =
      extra === undefined
        ? undefined
        : line.options.find((id) => {
            const cost = price.get(id);
            return cost !== undefined && cost * quantity + extra <= left;
          });
    if (choice === undefined || extra === undefined) {
      const missed = [
        ...line.options.slice(0, 1).map((itemId) => ({ itemId, quantity: 1 })),
        ...(line.with === undefined ? [] : [{ itemId: line.with.id, quantity: line.with.lots }]),
      ].filter(({ itemId }) => price.has(itemId));
      if (missed.length > 0) result.skipped.push(missed);
      continue;
    }
    left -= (price.get(choice) ?? 0) * quantity + extra;
    result.cart.push({ itemId: choice, quantity });
    if (line.with !== undefined) result.cart.push({ itemId: line.with.id, quantity: line.with.lots });
    if (line.equip) result.equip.push(choice);
  }
  return result;
}

/**
 * The note under the outfit step's kit button after a kit is applied.
 *
 * @param label - The kit's name, from {@link kitLabel}.
 * @param result - What the kit put in the cart.
 * @param equipment - The equipment catalog, for the names of skipped items.
 */
export function describeKit(
  label: string,
  result: KitResult,
  equipment: readonly EquipmentSummary[],
): string {
  // A launcher and its ammunition skipped together read as one line: `a sling and 20 sling stones`.
  return result.skipped.length > 0
    ? `Added what your gold covers, skipping ${result.skipped
        .map((line) =>
          line
            .map(({ itemId, quantity }) =>
              cartPhrase(itemId, quantity, equipment.find((e) => e.id === itemId)?.name).toLowerCase(),
            )
            .join(' and '),
        )
        .join(', ')}.`
    : `Added the ${label.toLowerCase()} kit.`;
}

/**
 * How a cart line reads inside a sentence: "12 torches" for two lots of torches, "a sword" for one.
 *
 * @param itemId - The equipment ID.
 * @param lots - The number of purchase lots.
 * @param name - The catalog name, for an ID the text layer doesn't know.
 */
export function cartPhrase(itemId: string, lots: number, name?: string): string {
  const units = lots * (equipmentLotSize(itemId) ?? 1);
  return capitalizeFirst(itemPhrase(resolveItemNoun(itemId, emptyContext(), { name }), units));
}

/**
 * How a cart line reads in an equipment list, with no leading article: "12 torches", "Chainmail", "Sword".
 *
 * @param itemId - The equipment ID.
 * @param lots - The number of purchase lots.
 * @param name - The catalog name, for an ID the text layer doesn't know.
 */
export function cartLabel(itemId: string, lots: number, name?: string): string {
  const units = lots * (equipmentLotSize(itemId) ?? 1);
  return itemLabel(resolveItemNoun(itemId, emptyContext(), { name }), units);
}
