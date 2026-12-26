import { describe, expect, it } from 'vitest';
import copies from './fixtures/tactical-player-copies.json' with { type: 'json' };
import type { GameEvent } from './game';
import { memberTest, redactEvent } from './redact';

/**
 * Each pair in the fixture is an event of a tactical battle as osrlib 2.25.0 records it for the referee (`ref`), and
 * the copy that osrlib's `player_copy` makes of it for the players (`eng`). The fixture was written with osrlib's own
 * classes. A player's copy from bxvtt must equal the engine's.
 */
describe("a player's copy of a tactical event equals osrlib's", () => {
  const isMember = memberTest(['character-0001']);

  it.each(copies.map((pair, index) => [index, pair.ref.event_type + ' ' + pair.ref.code, pair] as const))(
    '%i: %s',
    (_index, _name, pair) => {
      const mine = redactEvent(pair.ref as unknown as GameEvent, isMember);
      expect(mine).toEqual(pair.eng);
    },
  );
});
