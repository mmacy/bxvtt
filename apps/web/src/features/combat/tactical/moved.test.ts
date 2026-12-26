import type { FeedEntry } from '@bxvtt/shared/protocol';
import { describe, expect, it } from 'vitest';
import { movedThisRound } from './moved';

const WREN = 'character-0002';

const opened = (round: number) => ({ event_type: 'tactical_round', code: 'tactical.round.opened', round });
const ended = (round: number) => ({ event_type: 'tactical_round', code: 'tactical.round.ended', round });
const walk = (id: string, cost = 2) => ({ event_type: 'combatant_moved', combatant_id: id, cost });
const bump = (id: string, cost: number) => ({ event_type: 'combatant_blocked', combatant_id: id, cost });

/** One game entry of the session, with its events. */
const entry = (events: object[], session = 'session-2') =>
  ({ kind: 'game', session_id: session, events }) as unknown as FeedEntry;
const chat = { kind: 'chat' } as unknown as FeedEntry;

const moved = (feed: FeedEntry[], round: number | null = 2) => [...movedThisRound(feed, 'session-2', round)];

describe('who has moved in the open round', () => {
  it('counts a member whose move or refused step cost movement since the round opened', () => {
    expect(moved([entry([opened(2)]), chat, entry([walk(WREN)])])).toEqual([WREN]);
    expect(moved([entry([opened(2)]), entry([bump(WREN, 3)])])).toEqual([WREN]);
    expect(moved([entry([opened(2)]), entry([bump(WREN, 0)]), entry([walk('monster-0001')])])).toEqual([]);
  });

  it('counts nothing from an earlier round, even one that ended in the entry that opened this one', () => {
    expect(moved([entry([opened(1)]), entry([walk(WREN), ended(1)]), entry([opened(2)])])).toEqual([]);
    expect(moved([entry([opened(1)]), entry([walk(WREN)])])).toEqual([]);
    expect(moved([entry([opened(2)]), entry([walk(WREN), ended(2)])])).toEqual([]);
    expect(moved([entry([opened(2)]), entry([walk(WREN)])], null)).toEqual([]);
  });

  it('counts what follows when the feed lacks the start of the round, and nothing from before a restored save', () => {
    expect(moved([entry([walk(WREN)])])).toEqual([WREN]);
    const before = [entry([opened(2)], 'session-1'), entry([walk(WREN)], 'session-1')];
    expect(moved(before)).toEqual([]);
    expect(moved([...before, entry([walk('character-0003')])])).toEqual(['character-0003']);
    expect(moved([entry([walk(WREN), ended(1)])])).toEqual([]);
  });
});
