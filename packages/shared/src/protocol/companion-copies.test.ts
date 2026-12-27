import { describe, expect, it } from 'vitest';
import copies from './fixtures/companion-player-copies.json' with { type: 'json' };
import type { GameEvent } from './game';
import { memberTest, redactEvent, redactForPlayers } from './redact';

/**
 * Each pair in the fixture is an event about a companion whom the referee controls, as osrlib 2.35.0 records it for the
 * referee (`ref`), and the copy that osrlib's `player_copy` makes of it for the players (`eng`), each with osrlib's own
 * message. The fixture was written with osrlib's own classes. A player's copy from bxvtt must equal the engine's. The
 * one difference is on purpose: bxvtt also leaves out the numbers behind a monster's attack, and its line for an attack
 * or a move says less for the same reason.
 */
describe("a player's copy of an event about the referee's companion", () => {
  const isMember = memberTest(['character-0001', 'character-0002']);

  it.each(copies.map((pair, index) => [index, `${pair.ref.event_type} ${pair.ref.code}`, pair] as const))(
    '%i: %s',
    (_index, _name, pair) => {
      const mine = redactEvent(pair.ref as unknown as GameEvent, isMember) as unknown as Record<
        string,
        unknown
      >;
      const engine = pair.eng as Record<string, unknown>;
      for (const [field, value] of Object.entries(mine))
        expect([field, value]).toEqual([field, engine[field]]);
      if (pair.ref.event_type !== 'attack_rolled') expect(mine).toEqual(engine);
    },
  );

  it("reads as osrlib's own message where the copy changed", () => {
    for (const pair of copies) {
      const [message] = redactForPlayers(
        [pair.ref as unknown as GameEvent],
        [pair.ref_message],
        isMember,
      ).messages;
      if (['provisions', 'member_added', 'saving_throw_rolled'].includes(pair.ref.event_type))
        expect(message).toBe(pair.eng_message);
    }
  });

  it('hides the initiative modifier of a companion it is told about, and keeps the order', () => {
    const roll = {
      event_type: 'initiative_rolled',
      code: 'battle.initiative.rolled',
      visibility: 'player',
      mode: 'individual',
      entries: [
        { key: 'character-0001', rolls: [4], modifier: 1, total: 5 },
        { key: 'character-0002', rolls: [3], modifier: 2, total: 5 },
        { key: 'monster-0001', rolls: [2], modifier: 0, total: 2 },
      ],
      order: ['character-0001', 'character-0002', 'monster-0001'],
    } as unknown as GameEvent;
    const { entries } = roll as unknown as { entries: unknown[] };
    // The server's event log counts everyone outside the party as hidden, monsters too, and their rolls stay.
    for (const isHidden of [(id: string) => id === 'character-0002', (id: string) => id !== 'character-0001'])
      expect(redactEvent(roll, isMember, isHidden)).toEqual({
        ...roll,
        entries: [entries[0], { key: 'character-0002' }, entries[2]],
      });
  });
});
