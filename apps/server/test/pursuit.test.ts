/**
 * A pursuit in one input: `evade`, and then `wait` with `until_pursuit_ends`, in the priory of The Drowned Bell. The two
 * goblins of its guardroom run as fast as this party, so the pursuit lasts for as long as the game lets it.
 */
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BxvttProblemError } from '@bxvtt/shared/client';
import type { Command, GameEntry, GameEvent } from '@bxvtt/shared/protocol';
import { describeRecordedRejections, emptyContext } from '@bxvtt/shared/text';
import { findRepoRoot } from '../src/config';
import type { TestServer, TestUser } from './helpers';
import {
  connect,
  createCharacter,
  createFromRoll,
  createTable,
  createUser,
  findRefereeData,
  startGamesAsBefore,
  startServer,
} from './helpers';

const ADVENTURE_ID = 'sample:the-drowned-bell';
const EVADE: Command = { command_type: 'evade', drop: 'none' };
const RUN: Command = { command_type: 'wait', until_pursuit_ends: true };

/** The number of each round of a pursuit in the events. */
const roundsOf = (events: readonly GameEvent[]): number[] =>
  events.flatMap((event) => (event.event_type === 'pursuit' ? [event.round] : []));

describe.each([
  ['a new game with no referee', 'absent'],
  ['a game with no referee that began on an older release', 'present'],
  ['a table with a referee', 'refereed'],
] as const)('a pursuit in one input, in %s', (_name, kind) => {
  let server: TestServer;
  let ruth: TestUser;
  /** The caller at a table with a referee. */
  let alice: TestUser;
  let bob: TestUser;
  let tableId: string;

  beforeAll(async () => {
    const bell = await readFile(`${findRepoRoot()}/adventures/the-drowned-bell.json`, 'utf8');
    server = await startServer({}, { 'the-drowned-bell.json': bell });
    ruth = await createUser(server, 'Ruth');
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
    if (kind === 'present') startGamesAsBefore(server);
    if (kind === 'refereed') {
      tableId = (await createTable(ruth, [alice, bob])).id;
    } else {
      const table = await alice.client.createTable({ kind: 'no_referee', adventure_id: ADVENTURE_ID });
      await bob.client.joinTable(table.invite_code);
      tableId = table.id;
    }
    const starter = kind === 'refereed' ? ruth : alice;
    if (kind === 'refereed') {
      // The rolled party has a member in chainmail, so this one has too, and runs at the same speed.
      const wren = await createFromRoll(
        alice,
        {
          name: 'Wren',
          class_id: 'fighter',
          alignment: 'lawful',
          purchases: [{ item_id: 'chainmail' }],
          equip_item_ids: ['chainmail'],
        },
        109,
        tableId,
      );
      await alice.client.addToRoster(tableId, wren.id);
      const odo = await createCharacter(bob, 'Odo', 'fighter', 24, tableId);
      await bob.client.addToRoster(tableId, odo.id);
      await ruth.client.updateTable(tableId, {
        settings: { party_control: 'caller', caller_user_id: alice.id },
      });
    } else await alice.client.rollParty(tableId, { seed: 41 });
    await starter.client.startGame(tableId, {
      adventure_id: ADVENTURE_ID,
      seed: kind === 'refereed' ? 2 : 22,
    });
    await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'priory' });
    let { game } = await alice.client.sendCommand(tableId, {
      command_type: 'move_party',
      direction: 'north',
    });
    for (let step = 0; step < 2 && game.mode === 'exploring'; step += 1)
      ({ game } = await alice.client.sendCommand(tableId, {
        command_type: 'move_party',
        direction: 'north',
      }));
    expect(game.mode).toBe('encounter');
  });

  afterAll(async () => {
    await server.close();
  });

  it('refuses the long wait while no one is chasing the party, and says so', async () => {
    const result = await alice.client.sendCommand(tableId, RUN);
    expect(result.accepted).toBe(false);
    expect(result.rejections.map((rejection) => rejection.code)).toEqual(['encounter.wait.no_pursuit']);
    expect(describeRecordedRejections(result.rejections, emptyContext())).toBe(
      'No one is chasing the party.',
    );
  });

  it('runs a pursuit at equal speed to its end in two commands, whatever the number of rounds', async () => {
    const watcher = await connect(server, bob, tableId);
    const { revision } = await alice.client.getGame(tableId);
    // In a game with friends, two people press Flee at once. One flight starts, and the other person's is refused.
    const flights = await Promise.allSettled(
      (kind === 'refereed' ? [alice] : [alice, bob]).map((user) =>
        user.client.sendCommand(tableId, EVADE, revision),
      ),
    );
    const started = flights.flatMap((flight) => (flight.status === 'fulfilled' ? [flight.value] : []));
    expect(started).toHaveLength(1);
    for (const flight of flights)
      if (flight.status === 'rejected')
        expect((flight.reason as BxvttProblemError).problem.code).toBe('revision_conflict');
    const [fled] = started;
    expect(fled?.game.view.encounter?.pursuit_gap_feet).toEqual(expect.any(Number));

    const saves = (await alice.client.listSaves(tableId)).items.length;
    const ran = await alice.client.sendCommand(tableId, RUN, fled?.game.revision);
    expect(ran.accepted).toBe(true);
    const rounds = roundsOf([...(fled?.events ?? []), ...ran.events]);
    expect(rounds.length).toBeGreaterThan(20);
    expect(rounds).toEqual(rounds.map((_, index) => index + 1));
    expect(ran.game.mode).toBe('exploring');
    // Running makes no save, because a save is from before an encounter, not from inside it.
    expect((await alice.client.listSaves(tableId)).items).toHaveLength(saves);

    // Everyone else gets the pursuit as one entry, with every round in it and nothing of the referee's.
    const page = await bob.client.getFeed(tableId, { limit: 10 });
    const entry = page.entries.findLast((each): each is GameEntry => each.kind === 'game');
    expect(entry).toMatchObject({ command_type: 'wait', user_id: alice.id });
    expect(roundsOf(entry?.events ?? [])).toEqual(rounds.slice(1));
    // The largest answer of a pursuit stays far below what a connection may buffer.
    expect(JSON.stringify(ran).length).toBeLessThan(100_000);
    const texts = watcher.messages.map((message) => JSON.stringify(message));
    expect(findRefereeData(texts)).toEqual([]);
    watcher.close();
  });
});
