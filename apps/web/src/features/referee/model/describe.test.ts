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

describe('a trigger that clears a room', () => {
  it('names the room', () => {
    const ctx = { ...emptyContext(), areas: {} };
    const clear = {
      command_type: 'resolve_area',
      dungeon_id: 'priory',
      level_number: 1,
      area_id: 'bone_hall',
    } as unknown as Consequence;
    expect(consequenceText(clear, ctx, null)).toMatch(/^Clear .*bone hall.* of monsters\.$/i);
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

describe("the adventure's characters", () => {
  const ctx = { ...emptyContext(), cast: { mirel: 'Mirel' } };
  const pattern = (fields: Record<string, unknown>) => patternText(fields as unknown as TriggerPattern, ctx);
  const consequence = (fields: Record<string, unknown>) =>
    consequenceText(fields as unknown as Consequence, ctx, null);

  it('reads who joins, leaves, and dies', () => {
    const joined = { pattern_type: 'member_joined', character_ref: null, kind: null };
    expect(pattern({ ...joined, character_ref: 'mirel' })).toBe('Mirel joins the party');
    expect(pattern(joined)).toBe('A member joins the party');
    expect(pattern({ ...joined, kind: 'retainer' })).toBe('A retainer joins the party');
    const left = { pattern_type: 'member_left', character_ref: null, reason: null };
    expect(pattern(left)).toBe('A member leaves the party for any reason');
    expect(pattern({ ...left, reason: 'dismissed' })).toBe('The party dismisses a member');
    expect(pattern({ ...left, character_ref: 'mirel', reason: 'left' })).toBe(
      'Mirel leaves the party when the adventure says so',
    );
    expect(pattern({ pattern_type: 'member_died', character_ref: null })).toBe('A member dies');
  });

  it('reads the consequences that add, remove, and check a member', () => {
    expect(consequence({ command_type: 'join_party', character_ref: 'mirel' })).toBe(
      'Add Mirel to the party.',
    );
    expect(consequence({ command_type: 'leave_party', character_ref: 'mirel' })).toBe(
      'Remove Mirel from the party.',
    );
    const check = { command_type: 'check_loyalty', member_id: '@retainers', modifier: 0 };
    expect(consequence(check)).toBe('Check the loyalty of each retainer.');
    expect(consequence({ ...check, modifier: 2 })).toBe(
      'Check the loyalty of each retainer, with a +2 modifier.',
    );
  });
});
