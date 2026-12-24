/**
 * New characters and goodbyes in the town of a game with no referee, in both kinds of it: `roll_recruit`,
 * `enrol_recruit`, and `leave_behind` against a real bxapi, and who plays the character that joins.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BxvttProblemError } from '@bxvtt/shared/client';
import type { GameState } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import {
  addNewCharacter,
  BXAPI_URL,
  createCharacter,
  createUser,
  startGamesAsBefore,
  startServer,
} from './helpers';

const BARROW = 'builtin-barrow';
const WREN = 'character-0001';
const ROLL = { command_type: 'roll_recruit' };
const UNA = { command_type: 'enrol_recruit', name: 'Una', class_id: 'fighter', alignment: 'neutral' };

let server: TestServer;
/** Plays Wren. */
let alice: TestUser;
/** Plays nobody. */
let bob: TestUser;

beforeAll(async () => {
  server = await startServer();
  alice = await createUser(server, 'Alice');
  bob = await createUser(server, 'Bob');
}, 60_000);

afterAll(async () => {
  await server.close();
}, 60_000);

/** The problem of a request that the server refuses. */
const problemOf = async (request: Promise<unknown>) => {
  try {
    await request;
  } catch (error) {
    if (error instanceof BxvttProblemError) return error.problem;
    throw error;
  }
  throw new Error('The server refused nothing.');
};

const players = ({ seats }: GameState) => Object.fromEntries(seats.map((seat) => [seat.name, seat.user_id]));

describe.each([
  ['a new game with no referee', 'absent'],
  ['a game with no referee that began on an older release', 'present'],
] as const)('in the town of %s', (_name, referee) => {
  /** Starts a game with Wren in it, which Bob has joined. */
  const begin = async (): Promise<string> => {
    const { id, invite_code } = await alice.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
    await bob.client.joinTable(invite_code);
    const wren = await createCharacter(alice, 'Wren', 'fighter', 21, id);
    await alice.client.addToRoster(id, wren.id);
    const restore = referee === 'present' ? startGamesAsBefore(server) : () => undefined;
    const game = await alice.client.startGame(id, { adventure_id: BARROW, seed: 1 });
    restore();
    expect(game.ruleset?.referee).toBe(referee);
    return id;
  };

  it('a character belongs to the person who adds it, is given away, and is left behind', async () => {
    const id = await begin();
    // Alice rolls, and Bob, who plays nobody, reads the same scores and uses them.
    const rolled = await alice.client.sendCommand(id, ROLL);
    expect(rolled.accepted).toBe(true);
    const scores = rolled.game.view.town_recruit?.ability_rolls;
    expect(scores).toBeDefined();
    expect((await bob.client.getGame(id)).view.town_recruit?.ability_rolls).toEqual(scores);
    const { game: joined, events } = await bob.client.sendCommand(id, UNA);
    const una = joined.view.party.at(-1);
    expect(events.map((event) => event.event_type)).toContain('member_added');
    expect(joined.view.town_recruit).toBeNull();
    expect(players(joined)).toEqual({ Wren: alice.id, Una: bob.id });
    // No stored character stands behind her, so she isn't on the roster.
    expect((await bob.client.getTable(id)).roster.map((entry) => entry.name)).toEqual(['Wren']);
    await bob.client.setSeat(id, una?.id ?? '', alice.id);
    expect(players(await bob.client.getGame(id))).toEqual({ Wren: alice.id, Una: alice.id });
    const leave = { command_type: 'leave_behind', character_id: una?.id ?? '' };
    expect(await problemOf(bob.client.sendCommand(id, leave))).toMatchObject({
      code: 'forbidden',
      detail: 'Alice plays Una.',
    });
    const left = await alice.client.sendCommand(id, leave);
    expect(left.accepted).toBe(true);
    expect(players(left.game)).toEqual({ Wren: alice.id });
  });

  it('two friends who roll at once see one set of scores, and a new roll refuses choices for the old', async () => {
    const id = await begin();
    const { revision } = await alice.client.getGame(id);
    const rolls = await Promise.allSettled([
      alice.client.sendCommand(id, ROLL, revision),
      bob.client.sendCommand(id, ROLL, revision),
    ]);
    expect(rolls.map((roll) => roll.status).sort()).toEqual(['fulfilled', 'rejected']);
    const late = rolls.find((roll) => roll.status === 'rejected');
    expect(late?.reason).toMatchObject({ problem: { code: 'revision_conflict' } });
    const seen = await alice.client.getGame(id);
    const again = await bob.client.sendCommand(id, ROLL);
    expect(again.game.view.town_recruit?.ability_rolls).not.toEqual(seen.view.town_recruit?.ability_rolls);
    // Alice chose for the scores that Bob's roll replaced.
    expect(await problemOf(alice.client.sendCommand(id, UNA, seen.revision))).toMatchObject({
      code: 'revision_conflict',
      acted_first: { user_id: bob.id },
    });
    expect(players(await alice.client.getGame(id))).toEqual({ Wren: alice.id });
  });

  it('two people who add a character at once get one member with one player', async () => {
    const id = await begin();
    await alice.client.sendCommand(id, ROLL);
    // With no revision in the requests, both reach the game service, which has one set of scores.
    const answers = await Promise.all([
      alice.client.sendCommand(id, UNA),
      bob.client.sendCommand(id, { ...UNA, name: 'Ivo' }),
    ]);
    expect(answers.map((answer) => answer.accepted).sort()).toEqual([false, true]);
    const { view, seats } = await alice.client.getGame(id);
    expect(seats.map((seat) => seat.member_id)).toEqual(view.party.map((member) => member.id));
    expect(players({ seats } as GameState)).toEqual(
      answers[0].accepted ? { Wren: alice.id, Una: alice.id } : { Wren: alice.id, Ivo: bob.id },
    );
  });

  it('a character whose person left as they joined has no player, and a friend takes them', async () => {
    const id = await begin();
    await alice.client.sendCommand(id, ROLL);
    const { bxapi } = server.server.ctx;
    const request = bxapi.request.bind(bxapi);
    let leaving: Promise<unknown> | undefined;
    const spy = vi.spyOn(bxapi, 'request').mockImplementation((async (
      ...args: Parameters<typeof request>
    ) => {
      const answer = await request(...args);
      if (String(args[2]?.rawBody).includes('enrol_recruit')) {
        leaving = bob.client.leaveTable(id);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return answer;
    }) as typeof bxapi.request);
    await bob.client.sendCommand(id, UNA).catch(() => undefined);
    spy.mockRestore();
    expect(leaving).toBeDefined();
    await leaving;
    const game = await alice.client.getGame(id);
    expect(players(game)).toEqual({ Wren: alice.id, Una: null });
    await alice.client.setSeat(id, game.view.party.at(-1)?.id ?? '', alice.id);
    expect(players(await alice.client.getGame(id))).toEqual({ Wren: alice.id, Una: alice.id });
  });

  it('a character who joined as the server stopped has no player, and a friend takes them', async () => {
    const id = await begin();
    const { game } = await bob.client.sendCommand(id, ROLL);
    // The game service adds Una, and the server never records whose she is.
    const added = await fetch(`${BXAPI_URL}/v1/sessions/${encodeURIComponent(game.session_id)}/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(UNA),
    });
    expect(added.status).toBe(200);
    expect(await problemOf(alice.client.sendCommand(id, ROLL))).toMatchObject({ code: 'revision_conflict' });
    const found = await bob.client.getGame(id);
    expect(players(found)).toEqual({ Wren: alice.id, Una: null });
    await bob.client.setSeat(id, found.view.party.at(-1)?.id ?? '', bob.id);
    expect(players(await bob.client.getGame(id))).toEqual({ Wren: alice.id, Una: bob.id });
  });

  it('the last player character standing stays in the party, with the reason of the game service', async () => {
    const id = await begin();
    const leave = { command_type: 'leave_behind', character_id: WREN };
    const before = (await alice.client.getGame(id)).view.town_leave_behind_rejections[WREN];
    expect(before).toMatchObject([{ code: 'party.leave_behind.last_player_character' }]);
    expect((await alice.client.sendCommand(id, leave)).accepted).toBe(false);
    const { game } = await addNewCharacter(bob, id, 'Una');
    expect(game.view.town_leave_behind_rejections[WREN]).toEqual([]);
  });

  it('nobody gives a class to scores that nobody rolled, or adds a character outside a town', async () => {
    const id = await begin();
    const refused = await bob.client.sendCommand(id, UNA);
    expect(refused.accepted).toBe(false);
    expect(players(refused.game)).toEqual({ Wren: alice.id });
    const enter = { command_type: 'enter_dungeon', dungeon_id: 'barrow' };
    expect((await alice.client.sendCommand(id, enter)).accepted).toBe(true);
    const outside = await bob.client.sendCommand(id, ROLL).then(
      (result) => result.accepted,
      () => false,
    );
    expect(outside).toBe(false);
  });
});
