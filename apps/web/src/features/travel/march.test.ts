import type { MoveView, TravelView } from '@bxvtt/shared/bxapi';
import type { FeedEntry } from '@bxvtt/shared/protocol';
import { describe, expect, it } from 'vitest';
import { TRAVEL } from '@/hexmap/testSupport';
import { dayBar, dayText, lastHeading, orderText } from './march';

const day = (fields: Partial<TravelView['day']>) => ({ ...TRAVEL.barrow.day, ...fields });
const move = (fields: Partial<MoveView>): MoveView => {
  const [first] = TRAVEL.barrow.moves;
  if (first === undefined) throw new Error('The answer has no moves.');
  return { ...first, ...fields };
};

describe("the day's bar", () => {
  it('lays the hours marched, left, and forced on one scale, and ends the order in the forced part', () => {
    // 4 of 8 hours are gone, and a forced march adds 4. The crossing takes 6.
    const bar = dayBar(TRAVEL.barrow.day, move({}));
    expect(bar.marched).toBeCloseTo(1 / 3);
    expect(bar.left).toBeCloseTo(1 / 3);
    expect(bar.forced).toBeCloseTo(1 / 3);
    expect(bar.order).toBeCloseTo(10 / 12);
    expect(bar.past).toBe(false);
  });

  it('has no forced part while the party owes a rest, and the order runs past the end', () => {
    const bar = dayBar(TRAVEL.found.day, move({ rounds: 2160 }));
    expect(bar.forced).toBe(0);
    expect(bar.marched + bar.left).toBe(1);
    expect(bar).toMatchObject({ order: 1, past: true });
  });

  it('marks no order for none, for one without a time, and for one that takes no time', () => {
    for (const chosen of [null, move({ rounds: null }), move({ rounds: 0 })])
      expect(dayBar(TRAVEL.barrow.day, chosen)).toMatchObject({ order: null, past: false });
  });

  it('reads as words', () => {
    expect(dayText(TRAVEL.barrow.day, move({}))).toBe(
      "Day's march. 4 hours marched, 4 hours left. 4 hours more by forced march. 6 hours at this pace.",
    );
    expect(dayText(day({ can_force: false }), null)).toBe("Day's march. 4 hours marched, 4 hours left.");
    expect(dayText(day({ can_force: false }), move({ rounds: 0 }))).toBe(
      "Day's march. 4 hours marched, 4 hours left. The crossing takes no time.",
    );
  });
});

describe('what an order comes to', () => {
  it('says whether the crossing fits, by what the view says of each order', () => {
    const today = move({ arrives_today: false, arrives_today_forced: true });
    expect(orderText(today, false)).toBe("6 hours at this pace. The crossing won't fit in today's march.");
    expect(orderText(today, true)).toBe('6 hours at this pace. The crossing fits in a forced march.');
    expect(orderText(move({ arrives_today: true }), false)).toBe(
      "6 hours at this pace. The crossing fits in today's march.",
    );
    expect(orderText(move({ arrives_today_forced: false }), true)).toBe(
      "6 hours at this pace. The crossing won't fit in a forced march.",
    );
    expect(orderText(move({ rounds: 0 }), false)).toBe('The crossing takes no time.');
    expect(orderText(move({ rounds: null }), false)).toBeNull();
  });
});

it('reads the last heading from the newest march of the same game', () => {
  const entry = (session_id: string, direction: string) =>
    ({
      kind: 'game',
      session_id,
      events: [{ event_type: 'march_ended', direction }],
    }) as unknown as FeedEntry;
  const feed = [entry('a', 'north'), entry('a', 'southeast'), entry('b', 'south')];
  expect(lastHeading(feed, 'a')).toBe('southeast');
  expect(lastHeading(feed, 'c')).toBeNull();
});
