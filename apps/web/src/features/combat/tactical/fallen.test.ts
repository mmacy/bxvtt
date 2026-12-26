import type { FeedEntry } from '@bxvtt/shared/protocol';
import { describe, expect, it } from 'vitest';
import { fallenMembers } from './fallen';

const entry = (events: Record<string, unknown>[], session = 'now') =>
  ({ kind: 'game', session_id: session, events }) as unknown as FeedEntry;
const field = { event_type: 'battlefield_set' };
const placed = (combatant_id: string, square: [number, number]) => ({
  event_type: 'combatant_placed',
  combatant_id,
  square,
});
const moved = (combatant_id: string, ...path: [number, number][]) => ({
  event_type: 'combatant_moved',
  combatant_id,
  path,
});
const people = [
  { id: 'character-0001', conditions: [] },
  { id: 'character-0002', conditions: ['dead'] },
  { id: 'character-0003', conditions: ['dead'] },
];

describe("the squares of the party's dead", () => {
  it('are the last squares they stood on, and nobody else has one', () => {
    const feed = [
      entry([
        field,
        placed('character-0001', [1, 1]),
        placed('character-0002', [2, 1]),
        placed('character-0003', [3, 1]),
      ]),
      entry([moved('character-0002', [2, 1], [2, 2], [2, 3]), moved('character-0001', [1, 1], [1, 2])]),
    ];
    expect(fallenMembers(feed, 'now', people)).toEqual([
      { id: 'character-0002', square: [2, 3] },
      { id: 'character-0003', square: [3, 1] },
    ]);
  });

  it('are unknown from an earlier battle or from before a restored save', () => {
    const earlier = entry([field, placed('character-0002', [2, 1])]);
    expect(fallenMembers([earlier, entry([field, placed('character-0001', [1, 1])])], 'now', people)).toEqual(
      [],
    );
    expect(
      fallenMembers([entry([field, placed('character-0002', [2, 1])], 'before')], 'now', people),
    ).toEqual([]);
    expect(fallenMembers([earlier], null, people)).toEqual([]);
  });
});
