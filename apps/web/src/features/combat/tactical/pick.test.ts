import type { SpellModeView, TacticalMagicOption } from '@bxvtt/shared/bxapi';
import type { CatalogUsage, TacticalAreaResult } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { aimHint, pickHeading } from './PickPanel';
import {
  actionKey,
  areaAction,
  areaAnswer,
  areaSentence,
  pickCandidates,
  pickCommit,
  pickCursor,
  pickSide,
  pickStartSquare,
  reachSentence,
  refreshPick,
  spaceEffect,
  targetEnterSentence,
  togglePick,
  type Pick,
} from './pick';

const option = { action: 'cast', spell_id: 'sleep' } as unknown as TacticalMagicOption;
const ctx = emptyContext();
ctx.monsters['monster-0001'] = { label: 'goblin', labelPlural: 'goblins', tableName: 'Goblin' };

function pickOf(overrides: Partial<Pick>): Pick {
  return {
    kind: 'multi',
    memberId: 'character-0004',
    option,
    name: 'Sleep',
    base: { command_type: 'take_tactical_action', character_id: 'character-0004', action: 'cast' } as never,
    candidates: ['monster-0001', 'monster-0002', 'monster-0003'],
    standing: [],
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

describe('a pick for one target', () => {
  const ctx = emptyContext();
  ctx.monsters['monster-0001'] = { label: 'goblin', labelPlural: 'goblins', tableName: 'Goblin' };
  ctx.monsters['monster-0002'] = { label: 'wolf', labelPlural: 'wolves', tableName: 'Wolf' };
  const sleep = pickOf({
    kind: 'target',
    name: 'Sleep',
    option: { spell_id: 'sleep' } as unknown as TacticalMagicOption,
    candidates: ['monster-0001', 'monster-0002'],
  });
  const result = (...affected: string[]): TacticalAreaResult => ({
    revision: 1,
    rejections: [],
    squares: [],
    affected,
    unavailable: false,
  });
  const says = (answer: TacticalAreaResult | null) =>
    targetEnterSentence(
      sleep,
      'monster-0001',
      ctx,
      reachSentence(sleep, 'monster-0001', answer, new Set(), ctx),
    );

  it('asks the preview about the creature under the pointer', () => {
    expect(areaAction(sleep, null)).toBeNull();
    expect(areaAction({ ...sleep, picks: ['monster-0001'] }, null)).toMatchObject({
      targets: ['monster-0001'],
    });
  });

  it('names one creature only when the preview lists no other', () => {
    expect(says(null)).toBe('Enter casts Sleep on a goblin.');
    expect(says(result('monster-0001'))).toBe('Enter casts Sleep on a goblin.');
    expect(says(result('monster-0001', 'monster-0002'))).toBe(
      'Enter casts Sleep. Can reach a goblin and a wolf.',
    );
  });
});

describe('whether the turn still offers the option', () => {
  const turn = (magic: unknown[]) => ({ magic }) as never;
  const listed = { action: 'cast', spell_id: 'sleep', spell_mode: null, reversed: false, item_id: null };

  const foe = (id: string) => ({ id, side: 'monsters' });
  const nobody = new Set<string>();

  it('keeps the pick while the option is listed and usable, and ends it once it is gone or refused', () => {
    const pick = pickOf({ option: listed as unknown as TacticalMagicOption, candidates: ['monster-0001'] });
    const same = turn([{ ...listed, targets: ['monster-0001'], accepted_untargeted: false }]);
    expect(refreshPick(pick, same, [], nobody)).toBe(pick);
    expect(refreshPick(pick, turn([]), [], nobody)).toBeNull();
    expect(refreshPick(pick, undefined, [], nobody)).toBeNull();
    const casting = { ...listed, targets: [], rejection: { code: 'tactical.action.casting', params: {} } };
    expect(refreshPick(pick, turn([casting]), [], nobody)).toBeNull();
  });

  it('drops a creature that the option no longer offers, and one that left the battle', () => {
    const pick = pickOf({
      option: listed as unknown as TacticalMagicOption,
      candidates: ['monster-0001', 'monster-0002'],
      picks: ['monster-0001', 'monster-0002'],
    });
    const left = { candidates: ['monster-0002'], picks: ['monster-0002'] };
    expect(refreshPick(pick, turn([{ ...listed, targets: ['monster-0002'] }]), [], nobody)).toMatchObject(
      left,
    );
    // A spell that takes several creatures lists none, so the pick offers every monster in the battle.
    const several = turn([{ ...listed, targets: [], accepted_untargeted: true }]);
    expect(refreshPick(pick, several, [foe('monster-0002')], nobody)).toMatchObject(left);
  });

  it('drops a creature that died, although the option takes its body', () => {
    const pick = pickOf({
      option: listed as unknown as TacticalMagicOption,
      candidates: ['monster-0001', 'monster-0002', 'monster-0003'],
      // The third lay dead when the pick began, so choosing its body is on purpose.
      standing: ['monster-0001', 'monster-0002'],
      picks: ['monster-0001', 'monster-0003'],
    });
    const bodies = turn([{ ...listed, targets: ['monster-0001', 'monster-0002', 'monster-0003'] }]);
    expect(refreshPick(pick, bodies, [foe('monster-0002')], nobody)).toMatchObject({
      candidates: ['monster-0002', 'monster-0003'],
      picks: ['monster-0003'],
    });
  });

  it("never offers the party's dead on the board", () => {
    const raise = {
      ...listed,
      targets: ['character-0001', 'character-0002'],
    } as unknown as TacticalMagicOption;
    expect(pickCandidates(raise, [], new Set(['character-0002']))).toEqual(['character-0001']);
  });
});

describe('where the cursor of a pick appears again', () => {
  const area = pickOf({ kind: 'aim', aimKind: 'point' });

  it('is its own square, although nothing can be aimed there, and the aim once the pointer moved that', () => {
    expect(pickCursor(area, [4, 4], [4, 9])).toEqual([4, 9]);
    expect(pickCursor(area, [4, 4], null)).toEqual([4, 4]);
  });

  it('is nowhere for a target when the cursor has been nowhere', () => {
    expect(pickCursor(pickOf({ kind: 'target' }), [4, 4], null)).toBeNull();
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

describe('the heading and the hints of a pick', () => {
  it('asks for targets with no count when the spell takes as many as it takes, and names a count when there is one', () => {
    expect(pickHeading(pickOf({ want: null }))).toBe('Choose targets for Sleep');
    expect(pickHeading(pickOf({ want: 3 }))).toBe('Choose 3 targets for Sleep');
    expect(pickHeading(pickOf({ kind: 'target', want: null }))).toBe('Choose a target for Sleep');
    expect(pickHeading(pickOf({ kind: 'aim', aimKind: 'line' }))).toBe('Aim Sleep');
  });

  it('keeps Cast ready once one target is chosen when the count is not known', () => {
    const answer = {
      result: { affected: [], rejections: [], squares: [] },
      failed: false,
      asked: true,
    } as never;
    expect(pickCommit(pickOf({ want: null, picks: [] }), null, answer, new Set(), ctx).ready).toBe(false);
    expect(
      pickCommit(pickOf({ want: null, picks: ['monster-0001'] }), null, answer, new Set(), ctx).ready,
    ).toBe(true);
  });

  it('says where to choose for a line, first its start and then a second square, and for a cone one square', () => {
    expect(aimHint(pickOf({ kind: 'aim', aimKind: 'line', start: null }))).toBe(
      'Choose the square where the line starts.',
    );
    expect(aimHint(pickOf({ kind: 'aim', aimKind: 'line', start: [3, 4] }))).toBe(
      'Choose a second square to set which way it runs.',
    );
    expect(aimHint(pickOf({ kind: 'aim', aimKind: 'direction' }))).toBe(
      'Choose the square the cone points toward.',
    );
    expect(aimHint(pickOf({ kind: 'aim', aimKind: 'point' }))).toBeNull();
    expect(aimHint(pickOf({ kind: 'multi' }))).toBeNull();
  });
});

describe('what Enter does in a pick of one target', () => {
  it('casts a spell on the creature, and uses an item on it', () => {
    const spell = pickOf({ kind: 'target', candidates: ['monster-0001'] });
    expect(targetEnterSentence(spell, 'monster-0001', ctx)).toBe('Enter casts Sleep on a goblin.');
    const wand = pickOf({
      kind: 'target',
      name: 'wand of sleep',
      option: { action: 'use_item', item_id: 'wand-1' } as never,
      candidates: ['monster-0001'],
    });
    expect(targetEnterSentence(wand, 'monster-0001', ctx)).toBe('Enter uses the wand of sleep on a goblin.');
    expect(targetEnterSentence(spell, 'monster-0002', ctx)).toBeNull();
  });
});

describe('where the cursor of a pick starts', () => {
  const at = (id: string, side: string, x: number, y: number) => ({
    id,
    side,
    square: [x, y] as [number, number],
  });
  const front = at('character-0001', 'party', 5, 4);
  const caster = at('character-0004', 'party', 5, 6);
  const far = at('monster-0001', 'monsters', 5, 0);
  const near = at('monster-0002', 'monsters', 5, 2);
  const field = [front, caster, far, near];
  const everyone = ['character-0001', 'character-0004', 'monster-0001', 'monster-0002'];
  const target = pickOf({ kind: 'target', candidates: everyone });
  const aim = pickOf({ kind: 'aim', candidates: ['monster-0001', 'monster-0002'], aimKind: 'point' });

  it('is the first creature of the side that the pick offers', () => {
    expect(pickStartSquare(target, field, 'monsters')).toEqual(far.square);
    expect(pickStartSquare({ ...target, kind: 'multi' }, field, 'monsters')).toEqual(far.square);
    expect(pickStartSquare(target, field, 'party')).toEqual(front.square);
  });

  it('is the nearest monster, and never a friend, when a harmful spell reaches no monster', () => {
    const touch = { ...target, candidates: ['character-0001', 'character-0004'] };
    expect(pickStartSquare(touch, field, 'monsters')).toEqual(near.square);
    expect(pickStartSquare(touch, [front, caster], 'monsters')).toBeNull();
  });

  it('is the nearest creature of the side for an aim, and the caster alone in the party', () => {
    expect(pickStartSquare(aim, field, 'monsters')).toEqual(near.square);
    expect(pickStartSquare(aim, field, 'party')).toEqual(front.square);
    expect(pickStartSquare(aim, [caster, near], 'party')).toEqual(caster.square);
  });

  it('starts an area for allies only on the party, and no other area, when the catalog does not tell', () => {
    const stated = (targeting: string, target_group: string) =>
      ({ targeting, target_group }) as unknown as SpellModeView;
    expect(pickSide(aim, stated('area', 'none'), undefined)).toBe('party');
    expect(pickSide(aim, stated('area', 'optional'), undefined)).toBe('monsters');
    // Confusion takes several creatures in an area, and the player view states no group for it either.
    expect(pickSide(aim, stated('up_to_n', 'none'), undefined)).toBe('monsters');
    expect(pickSide(aim, undefined, undefined)).toBe('monsters');
  });

  it('starts a pick on the monsters until the catalog says that the spell helps', () => {
    const heal = { effect: { kind: 'heal' }, save: null } as unknown as CatalogUsage;
    expect(pickSide(target, undefined, heal)).toBe('party');
    expect(pickSide(target, undefined, undefined)).toBe('monsters');
    const several = { targeting: 'up_to_n', target_group: 'none' } as unknown as SpellModeView;
    const haste = { effect: { kind: 'attach_only' }, save: null } as unknown as CatalogUsage;
    const confusion = {
      effect: { kind: 'condition', condition: 'confused' },
      save: null,
    } as unknown as CatalogUsage;
    expect(pickSide(aim, several, haste)).toBe('party');
    expect(pickSide(aim, several, confusion)).toBe('monsters');
  });
});
