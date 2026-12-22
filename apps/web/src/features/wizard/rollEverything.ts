/**
 * Roll everything: the wizard's own steps, driven for the player. It rolls the ability scores (again while the
 * table allows a reroll and no class qualifies), picks a class at random, takes the defaults of the optional
 * steps, rolls hit points and gold, and buys the class's kit. Every roll is bxapi's, made through the routes the
 * steps call, so every table rule still applies. The only choices made here are the table's: which class, which
 * alignment, and which first spell.
 */
import type { EquipmentSummary, SpellSummary } from '@bxvtt/shared/bxapi';
import type { BxvttClient } from '@bxvtt/shared/client';
import type { AbilityRoll, StartingRolls } from '@bxvtt/shared/protocol';
import type { ClassDetail } from '@/app';
import {
  ALIGNMENTS,
  emptyDraft,
  requestFromDraft,
  startingRollRequest,
  type StepId,
  type WizardDraft,
} from './draft';
import { applyKit, kitLabel, type KitResult } from './kits';
import { offersNewScores, rerollOffer } from './RollStep';
import { checkProblem, type WizardProblem } from './server';
import { classMagic, readScores, spellSlotsAt, xpModifierFor } from './tables';

/**
 * The most rolls one run makes. A table with no reroll limit would otherwise roll until a class qualifies, which
 * takes a handful of rolls at most. This only stops a table that never qualifies.
 */
export const MAX_ROLLS = 30;

/** The API methods the run calls. */
export type RollEverythingApi = Pick<
  BxvttClient,
  'rollAbilities' | 'rollHitPoints' | 'rollStartingGold' | 'checkCharacter'
>;

/** A function that returns a number from 0 up to, and not including, 1, as `Math.random` does. */
export type Random = () => number;

/**
 * The adventuring classes that the roll may take. bxapi lists a class with no levels, the normal human, as one that
 * any scores may take, and a player's character is an adventurer.
 */
function eligibleClasses(
  roll: Pick<AbilityRoll, 'eligible_class_ids'>,
  details: ReadonlyMap<string, ClassDetail>,
): string[] {
  return roll.eligible_class_ids.filter((id) => details.get(id)?.max_level !== 0);
}

/**
 * The classes a roll qualifies for. bxapi states which classes the scores may take (`eligible_class_ids`), and
 * each class's experience modifier for the scores (`xp_tiers`, which set the percentage from the prime
 * requisites' scores). A class qualifies when the roll may take it and its experience modifier is not a penalty.
 *
 * @param roll - The ability roll as the server answered it.
 * @param details - The classes' full entries, by ID. A class without an entry doesn't qualify.
 * @returns The class IDs, in the order of `eligible_class_ids`.
 */
export function qualifyingClasses(
  roll: Pick<AbilityRoll, 'scores' | 'eligible_class_ids'>,
  details: ReadonlyMap<string, ClassDetail>,
): string[] {
  const scores = readScores(roll.scores);
  if (scores === null) return [];
  return eligibleClasses(roll, details).filter((id) => {
    const detail = details.get(id);
    return detail !== undefined && xpModifierFor(detail, scores) >= 0;
  });
}

/** One item of a list, chosen uniformly. The list must not be empty. */
export function pickOne<T>(items: readonly T[], random: Random): T {
  const index = Math.min(items.length - 1, Math.floor(random() * items.length));
  return items[index] as T;
}

/** Up to `count` distinct items of a list, chosen uniformly. */
export function pickSome<T>(items: readonly T[], count: number, random: Random): T[] {
  const pool = [...items];
  const chosen: T[] = [];
  while (chosen.length < count && pool.length > 0) {
    const index = Math.min(pool.length - 1, Math.floor(random() * pool.length));
    chosen.push(...pool.splice(index, 1));
  }
  return chosen;
}

/**
 * The class to play: a random one of the classes the roll qualifies for, or, when none qualifies, a random one of
 * the classes the roll may take.
 *
 * @returns The class ID, or `null` when the roll may take no class.
 */
export function chooseClass(
  roll: Pick<AbilityRoll, 'scores' | 'eligible_class_ids'>,
  details: ReadonlyMap<string, ClassDetail>,
  random: Random,
): string | null {
  const qualifying = qualifyingClasses(roll, details);
  if (qualifying.length > 0) return pickOne(qualifying, random);
  const eligible = eligibleClasses(roll, details);
  return eligible.length > 0 ? pickOne(eligible, random) : null;
}

/**
 * Whether to roll again: no class qualifies and the table lets the player roll new scores now. The server counts the
 * rerolls and bxapi judges a sub-par roll, so this reads the answers the roll carries.
 */
export function shouldReroll(roll: AbilityRoll, details: ReadonlyMap<string, ClassDetail>): boolean {
  return qualifyingClasses(roll, details).length === 0 && offersNewScores(rerollOffer(roll));
}

/** What a run needs to know, and the places it reports to as each step lands. */
export interface RollEverythingOptions {
  api: RollEverythingApi;
  tableId: string;
  random: Random;
  /** The classes' full entries, by ID. */
  classes: ReadonlyMap<string, ClassDetail>;
  equipment: readonly EquipmentSummary[];
  spells: readonly SpellSummary[];
  /** Called with each ability roll as it comes back. */
  onRoll: (roll: AbilityRoll) => void;
  /** Called with the choices the run makes, as a change to the draft. */
  onChoices: (change: Partial<WizardDraft>) => void;
  /** Called with the answer of each starting roll, for the ability roll with this ID. */
  onStartingRolls: (rollId: string, rolls: StartingRolls) => void;
  /** Whether the player closed the wizard, which ends the run before its next request. */
  cancelled: () => boolean;
}

/** How a run ended. */
export type RollEverythingResult =
  /** Every step is filled. `kit` is what the class's kit bought, or `null` for a class without a kit. */
  | { status: 'done'; kit: (KitResult & { label: string }) | null }
  /** The roll may take no class, and the table allows no new roll. The roll step says so. */
  | { status: 'no_class' }
  | { status: 'cancelled' }
  /** The server refused the choices so far. `problem.step` is the step that fixes it. */
  | { status: 'refused'; problem: WizardProblem }
  /** A request failed on `step`, with `error` as the wizard explains any failed request. */
  | { status: 'failed'; step: StepId; error: unknown };

/**
 * Runs the wizard's steps for the player, up to the review step where they name the character.
 *
 * @param options - The API, the table, the catalogs, the random source, and where to report each step.
 */
export async function rollEverything(options: RollEverythingOptions): Promise<RollEverythingResult> {
  const { api, tableId, random, classes, equipment, spells } = options;
  let step: StepId = 'roll';
  try {
    // The roll, again while no class qualifies and the table allows a reroll.
    let roll = await api.rollAbilities(tableId);
    options.onRoll(roll);
    for (let rolls = 1; rolls < MAX_ROLLS && shouldReroll(roll, classes); rolls += 1) {
      if (options.cancelled()) return { status: 'cancelled' };
      roll = await api.rollAbilities(tableId);
      options.onRoll(roll);
    }
    if (options.cancelled()) return { status: 'cancelled' };

    step = 'class';
    const classId = chooseClass(roll, classes, random);
    if (classId === null) return { status: 'no_class' };
    const detail = classes.get(classId);

    // The optional steps take what a player gets by pressing Continue: no trade, no extra languages. The alignment
    // has no default, and an arcane caster has no first spell until one is chosen, so those two are random.
    step = 'identity';
    const magic = classMagic(detail);
    const bookSize = magic?.kind === 'arcane' ? (spellSlotsAt(detail, 1)[0] ?? 0) : 0;
    const firstSpells =
      magic?.kind === 'arcane'
        ? spells.filter((spell) => spell.spell_list === magic.spellList && spell.level === 1)
        : [];
    const draft: WizardDraft = {
      ...emptyDraft(),
      step: 'roll',
      roll,
      classId,
      alignment: pickOne(ALIGNMENTS, random),
      spells: pickSome(firstSpells, bookSize, random).map((spell) => spell.id),
    };
    options.onChoices({ classId, alignment: draft.alignment, spells: draft.spells });
    const refusal = await checkProblem(
      api,
      requestFromDraft(draft, { withoutOutfit: true, placeholderName: true }),
      'identity',
    );
    if (refusal !== null) return { status: 'refused', problem: refusal };

    // Hit points, which fix the class, then gold. The table's rules decide whether the die is rolled.
    if (options.cancelled()) return { status: 'cancelled' };
    step = 'hp_gold';
    const hitPoints = await api.rollHitPoints(roll.id, startingRollRequest(draft));
    options.onStartingRolls(roll.id, hitPoints);
    if (options.cancelled()) return { status: 'cancelled' };
    const gold = await api.rollStartingGold(
      roll.id,
      startingRollRequest(draft, {
        used: false,
        class_id: hitPoints.class_id,
        rules: hitPoints.rules,
        gold_rolled: false,
      }),
    );
    options.onStartingRolls(roll.id, gold);
    if (options.cancelled()) return { status: 'cancelled' };

    // The class's kit, bought as the outfit step's kit button buys it.
    step = 'outfit';
    const label = kitLabel(classId);
    const purse = gold.gold_roll?.total ?? null;
    const kit = label === null || purse === null ? null : { ...applyKit(classId, equipment, purse), label };
    if (kit !== null) {
      draft.cart = kit.cart;
      draft.equip = kit.equip;
      options.onChoices({ cart: kit.cart, equip: kit.equip });
    }
    const outfitRefusal = await checkProblem(
      api,
      requestFromDraft(draft, { placeholderName: true }),
      'outfit',
    );
    if (outfitRefusal !== null) return { status: 'refused', problem: outfitRefusal };
    return { status: 'done', kit };
  } catch (error) {
    return { status: 'failed', step, error };
  }
}
