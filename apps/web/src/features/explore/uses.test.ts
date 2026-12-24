import type { FeatureUseView, MemberView, Rejection } from '@bxvtt/shared/bxapi';
import { contextFromPlayerView } from '@bxvtt/shared/text';
import { describe, expect, it, vi } from 'vitest';
import { hereFeature, playerView } from '@/app/testing/views';
import type { ActionContext } from './actions';
import { entryForUse, thingUseEntries, usesRefusal } from './uses';

const WREN = 'character-0001';
const ODO = 'character-0002';
const HILD = 'character-0003';

const aUse = (fields: Partial<FeatureUseView> & Pick<FeatureUseView, 'id' | 'label'>): FeatureUseView => ({
  price: null,
  rejections: [],
  member_rejections: {},
  ...fields,
});
const refusal = (code: string, params: Record<string, string> = {}): Rejection => ({ code, params });
const asleep = (id: string) => [refusal('session.command.member_incapacitated', { character: id })];

const ask = aUse({ id: 'use:ask', label: 'Ask about the river' });
const ferryman = hereFeature({ id: 'feature:ferryman', kind: 'custom', uses: [ask] });

/** A context whose viewer orders the members in `mine`. */
function context(mine = [WREN, ODO, HILD], denied: string | null = null) {
  const party = [
    { id: WREN, name: 'Wren' },
    { id: ODO, name: 'Odo' },
    { id: HILD, name: 'Hild' },
  ].map((member) => ({ ...member, conditions: [], inventory: null }) as unknown as MemberView);
  const view = playerView({ party });
  const run = vi.fn();
  const ctx: ActionContext = {
    view,
    here: null,
    can: (_type, id) => id === undefined || mine.includes(id),
    permission: () =>
      denied === null ? { allowed: true, reason: null } : { allowed: false, reason: denied },
    run,
    text: contextFromPlayerView(view),
  };
  return { ctx, run };
}

describe('entryForUse', () => {
  it('sends the handle of the use, and names nobody when every member the viewer orders gets the same answer', () => {
    const { ctx, run } = context([WREN]);
    // A friend's member can't act, which is no reason to ask who does it.
    const entry = entryForUse(ctx, ferryman, {
      ...ask,
      member_rejections: { [WREN]: [], [ODO]: asleep(ODO) },
    });
    expect(entry).toMatchObject({ label: 'Ask about the river' });
    if (entry.type !== 'submenu') entry.onSelect?.();
    expect(run).toHaveBeenCalledWith({
      command_type: 'use_feature',
      feature_id: 'feature:ferryman',
      use_id: 'use:ask',
    });
  });

  it('names nobody when the members the viewer orders can none of them act, because a friend’s can', () => {
    const { ctx } = context([ODO]);
    const entry = entryForUse(ctx, ferryman, {
      ...ask,
      member_rejections: { [WREN]: [], [ODO]: asleep(ODO) },
    });
    expect(entry.type).toBeUndefined();
    expect(entry.disabled).toBeUndefined();
  });

  it('asks who does it when the answers differ, able members first and the others off with the reason', () => {
    const { ctx, run } = context();
    const entry = entryForUse(
      ctx,
      ferryman,
      {
        ...ask,
        member_rejections: { [WREN]: asleep(WREN), [ODO]: [], [HILD]: [] },
      },
      true,
    );
    expect(entry).toMatchObject({ description: 'New' });
    if (entry.type !== 'submenu') throw new Error('Nobody asked who does it.');
    expect(entry.items).toMatchObject([
      { type: 'label', label: 'Choose who does this' },
      { label: 'Odo' },
      { label: 'Hild' },
      { label: 'Wren', disabled: true, disabledReason: expect.stringMatching(/^Wren /) },
    ]);
    const hild = entry.items[2];
    if (hild !== undefined && 'onSelect' in hild) hild.onSelect?.();
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ use_id: 'use:ask', character_id: HILD }));
  });

  it('is off with the reason of the whole use before it asks who does it', () => {
    const { ctx } = context();
    const cannot = refusal('exploration.feature.cannot_pay', { refusal: 'He laughs at the purse' });
    const entry = entryForUse(ctx, ferryman, {
      ...ask,
      price: { value_cp: 25_000, items: [] },
      rejections: [cannot],
      member_rejections: { [WREN]: asleep(WREN), [ODO]: [cannot], [HILD]: [cannot] },
    });
    expect(entry).toMatchObject({
      label: 'Ask about the river, 250 gp',
      disabled: true,
      disabledReason: 'He laughs at the purse.',
    });
  });

  it('is off with the reason that the viewer may not act for the party', () => {
    const { ctx } = context([], 'Rhea is the caller.');
    // The same reason for every use, whatever bxapi says of each, so a menu can say it once.
    for (const rejections of [[], [refusal('exploration.feature.cannot_pay')]])
      expect(entryForUse(ctx, ferryman, { ...ask, rejections })).toMatchObject({
        disabledReason: 'Rhea is the caller.',
      });
  });
});

describe('usesRefusal', () => {
  it('has the reason that holds for every use, and leaves a price to its own use', () => {
    const { ctx } = context();
    const hostile = [refusal('exploration.feature.not_calm', { stance: 'hostile' })];
    const pay = aUse({ id: 'use:pay', label: 'Pay the toll' });
    const both = (rejections: Rejection[]) => ({
      ...ferryman,
      uses: [ask, pay].map((each) => ({ ...each, rejections })),
    });
    expect(usesRefusal(ctx, both(hostile))).toBe('The monsters are here.');
    expect(usesRefusal(ctx, both([refusal('exploration.feature.cannot_pay')]))).toBeNull();
    expect(usesRefusal(ctx, both([]))).toBeNull();
  });
});

describe('thingUseEntries', () => {
  it('names two things whose one use has the same label', () => {
    const { ctx } = context();
    const post = (id: string, description: string) =>
      hereFeature({
        id,
        kind: 'custom',
        description,
        uses: [aUse({ id: `use:${id}`, label: 'Loose the line' })],
      });
    const features = [post('a', 'The north post.'), post('b', 'The south post.')];
    const here = { exploring: true, features } as unknown as ActionContext['here'];
    const entries = thingUseEntries({ ...ctx, here });
    expect(entries.map((entry) => ('label' in entry ? entry.label : '-'))).toEqual([
      'The north post.',
      'Loose the line',
      '-',
      'The south post.',
      'Loose the line',
    ]);
  });

  it('puts the start of the description over a thing with several uses', () => {
    const { ctx } = context();
    const bell = hereFeature({
      id: 'feature:bell',
      kind: 'custom',
      description: 'A green bell.',
      uses: [aUse({ id: 'use:ring', label: 'Ring the bell' })],
    });
    const several = {
      ...ferryman,
      description: 'A ferryman.',
      uses: [ask, aUse({ id: 'use:pay', label: 'Pay the toll' })],
    };
    const far = {
      ...bell,
      uses: [aUse({ id: 'use:far', label: 'Wave', rejections: [refusal('exploration.feature.unknown')] })],
    };
    const here = { exploring: true, features: [several, far, bell] } as unknown as ActionContext['here'];
    const entries = thingUseEntries({ ...ctx, here });
    expect(entries.map((entry) => ('label' in entry ? entry.label : '-'))).toEqual([
      'Ring the bell',
      '-',
      'A ferryman.',
      'Ask about the river',
      'Pay the toll',
    ]);
  });
});
