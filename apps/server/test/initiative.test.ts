import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  contextFromPlayerView,
  describeEvents,
  emptyContext,
  entryGroupCounts,
  extendContextWithEntryNames,
} from '@bxvtt/shared/text';
import type { GameEntry, GameEvent } from '@bxvtt/shared/protocol';
import { GameService } from '../src/game/service';
import type { TestServer, TestUser } from './helpers';
import {
  createCharacter,
  createFromRoll,
  createTable,
  createUser,
  startServer,
  WITHOUT_A_MAP,
} from './helpers';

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
    const initiativeIn = async (user: TestUser) =>
      (await user.client.getFeed(table.id, { limit: 50 })).entries
        .flatMap((entry) => (entry.kind === 'game' ? entry.events : []))
        .find((event) => event.event_type === 'initiative_rolled');
    return { table, initiative: await initiativeIn(referee), playerInitiative: await initiativeIn(alice) };
  }

  /** An entry's total, which the referee's copy always has. */
  const totalOf = (entry: { total?: number }) => {
    if (entry.total === undefined) throw new Error('The referee copy has no total.');
    return entry.total;
  };
  /** The roll-off rolls of an entry: every roll after the first, which is the one the total comes from. */
  const rollOff = (entry: { rolls?: number[] }) => (entry.rolls ?? []).slice(1);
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
      const totals = initiative.entries.map(totalOf);
      // Two entries have the same total, which the rule could not produce before osrlib 2.17.0.
      expect(new Set(totals).size).toBeLessThan(totals.length);
      initiative.order.forEach((key, position) => {
        const entry = byKey.get(key);
        const next = byKey.get(initiative.order[position + 1] ?? '');
        if (entry === undefined || next === undefined) return;
        // `order` never puts a lower total ahead of a higher one, and a tie follows the roll-off.
        expect(totalOf(entry)).toBeGreaterThanOrEqual(totalOf(next));
        if (totalOf(entry) === totalOf(next)) expect(higherRollOff(rollOff(entry), rollOff(next))).toBe(true);
      });
    }
  });

  it('names the side that `order` puts first, with every roll and the roll-off in the detail', async () => {
    const { table, initiative } = await roundWithSixFighters(1);
    if (initiative?.event_type !== 'initiative_rolled') throw new Error('no initiative');
    const view = (await alice.client.getGame(table.id)).view;
    const [line] = describeEvents([initiative as GameEvent], contextFromPlayerView(view));
    // Each side acts as a whole in a battle without a map, so the line names no order of combatants.
    const partyFirst = initiative.order[0]?.startsWith('character-') === true;
    expect(line?.text).toBe(partyFirst ? 'The party wins initiative.' : 'The goblins win initiative.');
    const names = view.party.map((member) => member.name);
    expect(names).toHaveLength(6);
    for (const name of names) expect(line?.detail).toContain(name);
    expect(line?.detail).toMatch(/in the roll-off/);
  });

  it('gives a player every roll and roll-off, the monsters’ included, in the referee’s words', async () => {
    const { table, initiative, playerInitiative } = await roundWithSixFighters(1);
    if (initiative === undefined || playerInitiative === undefined) throw new Error('no initiative');
    // Seed 1 has a roll-off between a fighter and the goblins.
    expect(playerInitiative).toEqual(initiative);
    const ctx = contextFromPlayerView((await alice.client.getGame(table.id)).view);
    const [line] = describeEvents([playerInitiative as GameEvent], ctx);
    expect(line).toEqual(describeEvents([initiative as GameEvent], ctx)[0]);
    expect(line?.detail).toMatch(/goblins rolled \d.* in the roll-off/i);
  });
});

describe('the winner of side initiative in what a player receives', () => {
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

  const nameless = (entry: GameEntry) => extendContextWithEntryNames(emptyContext(), entry.names);

  /** One round of a fighter with a two-handed sword against goblins and a zombie, as each reader's feed has it. */
  const roundOf = async (combat_mode: 'abstract' | 'tactical', seed: number) => {
    const { id } = await createTable(referee, [alice]);
    await referee.client.updateTable(id, {
      settings: {
        auto_resolve: false,
        ruleset: { ...WITHOUT_A_MAP, combat_mode },
      },
    });
    const brenna = await createFromRoll(
      alice,
      {
        name: 'Brenna',
        class_id: 'fighter',
        alignment: 'lawful',
        purchases: [{ item_id: 'two_handed_sword' }],
        equip_item_ids: ['two_handed_sword'],
      },
      51,
      id,
    );
    await alice.client.addToRoster(id, brenna.id);
    await referee.client.startGame(id, { adventure_id: 'builtin-barrow', seed });
    const send = async (command: Record<string, unknown>) => {
      const result = await referee.client.sendCommand(id, command as never);
      expect(result.rejections, JSON.stringify(command)).toEqual([]);
      return result.game;
    };
    await send({ command_type: 'enter_dungeon', dungeon_id: 'barrow' });
    for (const template_id of ['goblin', 'zombie'])
      await send({
        command_type: 'spawn_monsters',
        template_id,
        count_fixed: 2,
        distance_feet: 10,
        aware: true,
        party_aware: true,
        stance: 'hostile',
      });
    const mode = (await alice.client.getGame(id)).mode;
    if (mode === 'encounter') await send({ command_type: 'engage_battle' });
    if (combat_mode === 'tactical') {
      const declared = await alice.client.declareTactical(id, 'character-0001', {
        weapon_id: 'two_handed_sword',
      });
      expect(declared.refusals).toEqual([]);
      await alice.client.openTacticalRound(id);
    } else {
      const target = (await alice.client.getGame(id)).view.encounter?.groups[0]?.id;
      await alice.client.declare(id, 'character-0001', {
        action: 'attack',
        weapon_id: 'two_handed_sword',
        target_group_id: target,
        move: 'close',
      });
      const resolved = await referee.client.resolveRound(id);
      expect(resolved.accepted).toBe(true);
    }
    const read = async (user: TestUser) => {
      const { entries } = await user.client.getFeed(id, { limit: 100 });
      for (const entry of entries) {
        if (entry.kind !== 'game') continue;
        const event = entry.events.find((candidate) => /initiative_rolled$/.test(candidate.event_type));
        if (event === undefined) continue;
        return {
          event: event as Extract<GameEvent, { event_type: 'initiative_rolled' }>,
          // The names that the entry recorded, as after a reload when the battle is over.
          line: describeEvents([event], nameless(entry), { groupCounts: entryGroupCounts(entry.names) })[0],
        };
      }
      throw new Error('The feed has no initiative roll.');
    };
    return { id, theirs: await read(referee), ours: await read(alice) };
  };

  it.each(['abstract', 'tactical'] as const)(
    'is the side with the higher roll, by the groups that rolled (%s)',
    async (mode) => {
      const winners = new Set<string>();
      for (let seed = 1; seed <= 20 && winners.size < 2; seed += 1) {
        const { theirs, ours } = await roundOf(mode, seed);
        const total = (key: string) =>
          theirs.event.entries.find((entry) => entry.key === key)?.total ?? Number.NaN;
        const winner = total('party') > total('monsters') ? 'party' : 'monsters';
        winners.add(winner);
        // The slow sword puts Brenna last, whoever won.
        expect(ours.event.order.at(-1)).toBe('character-0001');
        expect(ours.event).toEqual(theirs.event);
        expect(ours.line).toEqual(theirs.line);
        expect(ours.line?.text).toMatch(
          winner === 'party' ? /^The party wins initiative\./ : /^The goblins win initiative\./,
        );
        expect(ours.line?.detail).toMatch(/^Party rolled .* The goblins rolled /);
      }
      expect(winners.size).toBe(2);
    },
    120_000,
  );

  it("comes from the referee's copy in an entry stored without it, and is left out when there is no such copy", async () => {
    // A roll that the party wins, although the slow sword puts Brenna after the goblins.
    const wonBy = ({ theirs }: Awaited<ReturnType<typeof roundOf>>) =>
      /^The party wins/.test(theirs.line?.text ?? '');
    let round = await roundOf('abstract', 1);
    for (let seed = 2; seed <= 20 && !wonBy(round); seed += 1) round = await roundOf('abstract', seed);
    expect(wonBy(round)).toBe(true);
    const { db } = server.server.ctx;
    const history = () => alice.client.getFeed(round.id, { limit: 100 });
    // A copy that has the monsters' total needs no winner beside it.
    expect(JSON.stringify(await history())).not.toContain('"winner"');
    const rolledIn = async () =>
      (await history()).entries
        .flatMap((entry) => (entry.kind === 'game' ? entry.events : []))
        .flatMap((event) => (event.event_type === 'initiative_rolled' ? [event] : []));
    const [whole] = await rolledIn();
    if (whole === undefined) throw new Error('The feed has no initiative roll.');
    // An older release stored a player's copy without the monsters' numbers.
    const older = {
      ...whole,
      entries: whole.entries.map((entry) => (entry.key === 'monsters' ? { key: entry.key } : entry)),
    };
    for (const row of db.all(
      `SELECT seq, data_json FROM feed WHERE table_id = ? AND kind = 'game'`,
      round.id,
    )) {
      const body = JSON.parse(String(row.data_json)) as { events: Record<string, unknown>[] };
      body.events = body.events.map((event) => (event.event_type === 'initiative_rolled' ? older : event));
      db.run('UPDATE feed SET data_json = ? WHERE seq = ?', JSON.stringify(body), Number(row.seq));
    }
    // Only the winner comes from the referee's copy.
    expect(await rolledIn()).toEqual([{ ...older, winner: 'party' }]);

    db.run('UPDATE feed SET referee_json = NULL WHERE table_id = ?', round.id);
    const rolled = await rolledIn();
    expect(rolled).toEqual([older]);
    expect(describeEvents(rolled, emptyContext())[0]?.text).toMatch(/^The party rolls initiative\./);

    // The server looks nowhere else, so the entry still names nobody after the server starts again.
    const { ctx } = server.server;
    await new GameService(ctx).load(round.id, ctx.tables.game(round.id)?.sessionId ?? '');
    expect(JSON.stringify(await history())).not.toContain('"winner"');
  }, 120_000);
});
