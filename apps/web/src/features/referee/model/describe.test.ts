import { emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import type { Condition, Consequence, TriggerPattern } from './adventure';
import { conditionText, consequenceText, patternText } from './describe';

describe('the adventure parts osrlib 2.19.0 to 2.21.0 add', () => {
  const ctx = emptyContext();

  it('reads the clock reaching dawn or dusk, and the time of day', () => {
    expect(patternText({ pattern_type: 'dawn_dusk', moment: 'dusk' } as TriggerPattern, ctx)).toBe('At dusk');
    const night = { condition_type: 'time_of_day', period: 'night', negate: false } as Condition;
    expect(conditionText(night, ctx)).toBe('by night');
    expect(conditionText({ ...night, negate: true } as Condition, ctx)).toBe('by day');
  });

  it('reads a rolled grant of coins and a rolled span of time', () => {
    const grant = {
      command_type: 'grant_coins',
      character_id: '@party',
      coins: null,
      coins_dice: '3d6',
      denomination: 'sp',
    } as unknown as Consequence;
    expect(consequenceText(grant, ctx, null)).toMatch(/^Give 3d6 silver pieces to /);
    const time = {
      command_type: 'advance_time',
      n: null,
      n_dice: '1d4',
      unit: 'turn',
    } as unknown as Consequence;
    expect(consequenceText(time, ctx, null)).toBe('Advance the clock 1d4 turns.');
  });
});

describe('a trigger that spawns creatures', () => {
  const ctx = emptyContext();

  it('reads its distance as the farthest the creatures appear, and 0 as next to the party', () => {
    const party = { command_type: 'spawn_npc_party', distance_feet: 40 } as unknown as Consequence;
    expect(consequenceText(party, ctx, null)).toBe('Spawn a party of NPC adventurers up to 40 feet away.');
    const beside = { ...party, distance_feet: 0 } as unknown as Consequence;
    expect(consequenceText(beside, ctx, null)).toBe('Spawn a party of NPC adventurers next to the party.');
  });
});
