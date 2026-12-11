import type { TacticalMagicOption } from '@bxvtt/shared/bxapi';
import type { TacticalAreaResult } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { actionKey, areaAction, areaSentence, spaceEffect, togglePick, type Pick } from './pick';

const option = { action: 'cast', spell_id: 'sleep' } as unknown as TacticalMagicOption;

function pickOf(overrides: Partial<Pick>): Pick {
  return {
    kind: 'multi',
    memberId: 'character-0004',
    option,
    name: 'Sleep',
    base: { command_type: 'take_tactical_action', character_id: 'character-0004', action: 'cast' } as never,
    candidates: ['monster-0001', 'monster-0002', 'monster-0003'],
    want: 2,
    repeat: false,
    picks: [],
    start: null,
    aimKind: null,
    ...overrides,
  };
}

describe('choosing several targets', () => {
  it('adds a candidate, takes it out when chosen again, and stops at the count', () => {
    const first = togglePick(pickOf({}), 'monster-0001');
    expect(first).toEqual(['monster-0001']);
    expect(togglePick(pickOf({ picks: first }), 'monster-0001')).toEqual([]);
    const full = ['monster-0001', 'monster-0002'];
    expect(togglePick(pickOf({ picks: full }), 'monster-0003')).toEqual(full);
  });

  it('ignores a creature that is not a candidate', () => {
    expect(togglePick(pickOf({}), 'character-0001')).toEqual([]);
  });

  it('lets a creature be chosen again when the spell allows repeats', () => {
    const pick = pickOf({ repeat: true, picks: ['monster-0001'] });
    expect(togglePick(pick, 'monster-0001')).toEqual(['monster-0001', 'monster-0001']);
    const full = pickOf({ repeat: true, picks: ['monster-0001', 'monster-0001'] });
    expect(togglePick(full, 'monster-0001')).toEqual(['monster-0001']);
  });

  it('tells what Space does on a creature', () => {
    expect(spaceEffect(pickOf({}), 'monster-0001')).toBe('adds');
    expect(spaceEffect(pickOf({ picks: ['monster-0001'] }), 'monster-0001')).toBe('removes');
    expect(spaceEffect(pickOf({ picks: ['monster-0001', 'monster-0002'] }), 'monster-0003')).toBeNull();
  });
});

describe('the action the area preview is asked about', () => {
  it('waits for a first target, then asks about the chosen ones', () => {
    expect(areaAction(pickOf({}), null)).toBeNull();
    expect(areaAction(pickOf({ picks: ['monster-0002'] }), null)).toMatchObject({
      targets: ['monster-0002'],
    });
  });

  it('asks about a point as soon as the aim is on a square', () => {
    const pick = pickOf({ kind: 'aim', aimKind: 'point', candidates: [] });
    expect(areaAction(pick, null)).toBeNull();
    expect(areaAction(pick, [3, 4])).toMatchObject({ aim: [3, 4] });
  });

  it('asks about a line only once it has a start and a different square toward', () => {
    const pick = pickOf({ kind: 'aim', aimKind: 'line', candidates: [] });
    expect(areaAction(pick, [3, 4])).toBeNull();
    const started = { ...pick, start: [1, 1] as [number, number] };
    expect(areaAction(started, [1, 1])).toBeNull();
    expect(areaAction(started, [3, 4])).toMatchObject({ aim: [1, 1], toward: [3, 4] });
  });

  it('keys the same action the same way', () => {
    expect(actionKey(null)).toBeNull();
    expect(actionKey(areaAction(pickOf({ kind: 'aim', aimKind: 'point' }), [1, 2]))).toBe(
      actionKey(areaAction(pickOf({ kind: 'aim', aimKind: 'point' }), [1, 2])),
    );
  });
});

describe('the area sentence', () => {
  const ctx = emptyContext();
  ctx.members['character-0001'] = { name: 'Brenna' };
  ctx.monsters['monster-0001'] = { label: 'goblin', labelPlural: 'goblins', tableName: 'Goblin' };
  const result = (patch: Partial<TacticalAreaResult>): TacticalAreaResult => ({
    revision: 1,
    rejections: [],
    squares: [],
    affected: [],
    unavailable: false,
    ...patch,
  });
  const party = new Set(['character-0001']);

  it('says no one is caught, and flags a party member that is, listing the party first', () => {
    expect(areaSentence(result({}), party, ctx)).toEqual({
      text: 'Catches no one.',
      warning: false,
      refused: false,
    });
    const caught = areaSentence(result({ affected: ['monster-0001', 'character-0001'] }), party, ctx);
    expect(caught.warning).toBe(true);
    expect(caught.text).toBe('Catches Brenna and a goblin.');
  });

  it('refuses silently when the preview is unavailable', () => {
    expect(areaSentence(result({ unavailable: true }), party, ctx)).toEqual({
      text: '',
      warning: false,
      refused: true,
    });
  });
});
