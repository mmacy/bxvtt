import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contextFromPlayerView, describeEvents } from '@bxvtt/shared/text';
import type { GameEvent } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import { createCharacter, createTable, createUser, startServer } from './helpers';

/**
 * The Individual initiative rule on osrlib 2.17.0. Before it, a battle round with seven or more rollers never
 * returned (mmacy/osrlib-python#568). Now a tie is settled with a roll-off, two entries of the `initiative_rolled`
 * event can have the same `total`, and `order` says who acts first.
 */
describe('individual initiative', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;

  beforeAll(async () => {
    server = await startServer();
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
  });

  afterAll(async () => {
    await server.close();
  });

  /** Plays one round of six fighters against the barrow's goblins, and returns the round's initiative event. */
  async function roundWithSixFighters(seed: number) {
    const table = await createTable(referee, [alice], `Initiative ${seed}`);
    await referee.client.updateTable(table.id, {
      settings: { ruleset: { individual_initiative: true }, auto_resolve: false },
    });
    for (let index = 0; index < 6; index += 1) {
      await alice.client.addToRoster(
        table.id,
        (await createCharacter(alice, `Fighter ${index}`, 'fighter', 70 + index, table.id)).id,
      );
    }
    await referee.client.startGame(table.id, { adventure_id: 'builtin-barrow', seed });
    await alice.client.sendCommand(table.id, { command_type: 'enter_dungeon', dungeon_id: 'barrow' });
    for (const direction of ['east', 'east']) {
      await alice.client.sendCommand(table.id, { command_type: 'move_party', direction });
    }
    const engaged = await alice.client.sendCommand(table.id, { command_type: 'engage_battle' });
    expect(engaged.game.mode).toBe('battle');
    await referee.client.resolveRound(table.id, true);
    const feed = await referee.client.getFeed(table.id, { limit: 50 });
    const initiative = feed.entries
      .flatMap((entry) => (entry.kind === 'game' ? entry.events : []))
      .find((event) => event.event_type === 'initiative_rolled');
    return { table, initiative };
  }

  /** The roll-off rolls of an entry: every roll after the first, which is the one the total comes from. */
  const rollOff = (entry: { rolls: number[] }) => entry.rolls.slice(1);
  /** Compares two roll-offs the way the engine runs one: round by round, the higher roll acts first. */
  const higherRollOff = (a: number[], b: number[]) => {
    for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
      if (a[index] !== b[index]) return (a[index] ?? 0) > (b[index] ?? 0);
    }
    return true;
  };

  it('plays a round of seven rollers, which hung the game service before 2.17.0, and settles each tie by a roll-off', async () => {
    // Seed 1: Fighter 0 and Fighter 3 both total 4, and the roll-off puts Fighter 0 first. Seed 2 has a tie of three.
    for (const seed of [1, 2]) {
      const { initiative } = await roundWithSixFighters(seed);
      if (initiative?.event_type !== 'initiative_rolled') throw new Error('no initiative');
      expect(initiative.mode).toBe('individual');
      expect([...initiative.order].sort()).toEqual(initiative.entries.map((entry) => entry.key).sort());
      const byKey = new Map(initiative.entries.map((entry) => [entry.key, entry]));
      const totals = initiative.entries.map((entry) => entry.total);
      // Two entries have the same total, which the rule could not produce before osrlib 2.17.0.
      expect(new Set(totals).size).toBeLessThan(totals.length);
      initiative.order.forEach((key, position) => {
        const entry = byKey.get(key);
        const next = byKey.get(initiative.order[position + 1] ?? '');
        if (entry === undefined || next === undefined) return;
        // `order` never puts a lower total ahead of a higher one, and a tie follows the roll-off.
        expect(entry.total).toBeGreaterThanOrEqual(next.total);
        if (entry.total === next.total) expect(higherRollOff(rollOff(entry), rollOff(next))).toBe(true);
      });
    }
  });

  it('words the order of play from `order`, with the roll-off in the detail', async () => {
    const { table, initiative } = await roundWithSixFighters(1);
    if (initiative?.event_type !== 'initiative_rolled') throw new Error('no initiative');
    const view = (await alice.client.getGame(table.id)).view;
    const [line] = describeEvents([initiative as GameEvent], contextFromPlayerView(view));
    const names = initiative.order.flatMap((key) => {
      const member = view.party.find((candidate) => candidate.id === key);
      return member === undefined ? [] : [member.name];
    });
    expect(names).toHaveLength(6);
    const positions = names.map((name) => line?.text.indexOf(name) ?? -1);
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(line?.detail).toMatch(/in the roll-off/);
  });
});
