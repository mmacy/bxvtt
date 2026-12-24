import type { OrderQuestionEnd } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { expect, it } from 'vitest';
import { fixtureSnapshot } from './testing/fixtures';
import { orderEndNotice } from './orderEnd';

const { table } = fixtureSnapshot('exploring', 'player');
const [ana, ben] = table.members;
const ctx = { ...emptyContext(), members: { 'character-0002': { name: 'Fennick Rye' } } };

const end = (fields: Partial<OrderQuestionEnd>): OrderQuestionEnd => ({
  id: 'orq_1',
  user_id: ana?.user_id ?? '',
  player_id: ben?.user_id ?? '',
  reason: 'answered',
  rejections: [],
  ...fields,
});
const DARK = {
  code: 'exploration.action.requires_light',
  params: { character: 'character-0002' },
} as unknown as OrderQuestionEnd['rejections'][number];

it('tells the person who asked of a no and of a refusal by the game, and tells the friend nothing', () => {
  const said = (ended: OrderQuestionEnd, reader = ana) =>
    orderEndNotice(ended, 'character-0002', table, reader?.user_id ?? null, ctx);
  expect(said(end({ reason: 'refused' }))).toBe(`${ben?.name} said not now.`);
  expect(said(end({ rejections: [DARK] }))).toBe("It's too dark for Fennick Rye.");
  expect(said(end({ rejections: [DARK] }), ben)).toBeNull();
  expect(said(end({ reason: 'away' }))).toBe(`${ben?.name} is away. Anyone can give orders for Fennick Rye.`);
  expect(said(end({ reason: 'away' }), ben)).toBeNull();
  // The story tells an order that the game took, and the screen shows every other end.
  for (const reason of ['answered', 'withdrawn', 'over'] as const) expect(said(end({ reason }))).toBeNull();
});
