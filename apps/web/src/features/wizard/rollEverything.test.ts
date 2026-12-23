import type { EquipmentSummary, SpellSummary } from '@bxvtt/shared/bxapi';
import { BxvttProblemError } from '@bxvtt/shared/client';
import { pickOne, pickSome } from '@bxvtt/shared/creation';
import type {
  AbilityRoll,
  CharacterCheck,
  CharacterCheckRequest,
  CreationRules,
  Problem,
  StartingRolls,
} from '@bxvtt/shared/protocol';
import { describe, expect, it, vi } from 'vitest';
import type { ClassDetail } from '@/app';
import catalog from './__fixtures__/catalog.json';
import {
  MAX_ROLLS,
  chooseClass,
  qualifyingClasses,
  rollEverything,
  shouldReroll,
  type RollEverythingApi,
  type RollEverythingOptions,
} from './rollEverything';

const fighter = catalog.details.fighter as unknown as ClassDetail;
const dwarf = catalog.details.dwarf as unknown as ClassDetail;
const magicUser = catalog.details.magic_user as unknown as ClassDetail;
/** An elf as bxapi states it: tiers that give a bonus and no tier that gives a penalty. */
const elf = {
  ...fighter,
  id: 'elf',
  xp_tiers: [
    { modifier_pct: 10, minimums: { int: 16, str: 13 } },
    { modifier_pct: 5, minimums: { int: 13, str: 13 } },
  ],
} as unknown as ClassDetail;
const CLASSES = new Map<string, ClassDetail>([
  ['fighter', fighter],
  ['dwarf', dwarf],
  ['magic_user', magicUser],
  ['elf', elf],
]);

const equipment = catalog.equipment.items as unknown as EquipmentSummary[];
const spells = catalog.spells.items as unknown as SpellSummary[];

const RULES: CreationRules = {
  ability_score_method: '3d6',
  hp_reroll_at_first_level: false,
  max_hp_at_first_level: false,
  ability_score_rerolls: null,
  sub_par_restart: false,
};

/** Scores that every class but the penalized ones may take: Strength 8 gives a fighter or a dwarf a penalty. */
const LOW_STRENGTH = { str: 8, int: 9, wis: 10, dex: 10, con: 10, cha: 10 };
const HIGH_STRENGTH = { str: 15, int: 9, wis: 10, dex: 10, con: 10, cha: 10 };

let nextId = 0;

function makeRoll(
  scores: Record<string, number>,
  eligible: string[],
  extra: Partial<AbilityRoll> = {},
): AbilityRoll {
  nextId += 1;
  return {
    id: `rol_${nextId}`,
    scores,
    ability_score_method: '3d6',
    rolls: { scores, rolls: {}, dropped: {}, sub_par: false },
    eligible_class_ids: eligible,
    used: false,
    created_at: '2026-11-29T00:00:00Z',
    table_id: 'tbl_1',
    rules: RULES,
    rerolls_left: null,
    ...extra,
  };
}

function startingRolls(classId: string, gold: number | null): StartingRolls {
  return {
    class_id: classId,
    rules: RULES,
    hit_point_roll: { rolls: [4], hit_points: 4, maximized: false },
    gold_roll: gold === null ? null : { rolls: [4, 6, 1], modifier: 0, multiplier: 10, total: gold },
  } as StartingRolls;
}

const VALID: CharacterCheck = { valid: true, problem: null };

/** A fake API whose rolls come from a script, and that counts each call. */
function fakeApi(
  rolls: AbilityRoll[],
  options: { gold?: number; check?: (calls: number) => CharacterCheck } = {},
) {
  let rolled = 0;
  let checks = 0;
  let hitPointClass = '';
  const api = {
    rollAbilities: vi.fn(async () => {
      const roll = rolls[Math.min(rolled, rolls.length - 1)];
      rolled += 1;
      if (roll === undefined) throw new Error('No roll scripted.');
      return roll;
    }),
    rollHitPoints: vi.fn(async (_id: string, body: { class_id: string }) => {
      hitPointClass = body.class_id;
      return startingRolls(hitPointClass, null);
    }),
    rollStartingGold: vi.fn(async () => startingRolls(hitPointClass, options.gold ?? 110)),
    checkCharacter: vi.fn(async (_body: CharacterCheckRequest) => {
      checks += 1;
      return options.check?.(checks) ?? VALID;
    }),
  } satisfies RollEverythingApi;
  return api;
}

function run(api: RollEverythingApi, overrides: Partial<RollEverythingOptions> = {}) {
  const events: string[] = [];
  const onRoll = vi.fn((roll: AbilityRoll) => events.push(`roll ${roll.id}`));
  const onChoices = vi.fn((change: object) => events.push(`choices ${Object.keys(change).join(',')}`));
  const onStartingRolls = vi.fn(() => events.push('starting rolls'));
  const result = rollEverything({
    api,
    tableId: 'tbl_1',
    random: () => 0,
    classes: CLASSES,
    equipment,
    spells,
    onRoll,
    onChoices,
    onStartingRolls,
    cancelled: () => false,
    ...overrides,
  });
  return { result, events, onRoll, onChoices, onStartingRolls };
}

describe('qualifyingClasses', () => {
  it('keeps the classes the roll may take whose experience modifier is no penalty', () => {
    const roll = makeRoll(HIGH_STRENGTH, ['fighter', 'dwarf', 'magic_user']);
    expect(qualifyingClasses(roll, CLASSES)).toEqual(['fighter', 'dwarf', 'magic_user']);
  });

  it('drops a class whose prime requisite is low enough for a penalty', () => {
    // Strength 8 is -10% for a fighter and a dwarf. Intelligence 9 is no change for a magic-user.
    const roll = makeRoll(LOW_STRENGTH, ['fighter', 'dwarf', 'magic_user']);
    expect(qualifyingClasses(roll, CLASSES)).toEqual(['magic_user']);
  });

  it('counts a class with no penalty tier, such as an elf, as qualifying whenever the roll may take it', () => {
    const roll = makeRoll({ ...LOW_STRENGTH, str: 3 }, ['elf']);
    expect(qualifyingClasses(roll, CLASSES)).toEqual(['elf']);
  });

  it('never offers a class the roll may not take, however high its prime requisite', () => {
    const roll = makeRoll({ ...HIGH_STRENGTH, str: 18 }, ['magic_user']);
    expect(qualifyingClasses(roll, CLASSES)).toEqual(['magic_user']);
  });

  it('leaves out a class without an entry', () => {
    const roll = makeRoll(HIGH_STRENGTH, ['fighter', 'thief']);
    expect(qualifyingClasses(roll, CLASSES)).toEqual(['fighter']);
  });
});

describe('pickOne and pickSome', () => {
  it('pick uniformly from the random source, including at its ends', () => {
    expect(pickOne(['a', 'b', 'c'], () => 0)).toBe('a');
    expect(pickOne(['a', 'b', 'c'], () => 0.4)).toBe('b');
    expect(pickOne(['a', 'b', 'c'], () => 0.99)).toBe('c');
    expect(pickOne(['a', 'b', 'c'], () => 1)).toBe('c');
  });

  it('pickSome takes distinct items and no more than exist', () => {
    expect(pickSome(['a', 'b', 'c'], 2, () => 0)).toEqual(['a', 'b']);
    expect(pickSome(['a', 'b', 'c'], 2, () => 0.99)).toEqual(['c', 'b']);
    expect(pickSome(['a'], 3, () => 0)).toEqual(['a']);
  });
});

describe('chooseClass', () => {
  it('picks among the qualifying classes only', () => {
    const roll = makeRoll(LOW_STRENGTH, ['fighter', 'dwarf', 'magic_user']);
    expect(chooseClass(roll, CLASSES, () => 0)).toBe('magic_user');
    expect(chooseClass(roll, CLASSES, () => 0.99)).toBe('magic_user');
  });

  it('falls back to the classes the roll may take when none qualifies', () => {
    const roll = makeRoll({ ...LOW_STRENGTH, int: 3 }, ['fighter', 'dwarf']);
    expect(qualifyingClasses(roll, CLASSES)).toEqual([]);
    expect(chooseClass(roll, CLASSES, () => 0)).toBe('fighter');
    expect(chooseClass(roll, CLASSES, () => 0.99)).toBe('dwarf');
  });

  it('never picks the normal human, a class with no levels that every roll may take', () => {
    const classes = new Map([...CLASSES, ['normal_human', { ...fighter, max_level: 0 }]]);
    const roll = makeRoll({ ...LOW_STRENGTH, int: 3 }, ['fighter', 'normal_human']);
    expect(chooseClass(roll, classes, () => 0.99)).toBe('fighter');
    expect(chooseClass(makeRoll(LOW_STRENGTH, ['normal_human']), classes, () => 0)).toBeNull();
  });

  it('returns null when the roll may take no class', () => {
    expect(chooseClass(makeRoll(LOW_STRENGTH, []), CLASSES, () => 0)).toBeNull();
  });
});

describe('shouldReroll', () => {
  const noClass = { ...LOW_STRENGTH, int: 3 };

  it('rolls again when nothing qualifies and the table has no limit', () => {
    expect(shouldReroll(makeRoll(noClass, ['fighter'], { rerolls_left: null }), CLASSES)).toBe(true);
  });

  it('rolls again while rerolls are left', () => {
    const rules = { ...RULES, ability_score_rerolls: 1 };
    expect(shouldReroll(makeRoll(noClass, ['fighter'], { rules, rerolls_left: 1 }), CLASSES)).toBe(true);
  });

  it('stops when the table allows no rerolls, or none are left', () => {
    const none = { ...RULES, ability_score_rerolls: 0 };
    expect(shouldReroll(makeRoll(noClass, ['fighter'], { rules: none, rerolls_left: 0 }), CLASSES)).toBe(
      false,
    );
    const one = { ...RULES, ability_score_rerolls: 1 };
    expect(shouldReroll(makeRoll(noClass, ['fighter'], { rules: one, rerolls_left: 0 }), CLASSES)).toBe(
      false,
    );
  });

  it('stops once a class qualifies', () => {
    expect(shouldReroll(makeRoll(HIGH_STRENGTH, ['fighter'], { rerolls_left: null }), CLASSES)).toBe(false);
  });

  it('restarts a sub-par roll the table lets the player discard, which uses no reroll', () => {
    const rules = { ...RULES, ability_score_rerolls: 0, sub_par_restart: true };
    const roll = makeRoll(noClass, [], {
      rules,
      rerolls_left: 0,
      rolls: { scores: noClass, rolls: {}, dropped: {}, sub_par: true },
    });
    expect(shouldReroll(roll, CLASSES)).toBe(true);
  });
});

describe('rollEverything', () => {
  const poor = { ...LOW_STRENGTH, int: 3 };

  it('rolls once under a limit of 0 rerolls and keeps the roll, choosing among the classes it may take', async () => {
    const rules = { ...RULES, ability_score_rerolls: 0 };
    const api = fakeApi([makeRoll(poor, ['fighter', 'dwarf'], { rules, rerolls_left: 0 })]);
    const { result, onChoices } = run(api);
    expect(await result).toMatchObject({ status: 'done' });
    expect(api.rollAbilities).toHaveBeenCalledTimes(1);
    expect(onChoices.mock.calls[0]?.[0]).toMatchObject({ classId: 'fighter' });
  });

  it('rolls again under a limit of 1 until the reroll is used, then keeps the last roll', async () => {
    const rules = { ...RULES, ability_score_rerolls: 1 };
    const first = makeRoll(poor, ['fighter'], { rules, rerolls_left: 1 });
    const second = makeRoll(poor, ['dwarf'], { rules, rerolls_left: 0 });
    const api = fakeApi([first, second]);
    const { result, onRoll, onChoices } = run(api);
    expect(await result).toMatchObject({ status: 'done' });
    expect(api.rollAbilities).toHaveBeenCalledTimes(2);
    expect(onRoll).toHaveBeenLastCalledWith(second);
    expect(onChoices.mock.calls[0]?.[0]).toMatchObject({ classId: 'dwarf' });
    expect(api.rollHitPoints.mock.calls[0]?.[0]).toBe(second.id);
  });

  it('stops rolling at the first roll that qualifies, under a limit of 1', async () => {
    const rules = { ...RULES, ability_score_rerolls: 1 };
    const api = fakeApi([makeRoll(HIGH_STRENGTH, ['fighter'], { rules, rerolls_left: 1 })]);
    expect(await run(api).result).toMatchObject({ status: 'done' });
    expect(api.rollAbilities).toHaveBeenCalledTimes(1);
  });

  it('rolls without a limit until a class qualifies', async () => {
    const api = fakeApi([
      makeRoll(poor, ['fighter']),
      makeRoll(poor, ['fighter']),
      makeRoll(HIGH_STRENGTH, ['fighter', 'magic_user']),
    ]);
    const { result, onChoices } = run(api);
    expect(await result).toMatchObject({ status: 'done' });
    expect(api.rollAbilities).toHaveBeenCalledTimes(3);
    expect(onChoices.mock.calls[0]?.[0]).toMatchObject({ classId: 'fighter' });
  });

  it('stops after the most rolls even when the table has no limit and nothing qualifies', async () => {
    const api = fakeApi([makeRoll(poor, ['fighter'])]);
    expect(await run(api).result).toMatchObject({ status: 'done' });
    expect(api.rollAbilities).toHaveBeenCalledTimes(MAX_ROLLS);
  });

  it('ends on the roll step when the roll may take no class and the table allows no more', async () => {
    const rules = { ...RULES, ability_score_rerolls: 0 };
    const api = fakeApi([makeRoll(poor, [], { rules, rerolls_left: 0 })]);
    expect(await run(api).result).toEqual({ status: 'no_class' });
    expect(api.rollHitPoints).not.toHaveBeenCalled();
  });

  it('takes the defaults: no trade, a random alignment, hit points then gold, then the kit', async () => {
    const api = fakeApi([makeRoll(HIGH_STRENGTH, ['fighter'])], { gold: 200 });
    const { result, events } = run(api, { random: () => 0.99 });
    const done = await result;
    expect(done).toMatchObject({ status: 'done', kit: { label: 'Soldier' } });
    expect(events.map((e) => e.replace(/rol_\d+/, 'roll'))).toEqual([
      'roll roll',
      'choices classId,alignment,spells',
      'starting rolls',
      'starting rolls',
      'choices cart,equip',
    ]);
    expect(api.rollHitPoints).toHaveBeenCalledWith(expect.any(String), { class_id: 'fighter' });
    // The first check asks about the choices before the shop, with no trade. The second asks about the kit.
    const [early, late] = api.checkCharacter.mock.calls.map(([body]) => body as Record<string, unknown>);
    expect(early).toMatchObject({ class_id: 'fighter', alignment: 'chaotic' });
    expect(early).not.toHaveProperty('adjustment');
    expect(early).not.toHaveProperty('purchases');
    expect(late?.purchases).toEqual(expect.arrayContaining([{ item_id: 'sword' }]));
    expect(late?.equip_item_ids).toEqual(expect.arrayContaining(['sword']));
  });

  it('picks the alignment and a magic-user’s first spell from the random source', async () => {
    const api = fakeApi([makeRoll({ ...HIGH_STRENGTH, int: 15 }, ['magic_user'])]);
    const { result, onChoices } = run(api, { random: () => 0.99 });
    await result;
    expect(onChoices.mock.calls[0]?.[0]).toEqual({
      classId: 'magic_user',
      alignment: 'chaotic',
      spells: ['ventriloquism'],
    });
    expect(api.rollHitPoints).toHaveBeenCalledWith(expect.any(String), {
      class_id: 'magic_user',
      starting_spell_ids: ['ventriloquism'],
    });
  });

  it('buys the kit’s items in order while the gold lasts when the gold can’t cover the kit', async () => {
    const api = fakeApi([makeRoll(HIGH_STRENGTH, ['fighter'])], { gold: 30 });
    const { result, onChoices } = run(api);
    const done = await result;
    expect(done.status).toBe('done');
    if (done.status !== 'done' || done.kit === null) throw new Error('Expected a kit.');
    const spent = done.kit.cart.reduce(
      (sum, line) => sum + (equipment.find((item) => item.id === line.itemId)?.cost_gp ?? 0) * line.quantity,
      0,
    );
    expect(spent).toBeLessThanOrEqual(30);
    expect(done.kit.skipped.length).toBeGreaterThan(0);
    // The sword (10 gp) comes first in the soldier kit, so it is bought.
    expect(done.kit.cart[0]).toEqual({ itemId: 'sword', quantity: 1 });
    expect(onChoices).toHaveBeenLastCalledWith({ cart: done.kit.cart, equip: done.kit.equip });
  });

  it('reports a refusal of the choices on the step the server names', async () => {
    const problem = {
      code: 'character_invalid',
      rejections: [{ code: 'creation.class.requirements_unmet', params: { class: 'fighter' } }],
    } as unknown as Problem;
    const api = fakeApi([makeRoll(HIGH_STRENGTH, ['fighter'])], {
      check: () => ({ valid: false, problem }),
    });
    const result = await run(api).result;
    expect(result).toMatchObject({ status: 'refused', problem: { step: 'class' } });
    expect(api.rollHitPoints).not.toHaveBeenCalled();
  });

  it('stops on the step that failed, keeping what the earlier steps reported', async () => {
    const api = fakeApi([makeRoll(HIGH_STRENGTH, ['fighter'])]);
    const failure = new BxvttProblemError({
      type: 'about:blank',
      title: 'Too many requests',
      status: 429,
      code: 'rate_limited',
      detail: 'Wait a moment.',
    } as Problem);
    api.rollStartingGold.mockRejectedValue(failure);
    const { result, events } = run(api);
    expect(await result).toEqual({ status: 'failed', step: 'hp_gold', error: failure });
    expect(events).toContain('starting rolls');
    expect(events.at(-1)).toBe('starting rolls');
  });

  it('stops on the roll step when the first roll fails', async () => {
    const api = fakeApi([]);
    const result = await run(api).result;
    expect(result).toMatchObject({ status: 'failed', step: 'roll' });
  });

  it('stops before its next request once the player closes the wizard', async () => {
    const api = fakeApi([makeRoll(HIGH_STRENGTH, ['fighter'])]);
    let closed = false;
    const { result } = run(api, {
      cancelled: () => closed,
      onRoll: () => {
        closed = true;
      },
    });
    expect(await result).toEqual({ status: 'cancelled' });
    expect(api.rollHitPoints).not.toHaveBeenCalled();
  });
});
