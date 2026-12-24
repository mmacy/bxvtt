import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BxvttProblemError } from '@bxvtt/shared/client';
import type { GeneratePartyRequest, GeneratedPartyResponse } from '@bxvtt/shared/bxapi';
import type { Problem, StoredCharacter, TableDetail } from '@bxvtt/shared/protocol';
import { BxapiUnreachable } from '../src/bxapi';
import { readyMadeSize } from '../src/ready-made';
import type { TestServer, TestUser } from './helpers';
import { connect, createCharacter, createTable, createUser, startServer, waitFor } from './helpers';

const BARROW = 'builtin-barrow';
const SEED = 9_000;

/** What a person is told: `ok`, or the refusal's sentence and code. */
async function outcome(request: Promise<unknown>): Promise<string> {
  try {
    await request;
    return 'ok';
  } catch (error) {
    if (error instanceof BxvttProblemError) return `${error.problem.code}: ${error.problem.detail ?? ''}`;
    throw error;
  }
}

/** The problem of a request that the server refuses. */
async function problemFrom(request: Promise<unknown>): Promise<Problem> {
  const error = await request.then(
    () => null,
    (thrown: unknown) => thrown,
  );
  if (error instanceof BxvttProblemError) return error.problem;
  throw new Error('The server refused nothing.');
}

let server: TestServer;
/** Starts each game. */
let alice: TestUser;
let bob: TestUser;

/** A new game that Bob is in too. */
const gather = async (adventure_id = BARROW): Promise<TableDetail & { invite_code: string }> => {
  const table = await alice.client.createTable({ kind: 'no_referee', adventure_id });
  await bob.client.joinTable(table.invite_code);
  return table;
};

/** The characters that bxapi has for a roster. */
const sheets = ({ roster }: TableDetail): Promise<StoredCharacter[]> =>
  Promise.all(
    roster.map((entry) =>
      server.server.ctx.bxapi.get<StoredCharacter>(`/v1/characters/${entry.character_id}`),
    ),
  );

/** How many things a character has, worn and wielded ones included. */
const belongings = ({ inventory }: StoredCharacter['character']): number =>
  inventory === undefined
    ? 0
    : inventory.items.length +
      (inventory.wielded?.length ?? 0) +
      [inventory.worn_armour, inventory.shield].filter((each) => each != null).length;

/** Whether bxapi still has a character. */
const stored = async (characterId: string): Promise<boolean> =>
  (await server.server.ctx.bxapi.raw('GET', `/v1/characters/${characterId}`)).status === 200;

const GENERATE = '/v1/characters/generate-party';

/** Records the parties that the server asks bxapi for from now on, and what `then` does with each answer. */
const listen = (
  then: (answer: GeneratedPartyResponse) => unknown = () => undefined,
): GeneratePartyRequest[] => {
  const { bxapi } = server.server.ctx;
  const request = bxapi.request.bind(bxapi);
  const asked: GeneratePartyRequest[] = [];
  vi.spyOn(bxapi, 'request').mockImplementation(async (method, path, options) => {
    const answer = await request(method, path, options);
    if (path === GENERATE) {
      asked.push(options?.body as GeneratePartyRequest);
      await then(answer as GeneratedPartyResponse);
    }
    return answer as never;
  });
  return asked;
};

/** Makes the server's requests for a party fail from now on, as if bxapi didn't answer. */
const failParties = (): void => {
  const { bxapi } = server.server.ctx;
  const request = bxapi.request.bind(bxapi);
  vi.spyOn(bxapi, 'request').mockImplementation(async (method, path, options) => {
    if (path === GENERATE) throw new BxapiUnreachable('No answer.', false);
    return (await request(method, path, options)) as never;
  });
};

/** A small adventure of the tests' own, for characters of a level. */
const adventureFor = (min_level: number) => ({
  kind: 'adventure',
  schema_version: 5,
  engine_version: '2.36.0',
  payload: {
    name: 'The Hollow Kiln',
    party: { min_level, max_level: min_level + 2, min_size: 3, max_size: 6 },
    town: { name: 'Ashby' },
    dungeons: [{ id: 'kiln', name: 'Kiln', levels: [{ number: 1, width: 2, height: 1, entrance: [0, 0] }] }],
  },
});

beforeAll(async () => {
  server = await startServer({ quotas: { tablesPerUser: 1000 } });
  alice = await createUser(server, 'Alice');
  bob = await createUser(server, 'Bob');
}, 60_000);

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await server.close();
}, 60_000);

describe('the size of a ready-made party', () => {
  it.each([
    [null, 6],
    [{}, 6],
    [{ min_size: 3, max_size: 6 }, 3],
    [{ min_size: 8, max_size: 10 }, 8],
    [{ min_size: null, max_size: 4 }, 4],
    [{ min_size: null, max_size: 9 }, 6],
    // The roster has no more places.
    [{ min_size: 30, max_size: null }, 20],
  ])('for an adventure that states %j is %i', (party, size) => {
    expect(readyMadeSize(party)).toBe(size);
  });

  it('comes with the game, and with no refereed table', async () => {
    const { party } = await alice.client.getPlayableAdventure(BARROW);
    const table = await gather();
    expect(table.ready_made_party).toEqual({ size: readyMadeSize(party) });
    expect((await createTable(alice, [])).ready_made_party).toBeNull();
  });
});

describe('a ready-made party', () => {
  it('fills the game with outfitted characters that the caller plays, and starts', async () => {
    const table = await gather();
    const bobs = await connect(server, bob, table.id);
    const size = table.ready_made_party?.size ?? 0;
    const filled = await alice.client.rollParty(table.id, { seed: SEED });
    expect(filled.roster).toHaveLength(size);
    for (const entry of filled.roster) {
      expect(entry).toMatchObject({
        owner_user_id: alice.id,
        level: 1,
        ready_made: true,
        rolled_at_other_table: false,
      });
    }
    expect(new Set(filled.roster.map((entry) => entry.name)).size).toBe(size);
    for (const { character } of await sheets(filled)) {
      expect(belongings(character), character.name).toBeGreaterThan(0);
    }

    // The members receive the table once, with the whole party in it.
    await waitFor(() =>
      bobs.messages.some((each) => each.type === 'table' && each.table.roster.length === size),
    );
    const sizes = bobs.messages.flatMap((each) => (each.type === 'table' ? [each.table.roster.length] : []));
    expect(sizes).toEqual([size]);
    bobs.close();

    // The same request again, as a double click sends it, makes no second party.
    expect((await alice.client.rollParty(table.id, { seed: SEED })).roster).toEqual(filled.roster);

    const game = await alice.client.startGame(table.id, { adventure_id: BARROW, seed: 1 });
    expect(game.mode).toBe('town');
    expect(game.seats.map((seat) => [seat.name, seat.user_id])).toEqual(
      filled.roster.map((entry) => [entry.name, alice.id]),
    );
    expect(await outcome(alice.client.rollParty(table.id))).toBe('game_active: The adventure has begun.');
    expect(await outcome(alice.client.rollPartyAgain(table.id))).toBe(
      'game_active: The adventure has begun.',
    );
  });

  it("is in bxapi's marching order, by the game's rules, at the level that the adventure asks for", async () => {
    const { adventure } = await alice.client.addPlayableAdventure(adventureFor(3));
    const { id, settings } = await alice.client.createTable({
      kind: 'no_referee',
      adventure_id: adventure.id,
    });
    const answers: string[][] = [];
    const asked = listen(({ characters }) => answers.push(characters.map((each) => each.id)));
    const { roster } = await alice.client.rollParty(id, { seed: SEED });
    expect(asked).toEqual([
      { adventure_id: adventure.id, count: 3, character_ids: [], ruleset: settings.ruleset, seed: SEED },
    ]);
    expect(roster.map((entry) => entry.character_id)).toEqual(answers[0]);
    expect(roster.map((entry) => entry.level)).toEqual([3, 3, 3]);
  });

  it('is rolled for a dungeon from the dice', async () => {
    const adventure = await alice.client.rollPlayableAdventure({ town: 'Sallow End' });
    const { id, ready_made_party } = await alice.client.createTable({
      kind: 'no_referee',
      adventure_id: adventure.id,
    });
    expect((await alice.client.rollParty(id)).roster).toHaveLength(ready_made_party?.size ?? 0);
  });

  it('is rolled after bxapi lost the sample that the game plays', async () => {
    const sample = (await alice.client.listPlayableAdventures()).items.find((each) =>
      each.id.startsWith('sample:'),
    );
    const { id } = await gather(sample?.id);
    server.server.ctx.db.run("UPDATE samples SET adventure_id = 'adv_AAAAAAAAAAAAAAAAAAAAAA'");
    expect((await alice.client.rollParty(id, { size: 1 })).roster).toHaveLength(1);
  });

  it('makes one party of two requests at once', async () => {
    const { id } = await gather();
    await Promise.all([alice.client.rollParty(id, { size: 3 }), alice.client.rollParty(id, { size: 3 })]);
    expect((await alice.client.getTable(id)).roster).toHaveLength(3);
  });

  it('has one size when two people fill it at once, and when it starts meanwhile', async () => {
    const { id } = await gather();
    await alice.client.rollParty(id, { size: 1, seed: SEED });
    const [first, second, start] = await Promise.all([
      outcome(alice.client.rollParty(id, { size: 3 })),
      outcome(bob.client.rollParty(id, { size: 4 })),
      outcome(alice.client.startGame(id, { adventure_id: BARROW, seed: 1 })),
    ]);
    expect(start).toBe('ok');
    const { roster } = await alice.client.getTable(id);
    // Each fill came before the start and counted, or came after it and changed nothing.
    const size = second === 'ok' ? 4 : first === 'ok' ? 3 : 1;
    expect(roster).toHaveLength(size);
    expect((await alice.client.getGame(id)).view.party).toHaveLength(size);
    for (const each of [first, second]) expect(each).toMatch(/^(ok$|game_active:)/);
  });

  it('can have every size, and stops at the last place on the roster', async () => {
    const { id } = await gather();
    for (const size of [1, 2, 19, 20]) {
      expect((await alice.client.rollParty(id, { size, seed: SEED + size * 50 })).roster).toHaveLength(size);
    }
    const { roster } = await alice.client.getTable(id);
    expect(new Set(roster.map((entry) => entry.name)).size).toBe(20);
    expect(await outcome(alice.client.rollParty(id, { count: 1 }))).toBe('forbidden: The party is full.');
  });

  it('fills the places beside the characters that people made', async () => {
    const { id } = await gather();
    const wren = await createCharacter(bob, 'Wren', 'fighter', 21, id);
    await bob.client.addToRoster(id, wren.id);
    const { roster } = await alice.client.rollParty(id, { size: 4, seed: SEED });
    expect(roster.map((entry) => entry.owner_user_id)).toEqual([bob.id, alice.id, alice.id, alice.id]);
    // bxapi knows that Bob brought a fighter.
    expect(roster.filter((entry) => entry.class_id === 'fighter')).toHaveLength(1);
    // One more, whatever the size.
    const more = await bob.client.rollParty(id, { count: 1, seed: SEED + 10 });
    expect(more.roster.map((entry) => entry.owner_user_id).at(-1)).toBe(bob.id);
    expect(more.roster).toHaveLength(5);
  });

  it('stays as it was when bxapi fails, and a repeat makes it', async () => {
    const { id } = await gather();
    const { roster } = await alice.client.rollParty(id, { size: 1, seed: SEED });
    failParties();
    expect(await outcome(alice.client.rollParty(id, { size: 4, seed: SEED }))).toMatch(/^bxapi_unavailable:/);
    vi.restoreAllMocks();
    expect((await alice.client.getTable(id)).roster).toEqual(roster);
    const filled = await alice.client.rollParty(id, { size: 4, seed: SEED });
    expect(filled.roster[0]).toEqual(roster[0]);
    expect(filled.roster).toHaveLength(4);
  });

  it('leaves no character behind when the answer of bxapi is lost', async () => {
    const { id } = await gather();
    const { bxapi } = server.server.ctx;
    const request = bxapi.request.bind(bxapi);
    const made: string[][] = [];
    vi.spyOn(bxapi, 'request').mockImplementation(async (method, path, options) => {
      const answer = await request(method, path, options);
      if (path === GENERATE) {
        made.push((answer as GeneratedPartyResponse).characters.map((each) => each.id));
        if (made.length === 1) throw new BxapiUnreachable('The answer was lost.', true);
      }
      return answer as never;
    });
    const { roster } = await alice.client.rollParty(id, { size: 3 });
    // bxapi made one party, and the game has it.
    expect(made).toHaveLength(2);
    expect(made[1]).toEqual(made[0]);
    expect(roster.map((entry) => entry.character_id)).toEqual(made[0]);
  });

  it('goes, all of it, when the person who asked has left meanwhile', async () => {
    const { id } = await gather();
    let made: string[] = [];
    listen(({ characters }) => {
      made = characters.map((each) => each.id);
      server.server.ctx.db.run('DELETE FROM members WHERE table_id = ? AND user_id = ?', id, bob.id);
    });
    expect(await outcome(bob.client.rollParty(id, { size: 2 }))).toMatch(/^not_found:/);
    expect(await Promise.all(made.map(stored))).toEqual([false, false]);
    expect((await alice.client.getTable(id)).roster).toEqual([]);
  });

  it('has casters with their spells memorized', async () => {
    const { id } = await gather();
    const filled = await alice.client.rollParty(id, { size: 8, seed: SEED });
    const casters = (await sheets(filled)).filter((each) => ['magic_user', 'elf'].includes(each.class_id));
    expect(casters.length).toBeGreaterThan(0);
    for (const { character } of casters) expect(character.memorized_spells).toHaveLength(1);
  });

  it("leaves alone the ability scores that a person has open in the wizard, and the table's rerolls", async () => {
    const { id } = await gather();
    const open = await alice.client.rollAbilities(id, { seed: 5 });
    await alice.client.rollParty(id, { size: 2, seed: SEED });
    expect(await server.server.ctx.db.all('SELECT id FROM ability_rolls WHERE table_id = ?', id)).toEqual([
      { id: open.id },
    ]);
    expect((await alice.client.rollHitPoints(open.id, { class_id: 'fighter' })).class_id).toBe('fighter');
  });

  it('slows down a person who asks for too many', async () => {
    const slow = await startServer({ rateLimits: { characterChecks: { capacity: 2, windowMs: 60_000 } } });
    const eve = await createUser(slow, 'Eve');
    const { id } = await eve.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
    for (const size of [1, 2]) await eve.client.rollParty(id, { size });
    const problem = await problemFrom(eve.client.rollParty(id, { size: 3 }));
    expect(problem).toMatchObject({ code: 'rate_limited', reason: 'rolling_fast', retry_after: 30 });
    expect(problem.detail).toBe("You're rolling too quickly. Wait 30 seconds.");
    expect((await eve.client.getTable(id)).roster).toHaveLength(2);
    // The rolls for a character that she makes herself have the same limit, and the same words.
    const roll = await eve.client.rollAbilities(id);
    expect(await problemFrom(eve.client.rollHitPoints(roll.id, { class_id: 'fighter' }))).toMatchObject({
      reason: 'rolling_fast',
      no_referee: true,
    });
    await slow.close();
  });
});

describe('rolling again', () => {
  it('replaces one character in its place, and deletes the old one', async () => {
    const { id } = await gather();
    const { roster } = await alice.client.rollParty(id, { size: 3, seed: SEED });
    const middle = roster[1];
    if (middle === undefined) throw new Error('The party is too small.');
    const after = await alice.client.rollPartyAgain(id, { entry_id: middle.id, seed: SEED + 100 });
    expect(after.roster.map((entry) => entry.id)).toEqual(roster.map((entry) => entry.id));
    expect([after.roster[0], after.roster[2]]).toEqual([roster[0], roster[2]]);
    expect(after.roster[1]).toMatchObject({ owner_user_id: alice.id, ready_made: true });
    expect(after.roster[1]?.character_id).not.toBe(middle.character_id);
    expect(roster.map((entry) => entry.name)).not.toContain(after.roster[1]?.name);
    expect(await stored(middle.character_id)).toBe(false);
    expect(await stored(after.roster[1]?.character_id ?? '')).toBe(true);
  });

  it('replaces every ready-made character except the ones that someone else plays', async () => {
    const { id } = await gather();
    const wren = await createCharacter(alice, 'Wren', 'fighter', 21, id);
    await alice.client.addToRoster(id, wren.id);
    const { roster } = await alice.client.rollParty(id, { size: 4, seed: SEED });
    const [, given, ...mine] = roster;
    if (given === undefined) throw new Error('The party is too small.');
    await alice.client.setRosterPlayer(id, given.id, bob.id);
    const after = await alice.client.rollPartyAgain(id, { seed: SEED + 100 });
    expect(after.roster.map((entry) => entry.id)).toEqual(roster.map((entry) => entry.id));
    expect(
      after.roster.map((entry) => roster.some((old) => old.character_id === entry.character_id)),
    ).toEqual([true, true, false, false]);
    for (const old of mine) expect(await stored(old.character_id)).toBe(false);
    const refusal = `forbidden: Bob plays ${given.name}.`;
    expect(await outcome(alice.client.rollPartyAgain(id, { entry_id: given.id }))).toBe(refusal);
    // Wren isn't a ready-made character.
    expect(await outcome(alice.client.rollPartyAgain(id, { entry_id: roster[0]?.id }))).toMatch(
      /^not_found:/,
    );
  });

  it('keeps a character whose player comes back to the game meanwhile', async () => {
    const table = await gather();
    const { id } = table;
    const given = (await bob.client.rollParty(id, { size: 1, seed: SEED })).roster[0];
    if (given === undefined) throw new Error('The party is empty.');
    await bob.client.leaveTable(id);
    let made = '';
    listen(async ({ characters }) => {
      made = characters[0]?.id ?? '';
      await bob.client.joinTable(table.invite_code);
    });
    expect(await outcome(alice.client.rollPartyAgain(id, { seed: SEED + 100 }))).toBe(
      `forbidden: Bob plays ${given.name}.`,
    );
    vi.restoreAllMocks();
    expect((await alice.client.getTable(id)).roster).toEqual([given]);
    expect([await stored(given.character_id), await stored(made)]).toEqual([true, false]);
    expect(server.server.ctx.db.all('SELECT id FROM characters WHERE table_id = ?', id)).toHaveLength(1);

    // Once the starter has taken Bob out of the game, nobody plays that character, and anyone may roll it again.
    await alice.client.removeMember(id, bob.id);
    const after = (await alice.client.rollPartyAgain(id, { seed: SEED + 200 })).roster;
    expect(after).toMatchObject([{ id: given.id, owner_user_id: alice.id }]);
    expect(await stored(given.character_id)).toBe(false);
  });

  it('changes nothing when it fails', async () => {
    const { id } = await gather();
    const { roster } = await alice.client.rollParty(id, { size: 3, seed: SEED });
    failParties();
    expect(await outcome(alice.client.rollPartyAgain(id, { seed: SEED + 100 }))).toMatch(
      /^bxapi_unavailable:/,
    );
    vi.restoreAllMocks();
    expect((await alice.client.getTable(id)).roster).toEqual(roster);
    expect(await Promise.all(roster.map((entry) => stored(entry.character_id)))).toEqual([true, true, true]);
  });
});

describe('a new name', () => {
  it('is on the roster, on the sheet, and in the game', async () => {
    const { id } = await gather();
    const { roster } = await alice.client.rollParty(id, { size: 2, seed: SEED });
    const [first, second] = roster;
    const after = await alice.client.renameRosterEntry(id, first?.id ?? '', ' Maud Fenwick ');
    expect(after.roster).toEqual([{ ...first, name: 'Maud Fenwick' }, second]);
    expect((await bob.client.getCharacter(first?.character_id ?? '')).character.name).toBe('Maud Fenwick');
    const game = await alice.client.startGame(id, { adventure_id: BARROW, seed: 1 });
    expect(game.view.party.map((member) => member.name)).toEqual(['Maud Fenwick', second?.name]);
    expect(await outcome(alice.client.renameRosterEntry(id, first?.id ?? '', 'Wren'))).toBe(
      'game_active: The adventure has begun.',
    );
  });

  it('has to be a name, and is kept as it was typed', async () => {
    const { id } = await gather();
    const [entry] = (await alice.client.rollParty(id, { size: 1, seed: SEED })).roster;
    const rename = (name: string) => alice.client.renameRosterEntry(id, entry?.id ?? '', name);
    for (const name of ['', '   ', 'Wren\tVale', 'Wren\u202eVale', 'a'.repeat(101)])
      expect(await outcome(rename(name)), JSON.stringify(name)).toMatch(/^validation_error:/);
    expect((await alice.client.getTable(id)).roster).toEqual([entry]);
    expect((await rename('<b>Wren</b>')).roster[0]?.name).toBe('<b>Wren</b>');
    expect((await rename('a'.repeat(100))).roster[0]?.name).toHaveLength(100);
  });

  it('stays as it was when bxapi fails', async () => {
    const { id } = await gather();
    const { roster } = await alice.client.rollParty(id, { size: 1, seed: SEED });
    const { bxapi } = server.server.ctx;
    vi.spyOn(bxapi, 'request').mockRejectedValue(new BxapiUnreachable('No answer.', false));
    expect(await outcome(alice.client.renameRosterEntry(id, roster[0]?.id ?? '', 'Maud'))).toMatch(
      /^bxapi_unavailable:/,
    );
    vi.restoreAllMocks();
    expect((await alice.client.getTable(id)).roster).toEqual(roster);
  });

  it('reaches every game whose party the character is in', async () => {
    const [here, there] = [await gather(), await gather()];
    const wren = await createCharacter(alice, 'Wren', 'fighter', 21, here.id);
    const mine = (await alice.client.addToRoster(here.id, wren.id)).roster[0]?.id ?? '';
    const other = (await alice.client.addToRoster(there.id, wren.id)).roster[0]?.id ?? '';
    const bobs = await connect(server, bob, there.id);
    // An entry of another game isn't in this one.
    expect(await outcome(alice.client.renameRosterEntry(here.id, other, 'Maud'))).toMatch(/^not_found:/);
    await alice.client.renameRosterEntry(here.id, mine, 'Maud');
    await waitFor(() =>
      bobs.messages.some((each) => each.type === 'table' && each.table.roster[0]?.name === 'Maud'),
    );
    bobs.close();
  });

  it('comes from the owner of a stored character alone, whoever plays it', async () => {
    const { id } = await gather();
    const wren = await createCharacter(alice, 'Wren', 'fighter', 21, id);
    const entry = (await alice.client.addToRoster(id, wren.id)).roster[0]?.id ?? '';
    const rename = (user: TestUser, name: string) => outcome(user.client.renameRosterEntry(id, entry, name));
    expect(await rename(bob, 'Maud')).toBe('forbidden: Alice plays Wren.');
    await alice.client.setRosterPlayer(id, entry, bob.id);
    // Bob plays her, so "Bob plays Wren." would give him no reason.
    expect(await rename(bob, 'Maud')).toBe("forbidden: That didn't work.");
    const cara = await createUser(server, 'Cara');
    const { invite_code } = await alice.client.getTable(id);
    await cara.client.joinTable(invite_code ?? '');
    expect(await rename(cara, 'Maud')).toBe('forbidden: Bob plays Wren.');
    expect((await alice.client.getCharacter(wren.id)).name).toBe('Wren');
    expect((await alice.client.renameRosterEntry(id, entry, 'Edda')).roster[0]?.name).toBe('Edda');
    await bob.client.leaveTable(id);
    expect((await alice.client.renameRosterEntry(id, entry, 'Maud')).roster[0]?.name).toBe('Maud');
    expect(await rename(cara, 'Wren')).toBe('forbidden: Maud has no player.');
    expect(await rename(bob, 'Wren')).toMatch(/^not_found:/);
    // Whoever leaves the game no longer reaches the character through it, also the owner.
    await alice.client.setRosterPlayer(id, entry, alice.id);
    await alice.client.leaveTable(id);
    expect(await rename(alice, 'Wren')).toMatch(/^not_found:/);
    expect(await rename(cara, 'Wren')).toBe('forbidden: Maud has no player.');
  });

  it('comes before the adventure begins, and later from another game that has not begun', async () => {
    const [here, there] = [await gather(), await gather()];
    const wren = await createCharacter(alice, 'Wren', 'fighter', 21, here.id);
    const begun = (await alice.client.addToRoster(here.id, wren.id)).roster[0]?.id ?? '';
    const waiting = (await alice.client.addToRoster(there.id, wren.id)).roster[0]?.id ?? '';
    await alice.client.startGame(here.id, { adventure_id: BARROW, seed: 1 });
    expect(await outcome(alice.client.renameRosterEntry(here.id, begun, 'Maud'))).toMatch(/^game_active:/);
    expect((await alice.client.renameRosterEntry(there.id, waiting, 'Maud')).roster[0]?.name).toBe('Maud');
    // The game that has begun plays its own copy.
    expect((await alice.client.getGame(here.id)).view.party[0]?.name).toBe('Wren');
  });

  it("comes from a ready-made character's player alone", async () => {
    const { id } = await gather();
    const [entry] = (await alice.client.rollParty(id, { size: 1, seed: SEED })).roster;
    const rename = (user: TestUser) => outcome(user.client.renameRosterEntry(id, entry?.id ?? '', 'Maud'));
    expect(await rename(bob)).toBe(`forbidden: Alice plays ${entry?.name}.`);
    await alice.client.setRosterPlayer(id, entry?.id ?? '', bob.id);
    expect(await rename(alice)).toBe(`forbidden: Bob plays ${entry?.name}.`);
    await bob.client.leaveTable(id);
    expect(await rename(alice)).toBe(`forbidden: ${entry?.name} has no player.`);
    expect(await rename(bob)).toMatch(/^not_found:/);
    const refereed = await createTable(alice, [bob]);
    const wren = await createCharacter(alice, 'Wren', 'fighter', 21, refereed.id);
    const { roster } = await alice.client.addToRoster(refereed.id, wren.id);
    const request = alice.client.renameRosterEntry(refereed.id, roster[0]?.id ?? '', 'Maud');
    expect(await outcome(request)).toMatch(/^not_found:/);
  });
});

describe('who a ready-made character belongs to', () => {
  it("is its game: it isn't in the person's list, their limit, or another game", async () => {
    const strict = await startServer({ quotas: { charactersPerUser: 1 } });
    const eve = await createUser(strict, 'Eve');
    const table = await eve.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
    const { roster } = await eve.client.rollParty(table.id, { size: 3, seed: SEED });
    const characterId = roster[0]?.character_id ?? '';
    expect((await eve.client.listCharacters()).items).toEqual([]);
    expect((await createCharacter(eve, 'Wren', 'fighter', 21, table.id)).name).toBe('Wren');
    const other = await eve.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
    expect(await outcome(eve.client.addToRoster(other.id, characterId))).toMatch(/^not_found:/);
    expect(await outcome(eve.client.deleteCharacter(characterId))).toMatch(/^not_found:/);
    expect((await eve.client.getCharacter(characterId)).id).toBe(characterId);
    await strict.close();
  });

  it('goes with its place on the roster, and with the game', async () => {
    const { id } = await gather();
    const { roster } = await alice.client.rollParty(id, { size: 2, seed: SEED });
    const [first, second] = roster;
    await alice.client.removeFromRoster(id, first?.id ?? '');
    expect(await stored(first?.character_id ?? '')).toBe(false);
    await alice.client.startGame(id, { adventure_id: BARROW, seed: 1 });
    await alice.client.deleteTable(id);
    expect(await stored(second?.character_id ?? '')).toBe(false);
    expect(server.server.ctx.db.all('SELECT id FROM characters WHERE table_id = ?', id)).toEqual([]);
  });

  it('stays in the game when the person who rolled it deletes their profile', async () => {
    const eve = await createUser(server, 'Eve');
    const table = await eve.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
    await bob.client.joinTable(table.invite_code);
    const { roster } = await eve.client.rollParty(table.id, { size: 2, seed: SEED });
    await eve.client.setRosterPlayer(table.id, roster[0]?.id ?? '', bob.id);
    await eve.client.deleteMe();
    const after = (await bob.client.getTable(table.id)).roster;
    expect(after.map((entry) => entry.character_id)).toEqual(roster.map((entry) => entry.character_id));
    expect(after.map((entry) => entry.owner_user_id)).toEqual([bob.id, bob.id]);
    const game = await bob.client.startGame(table.id, { adventure_id: BARROW, seed: 1 });
    expect(game.view.party).toHaveLength(2);
    await bob.client.deleteTable(table.id);
    expect(await stored(roster[1]?.character_id ?? '')).toBe(false);
  });

  it('is nobody at a refereed table, which has no ready-made characters', async () => {
    const { id } = await createTable(alice, [bob]);
    expect(await outcome(alice.client.rollParty(id))).toMatch(/^not_found:/);
    expect(await outcome(alice.client.rollPartyAgain(id))).toMatch(/^not_found:/);
  });

  it('is nobody outside the game', async () => {
    const { id } = await alice.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
    expect(await outcome(bob.client.rollParty(id))).toMatch(/^not_found:/);
    expect(await outcome(bob.client.rollPartyAgain(id))).toMatch(/^not_found:/);
  });
});

describe('a seed', () => {
  it('is refused where the server allows none in a game, even when it allows them in the wizard', async () => {
    const strict = await startServer({ allowCharacterSeeds: true, allowGameSeeds: false });
    const eve = await createUser(strict, 'Eve');
    const { id } = await eve.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
    expect(await outcome(eve.client.rollParty(id, { seed: 1 }))).toMatch(/^forbidden:/);
    expect((await eve.client.rollParty(id, { size: 1 })).roster).toHaveLength(1);
    expect(await outcome(eve.client.rollPartyAgain(id, { seed: 1 }))).toMatch(/^forbidden:/);
    await strict.close();
  });
});

describe('a character that someone made and another person plays', () => {
  it("can't be deleted by its maker, before the start or after", async () => {
    const { id } = await gather();
    const wren = await createCharacter(alice, 'Wren', 'fighter', 21, id);
    const { roster } = await alice.client.addToRoster(id, wren.id);
    await alice.client.setRosterPlayer(id, roster[0]?.id ?? '', bob.id);
    const game = (await alice.client.getTable(id)).name;
    const refusal = {
      code: 'forbidden',
      detail: `You can't delete Wren while Bob plays them in ${game}.`,
      reason: 'played_in_game',
      name: 'Bob',
      character: 'Wren',
      game,
    };
    expect(await problemFrom(alice.client.deleteCharacter(wren.id))).toMatchObject(refusal);
    await bob.client.startGame(id, { adventure_id: BARROW, seed: 1 });
    expect(await problemFrom(alice.client.deleteCharacter(wren.id))).toMatchObject(refusal);
    // Once Bob has left, nobody plays Wren, who is still in the party.
    await bob.client.leaveTable(id);
    expect(await outcome(alice.client.deleteCharacter(wren.id))).toBe(
      'game_active: Wren is in a party. Leave them behind in town first.',
    );
  });

  it('can be deleted once its player has left a game that has not begun', async () => {
    const { id } = await gather();
    const wren = await createCharacter(alice, 'Wren', 'fighter', 21, id);
    const { roster } = await alice.client.addToRoster(id, wren.id);
    await alice.client.setRosterPlayer(id, roster[0]?.id ?? '', bob.id);
    await bob.client.leaveTable(id);
    expect(await outcome(alice.client.deleteCharacter(wren.id))).toBe('ok');
    expect((await alice.client.getTable(id)).roster).toEqual([]);
  });
});
