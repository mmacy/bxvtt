import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../protocol';
import { EVENT_SAMPLES } from './fixtures/event-samples';
import { describeEvents, describeRejection, emptyContext } from './index';

const ctx = {
  ...emptyContext(),
  members: { 'character-0001': { name: 'Wren' }, 'character-0002': { name: 'Odo' } },
};

describe('what the party pays for together', () => {
  const bought = (payers: string[], payments_gp: number[]) =>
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
        } as GameEvent,
      ],
      ctx,
    )[0]?.detail;

  it('names who paid, unless the buyer paid alone', () => {
    expect(bought([], [])).toBeUndefined();
    expect(bought(['character-0002'], [10])).toBe('Odo pays 10 gp.');
    expect(bought(['character-0001', 'character-0002'], [5, 10])).toBe('Wren pays 5 gp and Odo pays 10 gp.');
  });

  it('refuses the party in town, and one person in the wizard', () => {
    const refusal = { code: 'items.purchase.insufficient_funds', params: { cost_gp: 10 } };
    for (const command of ['purchase_equipment', 'purchase_healing'])
      expect(describeRejection(refusal, ctx, { command })).toBe("The party doesn't have 10 gp.");
    expect(describeRejection(refusal, ctx)).toBe("You don't have 10 gp.");
  });
});
