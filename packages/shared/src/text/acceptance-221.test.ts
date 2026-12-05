import { describe, expect, it } from 'vitest';
import { describeEvent, describeRejection, emptyContext, type LooseEvent, type TextContext } from './index';

/** Wren and Tinks. */
function context(): TextContext {
  const ctx = emptyContext();
  ctx.members['character-0001'] = { name: 'Wren' };
  ctx.members['character-0002'] = { name: 'Tinks' };
  ctx.groups['group-0001'] = { label: 'goblin', labelPlural: 'goblins', count: 3, size: 3 };
  ctx.monsters['monster-0001'] = { label: 'sprite', labelPlural: 'sprites', tableName: 'Sprite' };
  ctx.monsters['monster-0002'] = { label: 'Mag Corrie', labelPlural: 'Mag Corries', tableName: 'Mag Corrie' };
  return ctx;
}

const refusal = (code: string, params: Record<string, string>) =>
  describeRejection({ code, params }, context());

describe('ammunition refusals from the content acceptance', () => {
  it('names spent ammunition in the plural, without an article or a second plural (K-1)', () => {
    const spent = (item: string) =>
      refusal('combat.attack.ammunition_spent', { attacker: 'character-0001', item });
    expect(spent('arrows')).toBe('Wren has no arrows left.');
    expect(spent('sling_stones')).toBe('Wren has no sling stones left.');
    expect(spent('silver_tipped_arrow')).toBe('Wren has no silver tipped arrows left.');
    expect(spent('crossbow_bolts')).toBe('Wren has no crossbow bolts left.');
    expect(spent('arrows_plus_1')).toBe('Wren has no arrows +1 left.');
    expect(refusal('combat.attack.ammunition_spent', { attacker: 'character-0001' })).toBe(
      'Wren has no items left.',
    );
  });

  it('names the weapon the member holds with the definite article (C-5, K-3)', () => {
    expect(
      refusal('battle.declaration.no_ammunition', { character: 'character-0002', weapon: 'sling' }),
    ).toBe('Tinks has nothing to shoot from the sling.');
    expect(refusal('battle.declaration.no_ammunition', { character: 'character-0002' })).toBe(
      'Tinks has nothing to shoot.',
    );
  });

  it('words the wrong-ammunition, launcher, and not-carried refusals (K-4)', () => {
    expect(refusal('combat.attack.wrong_ammunition', { weapon: 'short_bow' })).toBe(
      "The short bow can't shoot that.",
    );
    expect(refusal('combat.attack.wrong_ammunition', {})).toBe("The item can't shoot that.");
    expect(refusal('combat.attack.no_launcher', { attacker: 'character-0001', item: 'crossbow_bolts' })).toBe(
      'Wren has no weapon that shoots crossbow bolts.',
    );
    expect(refusal('combat.attack.no_launcher', { attacker: 'character-0001' })).toBe(
      'Wren has no weapon that shoots items.',
    );
    expect(
      refusal('battle.declaration.ammunition_not_carried', {
        character: 'character-0001',
        item: 'silver_tipped_arrow',
      }),
    ).toBe("Wren isn't carrying silver tipped arrows.");
    expect(refusal('battle.declaration.ammunition_not_carried', { character: 'character-0001' })).toBe(
      "Wren isn't carrying items.",
    );
  });
});

const event = (fields: Record<string, unknown>) =>
  describeEvent({ visibility: 'player', ...fields } as unknown as LooseEvent, context());

describe('the stuck-curse refusal', () => {
  it('puts the item last, so a name with a comma or an armour class reads whole', () => {
    const stuck = (item: string) => refusal('items.curse.stuck', { item });
    expect(stuck('cursed_shield_minus_2')).toBe(
      'Until the curse is lifted, no one can remove the cursed shield -2.',
    );
    expect(stuck('cursed_armour_minus_1')).toBe(
      'Until the curse is lifted, no one can remove the suit of cursed armour -1.',
    );
    expect(stuck('sword_minus_1_cursed')).toBe(
      'Until the curse is lifted, no one can remove the sword -1, cursed.',
    );
    expect(stuck('ring_of_weakness')).toBe(
      'Until the curse is lifted, no one can remove the ring of weakness.',
    );
  });
});

describe('wake and move refusals from the second check', () => {
  it("says shaking won't wake the sleeper, from target in a battle and from character while exploring", () => {
    expect(
      refusal('exploration.wake.not_enchanted', { character: 'character-0002', target: 'character-0001' }),
    ).toBe("Shaking won't wake Wren.");
    expect(refusal('exploration.wake.not_enchanted', { character: 'character-0001' })).toBe(
      "Shaking won't wake Wren.",
    );
  });

  it('says a held member is held', () => {
    expect(refusal('exploration.move.cannot_move', { character: 'character-0001' })).toBe(
      "Wren is held and can't move.",
    );
  });
});

describe('feed lines from the content acceptance', () => {
  it('leaves out the detail of a shot that fizzles for want of ammunition, and keeps it otherwise (K-8)', () => {
    const fizzle = (reason: string) =>
      event({
        event_type: 'declaration_fizzled',
        code: 'battle.missile.fizzled',
        actor_id: 'character-0002',
        item_id: 'sling',
        target_id: null,
        group_id: 'group-0001',
        reason,
      });
    const empty = fizzle('battle.declaration.no_ammunition');
    expect(empty.text).toBe('Tinks has nothing left to shoot and holds fire.');
    expect(empty.detail).toBeUndefined();
    expect(fizzle('combat.attack.out_of_range').detail).toBeDefined();
  });

  it("gives a named monster's curse to the monster, and a common one to its kind (K-9)", () => {
    const due = (monster: string) =>
      event({
        event_type: 'hit_effect_due',
        code: 'battle.hit_effect.due',
        visibility: 'referee',
        monster_id: monster,
        target_id: 'character-0001',
        attack_name: 'Curse',
        effect: 'curse',
      }).text;
    expect(due('monster-0002')).toBe("Ruling due: Wren fails to resist Mag Corrie's curse.");
    expect(due('monster-0001')).toBe("Ruling due: Wren fails to resist the sprites' curse.");
  });

  it("prints a dispel's referee counts only when they are more than 0 (K-10)", () => {
    const dispel = (released: number, surviving: number) =>
      event({
        event_type: 'magic_dispelled',
        code: 'magic.dispel.cast',
        caster_id: 'character-0001',
        released_effect_ids: Array.from({ length: released }, (_, i) => `effect-${i}`),
        surviving_effect_ids: Array.from({ length: surviving }, (_, i) => `effect-s${i}`),
      }).refereeDetail;
    expect(dispel(1, 0)).toBe('Ends 1 effect.');
    expect(dispel(3, 1)).toBe('Ends 3 effects. 1 effect remains.');
    expect(dispel(0, 1)).toBe('1 effect remains.');
    expect(dispel(0, 2)).toBe('2 effects remain.');
  });

  it('says a partial dispel dispels some of the magic, and a full one dispels magic', () => {
    const dispel = (surviving: string[]) =>
      event({
        event_type: 'magic_dispelled',
        code: 'magic.dispel.cast',
        caster_id: 'character-0001',
        released_effect_ids: ['effect-1'],
        surviving_effect_ids: surviving,
      }).text;
    expect(dispel(['effect-2'])).toBe('Wren dispels some of the magic.');
    expect(dispel([])).toBe('Wren dispels magic.');
  });

  it("says a dispel that ends nothing fails, in the player's and the referee's copy", () => {
    for (const visibility of ['player', 'referee'] as const) {
      const failed = event({
        event_type: 'magic_dispelled',
        code: 'magic.dispel.cast',
        visibility,
        caster_id: 'character-0001',
        released_effect_ids: [],
        surviving_effect_ids: ['effect-1', 'effect-2'],
      });
      expect(failed.text).toBe('Wren fails to dispel the magic.');
      expect(failed.tone).toBe('bad');
      expect(failed.refereeDetail).toBe('2 effects remain.');
    }
  });

  it('leaves out the detail of a wake that shaking cannot do, or that names no sleeper (V-22, F-3)', () => {
    const fizzle = (fields: Record<string, unknown>) =>
      event({
        event_type: 'declaration_fizzled',
        code: 'battle.wake.fizzled',
        actor_id: 'character-0002',
        item_id: null,
        group_id: null,
        ...fields,
      });
    const enchanted = fizzle({ target_id: 'character-0001', reason: 'exploration.wake.not_enchanted' });
    expect(enchanted.text).toBe("Tinks can't shake Wren awake.");
    expect(enchanted.detail).toBeUndefined();
    const nobody = fizzle({ target_id: null, reason: 'exploration.wake.not_asleep' });
    expect(nobody.text).toBe("Tinks can't shake the sleeper awake.");
    expect(nobody.detail).toBeUndefined();
    expect(fizzle({ target_id: 'character-0001', reason: 'exploration.wake.not_asleep' }).detail).toBe(
      "Wren isn't asleep.",
    );
  });

  it('draws the sun beside dawn and the moon beside dusk (K-11)', () => {
    const light = (code: string) =>
      event({ event_type: 'light', code, character_id: null, source: 'daylight' });
    expect(light('exploration.light.dawn').icon).toBe('sun');
    expect(light('exploration.light.dusk').icon).toBe('moon');
  });
});
