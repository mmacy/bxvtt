import { describe, expect, it } from 'vitest';
import copies from './fixtures/tactical-player-copies.json' with { type: 'json' };
import type { GameEvent } from './game';
import { memberTest, redactEvent } from './redact';

/**
 * Each pair in the fixture is an event of a tactical battle as osrlib 2.25.0 records it for the referee (`ref`), and
 * the copy that osrlib's `player_copy` makes of it for the players (`eng`). The fixture was written with osrlib's own
 * classes. A player's copy from bxvtt must equal the engine's. The one difference is on purpose: bxvtt also leaves the
 * numbers behind a monster's initiative roll out, as it does for an abstract battle.
 */
describe("a player's copy of a tactical event equals osrlib's", () => {
  const isMember = memberTest(['character-0001']);

  it.each(copies.map((pair, index) => [index, pair.ref.event_type + ' ' + pair.ref.code, pair] as const))(
    '%i: %s',
    (_index, _name, pair) => {
      const mine = redactEvent(pair.ref as unknown as GameEvent, isMember);
      const engine = pair.eng as Record<string, unknown>;
      if (pair.ref.event_type !== 'tactical_initiative_rolled') {
        expect(mine).toEqual(engine);
        return;
      }
      const entries = (engine.entries as Array<Record<string, unknown>>).map((entry) =>
        isMember(String(entry.key)) || entry.key === 'party' ? entry : { key: entry.key },
      );
      expect(mine).toEqual({ ...engine, entries });
    },
  );
});
