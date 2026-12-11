import type { TacticalMagicOption } from '@bxvtt/shared/bxapi';
import type { TacticalAreaResult } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import {
  actionKey,
  areaAction,
  areaAnswer,
  areaSentence,
  pickCommit,
  spaceEffect,
  stillOffered,
  togglePick,
  type Pick,
} from './pick';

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

  it('keys the same action at the same revision the same way, and a new revision another way', () => {
    const point = pickOf({ kind: 'aim', aimKind: 'point' });
    const action = areaAction(point, [1, 2]);
    expect(actionKey(null, 4)).toBeNull();
    expect(actionKey(action, 4)).toBe(actionKey(areaAction(point, [1, 2]), 4));
    expect(actionKey(action, 4)).not.toBe(actionKey(action, 5));
  });
});

describe('the area answer', () => {
  const point = pickOf({ kind: 'aim', aimKind: 'point', candidates: [] });
  const result = (patch: Partial<TacticalAreaResult> = {}): TacticalAreaResult => ({
    revision: 4,
    rejections: [],
    squares: [],
    affected: ['monster-0001'],
    unavailable: false,
    ...patch,
  });
  const key = (revision: number) => actionKey(areaAction(point, [1, 2]), revision) ?? '';

  it('is the answer only for this action at this revision', () => {
    const area = { key: key(4), result: result(), failed: false };
    expect(areaAnswer(point, [1, 2], area, 4).result?.affected).toEqual(['monster-0001']);
    // Another person's member stepped into the area: the revision moved on, and the old answer no longer counts.
    expect(areaAnswer(point, [1, 2], area, 5)).toEqual({ result: null, failed: false, asked: true });
    expect(areaAnswer(point, [2, 2], area, 4).result).toBeNull();
    expect(areaAnswer(point, null, area, 4).asked).toBe(false);
  });

  it('says it failed when the preview failed or could not tell', () => {
    expect(areaAnswer(point, [1, 2], { key: key(4), result: null, failed: true }, 4).failed).toBe(true);
    const unavailable = { key: key(4), result: result({ unavailable: true }), failed: false };
    expect(areaAnswer(point, [1, 2], unavailable, 4)).toEqual({ result: null, failed: true, asked: true });
  });
});

describe('what a pick may send', () => {
  const ctx = emptyContext();
  const party = new Set<string>();
  const answered = (patch: Partial<TacticalAreaResult> = {}) => ({
    result: { revision: 1, rejections: [], squares: [], affected: [], unavailable: false, ...patch },
    failed: false,
    asked: true,
  });

  it('waits for the answer to this aim, and sends the aim of a point', () => {
    const point = pickOf({ kind: 'aim', aimKind: 'point', candidates: [] });
    const none = { result: null, failed: false, asked: true };
    expect(pickCommit(point, [3, 4], none, party, ctx).ready).toBe(false);
    const sent = pickCommit(point, [3, 4], answered(), party, ctx);
    expect(sent.ready).toBe(true);
    expect(sent.action).toMatchObject({ aim: [3, 4] });
  });

  it('sends a line from its start toward the aim', () => {
    const line = pickOf({ kind: 'aim', aimKind: 'line', candidates: [], start: [1, 1] });
    expect(pickCommit(line, [4, 1], answered(), party, ctx).action).toMatchObject({
      aim: [1, 1],
      toward: [4, 1],
    });
  });

  it('does not send what the preview refuses', () => {
    const point = pickOf({ kind: 'aim', aimKind: 'point', candidates: [] });
    const refused = answered({ rejections: [{ code: 'tactical.area.out_of_sight', params: {} }] });
    expect(pickCommit(point, [3, 4], refused, party, ctx).ready).toBe(false);
  });

  it('sends several targets once the count is met and the answer is in', () => {
    const one = pickOf({ picks: ['monster-0001'] });
    expect(pickCommit(one, null, answered(), party, ctx).ready).toBe(false);
    const two = pickOf({ picks: ['monster-0001', 'monster-0002'] });
    const sent = pickCommit(two, null, answered(), party, ctx);
    expect(sent.ready).toBe(true);
    expect(sent.action).toMatchObject({ targets: ['monster-0001', 'monster-0002'] });
    expect(pickCommit(two, null, { result: null, failed: false, asked: true }, party, ctx).ready).toBe(false);
  });
});

describe('whether the turn still offers the option', () => {
  const turn = (magic: unknown[]) => ({ magic }) as never;
  const listed = { action: 'cast', spell_id: 'sleep', spell_mode: null, reversed: false, item_id: null };

  it('is true while the option is listed and usable, and false once it is gone or refused', () => {
    const pick = pickOf({ option: listed as unknown as TacticalMagicOption });
    expect(
      stillOffered(pick, turn([{ ...listed, targets: ['monster-0001'], accepted_untargeted: false }])),
    ).toBe(true);
    expect(stillOffered(pick, turn([]))).toBe(false);
    expect(stillOffered(pick, undefined)).toBe(false);
    const casting = { ...listed, targets: [], rejection: { code: 'tactical.action.casting', params: {} } };
    expect(stillOffered(pick, turn([casting]))).toBe(false);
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
