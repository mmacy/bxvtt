import { describe, expect, it } from 'vitest';
import { contextFromPlayerView, emptyContext } from './context';
import { describeRecordedRejections, describeRejectionsText, recordRejections } from './rejections';

const member = { id: 'character-0001', name: 'Brenna', movement_rate_feet: 0, conditions: [] };

describe('rejections in a feed entry', () => {
  it('read the same after the game moves on', () => {
    const then = contextFromPlayerView({ party: [member] });
    const now = contextFromPlayerView({ party: [{ ...member, movement_rate_feet: 60 }] });
    const refused = [{ code: 'exploration.move.cannot_move', params: { reason: 'overloaded' } }];
    const text = 'Brenna is carrying too much to move.';
    expect(describeRejectionsText(refused, then)).toBe(text);
    expect(describeRecordedRejections(recordRejections(refused, then), now)).toBe(text);
  });

  it('keep the command only when the wording depends on it', () => {
    const cost = [{ code: 'items.purchase.insufficient_funds', params: { cost_gp: 10 } }];
    const recorded = recordRejections(cost, emptyContext(), { command: 'seek_retainers' });
    expect(describeRecordedRejections(recorded, emptyContext())).toBe(
      "Looking for retainers costs 10 gp, and the party doesn't have enough.",
    );
    const stuck = [{ code: 'exploration.door.stuck', params: {} }];
    expect(recordRejections(stuck, emptyContext(), { command: 'open_door' })).toEqual(stuck);
  });

  it('leave out every param that no wording uses', () => {
    const refused = [
      { code: 'exploration.feature.guarded', params: { feature: 'feature:aa' } },
      { code: 'some.new.code', params: { detail: 'Hello there' } },
    ];
    expect(recordRejections(refused, emptyContext())).toEqual([
      { code: 'exploration.feature.guarded', params: {} },
      { code: 'some.new.code', params: {} },
    ]);
  });
});
