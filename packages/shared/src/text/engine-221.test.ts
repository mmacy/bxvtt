import { describe, expect, it } from 'vitest';
import {
  describeEvent,
  describeEvents,
  describeRejection,
  emptyContext,
  type LooseEvent,
  type TextContext,
} from './index';

/** Brenna, and a group the context last saw as three goblins. */
function context(): TextContext {
  const ctx = emptyContext();
  ctx.members['character-0001'] = { name: 'Brenna' };
  ctx.groups['group-0001'] = { label: 'goblin', labelPlural: 'goblins', count: 3, size: 3 };
  return ctx;
}

const lines = (events: Array<Record<string, unknown>>) =>
  describeEvents(
    events.map((fields) => ({ visibility: 'player', ...fields }) as unknown as LooseEvent),
    context(),
  ).map((l) => l.text);

const line = (fields: Record<string, unknown>) =>
  describeEvent({ visibility: 'player', ...fields } as unknown as LooseEvent, context()).text;

describe('osrlib 2.19.0 to 2.21.0 feed lines', () => {
  it('names a group by the label and count its event states, not by the context (#135)', () => {
    const moved = {
      event_type: 'group_moved',
      code: 'battle.group.moved',
      group_id: 'group-0001',
      distance_feet: 30,
    };
    expect(line(moved)).toBe('The goblins are 30 feet away.');
    expect(line({ ...moved, label: 'hobgoblin', label_plural: 'hobgoblins', count: 1 })).toBe(
      'The hobgoblin is 30 feet away.',
    );
    expect(
      line({
        event_type: 'member_moved',
        code: 'battle.member.moved',
        character_id: 'character-0001',
        move: 'advance',
        advance_feet: 10,
        group_id: 'group-0001',
        distance_feet: 20,
        group_label: 'hobgoblin',
        group_label_plural: 'hobgoblins',
        group_count: 2,
      }),
    ).toContain('from the hobgoblins');
  });

  it("words a condition that ends on a dead or petrified creature as nothing when dead and as the statue's when petrified (#107)", () => {
    const removed = {
      event_type: 'condition_removed',
      code: 'effects.condition.removed',
      target_id: 'character-0001',
      condition: 'paralysed',
    };
    expect(lines([{ ...removed, target_dead: true }])).toEqual([]);
    expect(line({ ...removed, target_petrified: true })).toBe(
      'Brenna, turned to stone, is no longer paralysed.',
    );
    expect(line({ ...removed, target_dead: false })).not.toContain('body');
  });

  it('reads a split, an escape, and a joint curse by the counts the events state (F-18, F-30, F-7, F-8)', () => {
    const group = { group_id: 'group-0002', label: 'goblin', label_plural: 'goblins' };
    expect(
      line({
        event_type: 'monster_fled',
        code: 'battle.morale.fled',
        source_group_id: 'group-0001',
        ...group,
        count: 3,
      }),
    ).toBe('3 of the goblins must flee.');
    expect(
      line({
        event_type: 'monster_fled',
        code: 'battle.morale.fled',
        source_group_id: 'group-0001',
        ...group,
        count: 1,
      }),
    ).toBe('One of the goblins must flee.');
    expect(line({ event_type: 'monster_escaped', code: 'battle.monster.escaped', ...group, count: 3 })).toBe(
      '3 goblins get away.',
    );
    expect(line({ event_type: 'monster_escaped', code: 'battle.monster.escaped', ...group, count: 1 })).toBe(
      'A goblin gets away.',
    );
    const curse = {
      event_type: 'joint_spell',
      code: 'battle.monster.joint_spell',
      caster_ids: ['monster-0001', 'monster-0002', 'monster-0003', 'monster-0004', 'monster-0005'],
      target_id: 'character-0001',
      ability: 'curse',
      group_id: 'group-0003',
      label: 'sprite',
      label_plural: 'sprites',
    };
    expect(line({ ...curse, count: 5 })).toBe('The 5 sprites curse Brenna together.');
    expect(line({ ...curse, count: 7 })).toBe('5 of the 7 sprites curse Brenna together.');
  });

  it('drops the lines a waking, the sunlight, and the referee clock repeat (F-2, F-6, F-33)', () => {
    expect(
      lines([
        {
          event_type: 'sleeper_woken',
          code: 'battle.member.woken',
          waker_id: 'character-0001',
          sleeper_id: 'character-0002',
        },
        {
          event_type: 'condition_removed',
          code: 'effects.condition.removed',
          target_id: 'character-0002',
          condition: 'asleep',
        },
      ]),
    ).toHaveLength(1);
    expect(
      lines([
        {
          event_type: 'monster_disintegrated',
          code: 'battle.monster.disintegrated',
          monster_id: 'monster-0001',
          group_id: 'group-0001',
        },
        { event_type: 'death', code: 'combat.death.permanent', target_id: 'monster-0001' },
      ]),
    ).toHaveLength(1);
    expect(
      lines([
        {
          event_type: 'dawn_dusk',
          code: 'session.time.dawn',
          visibility: 'referee',
          moment: 'dawn',
          rounds_total: 100,
        },
        { event_type: 'light', code: 'exploration.light.dawn', source: 'daylight' },
      ]),
    ).toEqual(['Dawn breaks.']);
  });

  it('reads a door slammed in a flight and a door wedged with a spike as one line each (F-20, F-21)', () => {
    const door = { event_type: 'door', direction: 'north', x: 1, y: 1 };
    expect(
      lines([
        { ...door, code: 'exploration.door.closed' },
        { event_type: 'evasion', code: 'encounter.evasion.pursuit' },
        { event_type: 'pursuit', code: 'encounter.pursuit.caught', round: 1, gap_feet: 0 },
      ]),
    ).toEqual(['The door to the north closes.', 'The goblins give chase.', 'The goblins catch the party.']);
    expect(
      lines([
        {
          event_type: 'item_consumed',
          code: 'items.item.consumed',
          character_id: 'character-0001',
          item_id: 'iron_spikes',
        },
        { ...door, code: 'exploration.door.wedged', character_id: 'character-0001' },
      ]),
    ).toEqual(['Brenna wedges the door to the north shut with an iron spike.']);
  });

  it('reads a burning torch handed over as burning (F-24)', () => {
    expect(
      line({
        event_type: 'items_given',
        code: 'exploration.item.given',
        character_id: 'character-0001',
        recipient_id: 'character-0002',
        item_ids: ['torch'],
        lit_item_ids: ['torch'],
        coins_gp_value: 0,
      }),
    ).toMatch(/gives a burning torch to /);
  });

  it("states no count in a dispel's line, and keeps the referee's counts in the referee detail", () => {
    const dispel = describeEvent(
      {
        event_type: 'magic_dispelled',
        code: 'magic.dispel.cast',
        visibility: 'player',
        caster_id: 'character-0001',
        released_effect_ids: ['effect-0001', 'effect-0002', 'effect-0003'],
        surviving_effect_ids: [],
      } as unknown as LooseEvent,
      context(),
    );
    expect(dispel.text).toBe('Brenna dispels magic.');
    expect(dispel.refereeDetail).toBe('Ends 3 effects.');
  });

  it('names the sleeper in a wake refusal, from target in a battle and from character while exploring', () => {
    const ctx = context();
    ctx.members['character-0002'] = { name: 'Tinks' };
    // A battle's wake declaration names the waker in `character` and the sleeper in `target`.
    const inBattle = { character: 'character-0002', target: 'character-0001' };
    const exploring = { character: 'character-0001' };
    const cases = [
      ['exploration.wake.not_asleep', "Brenna isn't asleep."],
      ['exploration.wake.not_enchanted', "Shaking won't wake Brenna."],
      ['exploration.wake.target_petrified', 'Brenna is turned to stone.'],
      ['party.member.dead', 'Brenna is dead.'],
    ] as const;
    for (const [code, text] of cases) {
      expect(describeRejection({ code, params: inBattle }, ctx)).toBe(text);
      expect(describeRejection({ code, params: exploring }, ctx)).toBe(text);
    }
  });

  it('names the sleeper who died in the detail of a wake that fizzles', () => {
    const ctx = context();
    ctx.members['character-0002'] = { name: 'Tinks' };
    const fizzle = describeEvent(
      {
        event_type: 'declaration_fizzled',
        code: 'battle.wake.fizzled',
        visibility: 'player',
        actor_id: 'character-0002',
        target_id: 'character-0001',
        reason: 'party.member.dead',
      } as unknown as LooseEvent,
      ctx,
    );
    expect(fizzle.text).toBe("Tinks can't shake Brenna awake.");
    expect(fizzle.detail).toBe('Brenna is dead.');
  });
});
