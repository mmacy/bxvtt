/**
 * Characters who wait in town and come back, and a fallen party in town, against a real bxapi: who may send `rejoin` and
 * `leave_adventure`, and who plays a character who comes back.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isProblem } from '@bxvtt/shared/client';
import type { Command, GameEntry, GameState } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import { addNewCharacter, createCharacter, createTable, createUser, startServer } from './helpers';

const BARROW = 'builtin-barrow';
/** Alice's fighter. */
const WREN = 'character-0001';
/** Bob's fighter. */
const ODO = 'character-0002';

const leave = (character_id: string): Command => ({ command_type: 'leave_behind', character_id });
const rejoin = (character_id: string): Command => ({ command_type: 'rejoin', character_id });
const LEAVE_ADVENTURE: Command = { command_type: 'leave_adventure' };
const TO_TOWN: Command = { command_type: 'place_party', location: { kind: 'town' } };

let server: TestServer;
let ruth: TestUser;
let alice: TestUser;
let bob: TestUser;
let cass: TestUser;
/** The stored characters. */
let wrenId: string;
let odoId: string;

beforeAll(async () => {
  server = await startServer({ quotas: { tablesPerUser: 10_000 } });
  ruth = await createUser(server, 'Ruth');
  alice = await createUser(server, 'Alice');
  bob = await createUser(server, 'Bob');
  cass = await createUser(server, 'Cass');
  const { id } = await createTable(ruth, [alice, bob]);
  wrenId = (await createCharacter(alice, 'Wren', 'fighter', 21, id)).id;
  odoId = (await createCharacter(bob, 'Odo', 'fighter', 24, id)).id;
}, 60_000);

afterAll(async () => {
  await server.close();
}, 60_000);

/** A game with no referee in town: Alice plays Wren, Bob plays Odo, and Cass plays nobody. */
const begin = async (): Promise<string> => {
  const { id, invite_code } = await alice.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
  await bob.client.joinTable(invite_code);
  await cass.client.joinTable(invite_code);
  await alice.client.addToRoster(id, wrenId);
  await bob.client.addToRoster(id, odoId);
  await alice.client.startGame(id, { adventure_id: BARROW, seed: 1 });
  return id;
};

/** The same people at a table where Ruth is the referee. */
const beginWithReferee = async (): Promise<string> => {
  const { id } = await createTable(ruth, [alice, bob, cass]);
  await alice.client.addToRoster(id, wrenId);
  await bob.client.addToRoster(id, odoId);
  await ruth.client.startGame(id, { adventure_id: BARROW, seed: 1 });
  return id;
};

/** Does what only the engine's referee commands do, which no person in a game with no referee can. */
const force = async (id: string, ...commands: Command[]): Promise<GameState> => {
  const user = await alice.client.me();
  for (const command of commands) {
    const result = await server.server.ctx.game.command(id, user, 'referee', { command }, 'req_force');
    expect(result.rejections).toEqual([]);
  }
  return alice.client.getGame(id);
};

/** Takes the party to the barrow, kills everyone in it, and brings the bodies to town. */
const fall = async (id: string): Promise<GameState> => {
  await force(id, { command_type: 'enter_dungeon', dungeon_id: 'barrow' });
  const { view } = await alice.client.getGame(id);
  const blows = view.party.map((member) => ({
    command_type: 'damage_member',
    character_id: member.id,
    amount: 1000,
  }));
  return force(id, ...blows, TO_TOWN);
};

/** What came of a command: done, the game's reason, or the server's refusal. */
const outcome = async (user: TestUser, id: string, command: Command, revision?: number): Promise<string> => {
  try {
    const { accepted, rejections } = await user.client.sendCommand(id, command, revision);
    return accepted ? 'done' : (rejections[0]?.code ?? 'refused');
  } catch (error) {
    if (!isProblem(error)) throw error;
    return `${error.problem.code}: ${error.problem.detail}`;
  }
};

/** The refusal of a request that isn't a command. */
const refusal = async (request: Promise<unknown>): Promise<string> => {
  try {
    await request;
    return 'done';
  } catch (error) {
    if (!isProblem(error)) throw error;
    return `${error.problem.code}: ${error.problem.detail}`;
  }
};

const byName = (seats: GameState['seats'] = []) =>
  Object.fromEntries(seats.map((seat) => [seat.name, seat.user_id]));

/** The newest entry of the feed that a command made, as a person reads it. */
const lastEntry = async (user: TestUser, id: string): Promise<GameEntry> => {
  const { entries } = await user.client.getFeed(id);
  const entry = entries.filter((each): each is GameEntry => each.kind === 'game').at(-1);
  if (entry === undefined) throw new Error('The feed has no command.');
  return entry;
};

describe('a character who waits in town, in a game with no referee', () => {
  it('belongs to nobody in the party until the person who played them brings them back', async () => {
    const id = await begin();
    expect(await outcome(bob, id, leave(ODO))).toBe('done');
    expect(await lastEntry(cass, id)).toMatchObject({ waits_in_town: true });
    for (const user of [alice, bob, cass]) {
      const game = await user.client.getGame(id);
      expect(game.view.away.map((character) => character.id)).toEqual([ODO]);
      expect(byName(game.seats)).toEqual({ Wren: alice.id });
      expect(byName(game.waiting)).toEqual({ Odo: bob.id });
    }
    // Bob plays nobody in the party now, so he doesn't act for it, and Odo is still his alone.
    expect(await outcome(bob, id, { command_type: 'seek_retainers' })).toMatch(/^forbidden/);
    expect(await outcome(alice, id, rejoin(ODO))).toBe('forbidden: Bob plays Odo.');
    await bob.client.setAway(id, true);
    expect(await outcome(cass, id, rejoin(ODO))).toBe('forbidden: Bob plays Odo.');
    expect(await outcome(bob, id, rejoin(ODO))).toBe('done');
    const game = await cass.client.getGame(id);
    expect(byName(game.seats)).toEqual({ Wren: alice.id, Odo: bob.id });
    expect(game.waiting).toEqual([]);
    expect(await lastEntry(cass, id)).toMatchObject({ returned_from_kind: 'player_character' });
  });

  it('stays on the roster, where nobody deletes them or takes them off', async () => {
    const kept = odoId;
    // One who is in no other game.
    odoId = (await createCharacter(bob, 'Odo', 'fighter', 24)).id;
    const id = await begin();
    await outcome(bob, id, leave(ODO));
    const { roster, name } = await alice.client.getTable(id);
    const entry = roster.find((each) => each.name === 'Odo');
    expect(entry).toMatchObject({ member_id: null, left_game: false, away_member_id: ODO });
    expect(roster.find((each) => each.name === 'Wren')).toMatchObject({ away_member_id: null });
    expect(await refusal(bob.client.removeFromRoster(id, entry?.id ?? ''))).toBe(
      'game_active: Odo waits in town.',
    );
    expect(await refusal(alice.client.removeFromRoster(id, entry?.id ?? ''))).toMatch(
      /^forbidden: Bob plays/,
    );
    expect(await refusal(bob.client.deleteCharacter(odoId))).toBe(
      `game_active: Odo waits in town at the table “${name}”.`,
    );
    odoId = kept;
  });

  it('comes back to the same person after a restore', async () => {
    const id = await begin();
    const together = await alice.client.createSave(id, 'Together');
    await outcome(bob, id, leave(ODO));
    const apart = await alice.client.createSave(id, 'Apart');
    const restore = async (saveId: string) => {
      const { question } = await alice.client.askToRestore(id, saveId);
      if (question !== null)
        for (const user of [bob, cass])
          await user.client.answerRestore(id, question.id, 'agree').catch(() => null);
      // Bob's next order is for the restored game.
      await bob.client.getGame(id);
      return alice.client.getGame(id);
    };
    let game = await restore(together.id);
    expect([byName(game.seats), byName(game.waiting)]).toEqual([{ Wren: alice.id, Odo: bob.id }, {}]);
    game = await restore(apart.id);
    expect([byName(game.seats), byName(game.waiting)]).toEqual([{ Wren: alice.id }, { Odo: bob.id }]);
    expect((await alice.client.getTable(id)).roster.find((each) => each.name === 'Odo')).toMatchObject({
      left_game: false,
      away_member_id: ODO,
    });
    expect(await outcome(alice, id, rejoin(ODO))).toBe('forbidden: Bob plays Odo.');
    expect(await outcome(bob, id, rejoin(ODO))).toBe('done');
    expect(byName((await alice.client.getGame(id)).seats)).toEqual({ Wren: alice.id, Odo: bob.id });
  });

  it('is brought back by anyone, with no player, once that person has left the game', async () => {
    const id = await begin();
    await outcome(bob, id, leave(ODO));
    await bob.client.leaveTable(id);
    expect(byName((await cass.client.getGame(id)).waiting)).toEqual({ Odo: null });
    await cass.client.setAway(id, true);
    expect(await outcome(cass, id, rejoin(ODO))).toMatch(/^forbidden/);
    await cass.client.setAway(id, false);
    expect(await outcome(cass, id, rejoin(ODO))).toBe('done');
    expect(byName((await cass.client.getGame(id)).seats)).toEqual({ Wren: alice.id, Odo: null });
  });

  it('and another come back when two people press at once, and one comes back once', async () => {
    const id = await begin();
    const una = (await addNewCharacter(cass, id, 'Una')).game.view.party.at(-1)?.id ?? '';
    await outcome(bob, id, leave(ODO));
    await outcome(cass, id, leave(una));
    const { revision } = await alice.client.getGame(id);
    expect(await outcome(bob, id, rejoin(ODO), revision)).toBe('done');
    expect(await outcome(cass, id, rejoin(una), revision)).toBe('done');
    await outcome(bob, id, leave(ODO));
    const again = (await alice.client.getGame(id)).revision;
    expect(await outcome(bob, id, rejoin(ODO), again)).toBe('done');
    expect(await outcome(bob, id, rejoin(ODO), again)).toMatch(/^revision_conflict/);
  });
});

describe('a fallen party in town with no referee', () => {
  it('has the names of the dead with the arrival, and with no other entry', async () => {
    const id = await begin();
    const entries = async () =>
      (await alice.client.getFeed(id)).entries.filter((entry): entry is GameEntry => entry.kind === 'game');
    expect(
      (await entries()).some((entry) => 'dead_on_arrival' in entry && entry.dead_on_arrival?.length),
    ).toBe(false);
    await fall(id);
    const home = (await entries()).findLast((entry) => entry.dead_on_arrival !== undefined);
    expect(home?.events.some((event) => event.event_type === 'location_entered')).toBe(true);
    expect(home?.dead_on_arrival).toEqual([
      { id: WREN, name: 'Wren' },
      { id: ODO, name: 'Odo' },
    ]);
    const [blow] = (await entries()).filter((entry) =>
      entry.events.some(({ event_type }) => event_type === 'death'),
    );
    expect(blow?.dead_on_arrival).toBeUndefined();
  });

  it('ends its game, whoever asks, and only once it has fallen', async () => {
    const id = await begin();
    const offers = (game: GameState) => game.commands.map((command) => command.command_type);
    expect(offers(await alice.client.getGame(id))).not.toContain('leave_adventure');
    expect(await outcome(alice, id, LEAVE_ADVENTURE)).toMatch(/^forbidden/);
    const game = await fall(id);
    expect(game).toMatchObject({ mode: 'town', view: { party_fallen: true, expedition_open: true } });
    expect(offers(game)).toContain('leave_adventure');
    expect(offers(game)).not.toContain('carry_on');
    expect(await outcome(alice, id, { command_type: 'carry_on', character_ids: [ODO] })).toMatch(
      /^forbidden/,
    );
    // Nobody acts for a party in which nobody lives, and Cass plays nobody.
    await cass.client.setAway(id, true);
    expect(await outcome(cass, id, LEAVE_ADVENTURE)).toMatch(/^forbidden/);
    await cass.client.setAway(id, false);
    expect(await outcome(cass, id, LEAVE_ADVENTURE)).toBe('done');
    expect((await alice.client.getTable(id)).game).toMatchObject({ mode: 'game_over', result: 'lost' });
  });

  it("can't strand itself: a newcomer doesn't lift the fall, and the end stays open", async () => {
    const id = await begin();
    const una = (await addNewCharacter(cass, id, 'Una')).game.view.party.at(-1)?.id ?? '';
    await outcome(cass, id, leave(una));
    await fall(id);
    // The game refuses what the party can't do, and the server lets the right people hear it.
    expect(await outcome(cass, id, rejoin(una))).toBe('party.fallen');
    const { game } = await addNewCharacter(alice, id, 'Ivo');
    expect(game.view.party_fallen).toBe(true);
    expect(await outcome(alice, id, { command_type: 'end_expedition' })).toBe('party.fallen');
    // A character whom a fallen party leaves doesn't wait.
    expect(await outcome(bob, id, leave(ODO))).toBe('done');
    expect(await lastEntry(bob, id)).toMatchObject({ waits_in_town: false });
    const after = await bob.client.getGame(id);
    expect(byName(after.waiting)).toEqual({ Una: cass.id });
    expect((await bob.client.getTable(id)).roster.find((each) => each.name === 'Odo')).toMatchObject({
      left_game: true,
      away_member_id: null,
    });
    expect(await outcome(bob, id, LEAVE_ADVENTURE)).toBe('done');
  });
});

describe('at a table with a referee', () => {
  it('the referee alone leaves a character in town and brings them back to their player', async () => {
    const id = await beginWithReferee();
    expect(await outcome(bob, id, leave(ODO))).toMatch(/^referee_command/);
    expect(await outcome(ruth, id, leave(ODO))).toBe('done');
    // The players' copy says what became of Odo, and not which command it was.
    expect(await lastEntry(bob, id)).toMatchObject({ command_type: null, waits_in_town: true });
    expect(byName((await bob.client.getGame(id)).waiting)).toEqual({ Odo: bob.id });
    expect(await refusal(ruth.client.addGameMember(id, odoId))).toBe(
      'duplicate_character: Odo waits in town.',
    );
    expect(await refusal(bob.client.addToRoster(id, odoId))).toBe('duplicate_character: Odo waits in town.');
    expect(await refusal(ruth.client.setSeat(id, ODO, cass.id))).toMatch(/^not_found/);
    expect(await outcome(bob, id, rejoin(ODO))).toMatch(/^referee_command/);
    expect(await outcome(ruth, id, rejoin(ODO))).toBe('done');
    expect(byName((await bob.client.getGame(id)).seats)).toEqual({ Wren: alice.id, Odo: bob.id });
  });

  it('a retainer whose employer is gone comes back as a player character whom nobody plays', async () => {
    const id = await beginWithReferee();
    const una = (await addNewCharacter(ruth, id, 'Una')).game.view.party.at(-1)?.id ?? '';
    const terms = { member_id: una, employer_id: ODO };
    await force(id, { command_type: 'set_retainer', ...terms });
    await force(id, { command_type: 'damage_member', character_id: una, amount: 1000 }, leave(una));
    expect((await ruth.client.getGame(id)).waiting).toEqual([]);
    expect(await outcome(ruth, id, rejoin(una))).toBe('done');
    expect((await lastEntry(ruth, id)).returned_from_kind).toBe('retainer');
    await force(id, leave(una), { command_type: 'remove_member', character_id: ODO });
    expect(await outcome(ruth, id, rejoin(una))).toBe('done');
    const entry = await lastEntry(ruth, id);
    expect(entry.returned_from_kind).toBe('retainer');
    expect(entry.events).toContainEqual(
      expect.objectContaining({ event_type: 'member_added', kind: 'player_character' }),
    );
    expect(byName((await ruth.client.getGame(id)).seats)).toEqual({ Wren: alice.id, Una: null });
  });

  it('only the referee ends the game of a fallen party, and nobody ends one that stands', async () => {
    const id = await beginWithReferee();
    expect(await outcome(ruth, id, LEAVE_ADVENTURE)).toMatch(/^forbidden/);
    await fall(id);
    expect(await outcome(alice, id, LEAVE_ADVENTURE)).toMatch(/^referee_command/);
    expect(await outcome(ruth, id, { command_type: 'carry_on', character_ids: [ODO] })).toMatch(/^forbidden/);
    expect(await outcome(ruth, id, LEAVE_ADVENTURE)).toBe('done');
    expect((await ruth.client.getGame(id)).mode).toBe('game_over');
  });
});
