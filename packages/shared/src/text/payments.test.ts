import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../protocol';
import { EVENT_SAMPLES } from './fixtures/event-samples';
import { describeEvents, describeRejection, emptyContext } from './index';

const ctx = {
  ...emptyContext(),
  members: { 'character-0001': { name: 'Wren' }, 'character-0002': { name: 'Odo' } },
};

describe('what the party pays for together', () => {
  const line = (payers: string[], payments_gp: number[], payments_cp?: number[]) =>
    describeEvents(
      [
        {
          ...EVENT_SAMPLES.item_acquired?.base,
          event_type: 'item_acquired',
          code: 'items.purchase.bought',
          visibility: 'player',
          origin: 'purchase',
          character_id: 'character-0001',
          payers,
          payments_gp,
          payments_cp,
        } as GameEvent,
      ],
      ctx,
    )[0];
  const bought = (payers: string[], payments_gp: number[]) => line(payers, payments_gp)?.text;

  it('names who paid, unless the buyer paid alone', () => {
    expect(bought([], [])).toMatch(/^Wren buys [^.]+\.$/);
    expect(bought(['character-0001'], [10])).toMatch(/^Wren buys [^.]+\.$/);
    expect(bought(['character-0002'], [10])).toMatch(/^Wren buys [^.]+\. Odo pays 10 gp\.$/);
    expect(bought(['character-0001', 'character-0002'], [5, 10])).toMatch(
      /^Wren buys [^.]+\. Wren pays 5 gp and Odo pays 10 gp\.$/,
    );
    // It reads without opening the line, and once.
    expect(line(['character-0002'], [10])?.detail).toBeUndefined();
  });

  it('shows exact shares when a purchase splits a gold piece', () => {
    expect(line(['character-0001', 'character-0002'], [], [1251, 1249])?.text).toContain(
      'Wren pays 12 gp, 5 sp, and 1 cp and Odo pays 12 gp, 4 sp, and 9 cp.',
    );
  });

  it('counts the units of a lot, which the event lists one by one', () => {
    const [line] = describeEvents(
      [
        {
          event_type: 'item_acquired',
          code: 'items.purchase.bought',
          visibility: 'player',
          origin: 'purchase',
          character_id: 'character-0001',
          item_ids: Array.from({ length: 6 }, () => 'torch'),
          item_quantities: { torch: 6 },
          valuable_ids: [],
          coins_gp_value: 0,
          payers: ['character-0001'],
          payments_gp: [1],
        } as unknown as GameEvent,
      ],
      ctx,
    );
    expect(line?.text).toBe('Wren buys 6 torches.');
  });

  it('refuses the party in town, and one person in the wizard', () => {
    const refusal = { code: 'items.purchase.insufficient_funds', params: { cost_gp: 10 } };
    for (const command of ['purchase_equipment', 'purchase_healing'])
      expect(describeRejection(refusal, ctx, { command })).toBe("The party doesn't have 10 gp.");
    expect(describeRejection(refusal, ctx)).toBe("You don't have 10 gp.");
  });
});
