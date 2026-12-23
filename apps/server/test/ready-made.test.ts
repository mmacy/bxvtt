import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BxvttProblemError } from '@bxvtt/shared/client';
import type { CharacterPreview, Problem, StoredCharacter, TableDetail } from '@bxvtt/shared/protocol';
import { BxapiProblem, BxapiUnreachable } from '../src/bxapi';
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

/**
 * Records what bxapi answers the server from now on: its refusals, without the one that states the size of a spell book,
 * and the starting gold in each preview.
 */
const listen = (): { refusals: string[]; gold: number[] } => {
  const { bxapi } = server.server.ctx;
  const request = bxapi.request.bind(bxapi);
  const heard = { refusals: [] as string[], gold: [] as number[] };
  vi.spyOn(bxapi, 'request').mockImplementation(async (method, path, options) => {
    try {
      const answer = await request(method, path, options);
      if (path.endsWith('/preview')) heard.gold.push((answer as CharacterPreview).rolls.gold_roll.total);
      return answer as never;
    } catch (error) {
      if (!(error instanceof BxapiProblem)) throw error;
      const text = JSON.stringify(error.body);
      if (!text.includes('magic.book.capacity_mismatch')) heard.refusals.push(text);
      throw error;
    }
  });
  return heard;
};

/** Makes the server's nth request from now on to store a character fail, as if bxapi didn't answer. */
const failCreation = (nth: number): void => {
  const { bxapi } = server.server.ctx;
  const request = bxapi.request.bind(bxapi);
  let creations = 0;
  vi.spyOn(bxapi, 'request').mockImplementation(async (method, path, options) => {
    if (method === 'POST' && path === '/v1/characters') {
      creations += 1;
      if (creations === nth) throw new BxapiUnreachable('No answer.', false);
    }
    return (await request(method, path, options)) as never;
  });
};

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
    expect(table.ready_made_party).toEqual({ size: readyMadeSize(party), level: 1 });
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
    expect(new Set(filled.roster.map((entry) => entry.class_id)).size).toBe(size);
    for (const { character } of await sheets(filled)) {
      expect(belongings(character), character.name).toBeGreaterThan(0);
    }

    // The members receive the table after each character.
    await waitFor(() =>
      bobs.messages.some((each) => each.type === 'table' && each.table.roster.length === size),
    );
    const sizes = bobs.messages.flatMap((each) => (each.type === 'table' ? [each.table.roster.length] : []));
    expect(sizes).toEqual(Array.from({ length: size }, (_, index) => index + 1));
    bobs.close();

    // The same request again, as a double click sends it, makes no second party.
    expect((await alice.client.rollParty(table.id, { seed: SEED })).roster).toEqual(filled.roster);

    const game = await alice.client.startGame(table.id, { adventure_id: BARROW, seed: 1 });
    expect(game.mode).toBe('town');
    expect(game.seats.map((seat) => [seat.name, seat.user_id])).toEqual(
      filled.roster.map((entry) => [entry.name, alice.id]),
    );
    expect(await outcome(alice.client.rollParty(table.id))).toBe(
      'game_active: The adventure has already begun.',
    );
    expect(await outcome(alice.client.rollPartyAgain(table.id))).toBe(
      'game_active: The adventure has already begun.',
    );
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
    for (let size = 1; size <= 20; size += 1) {
      expect((await alice.client.rollParty(id, { size, seed: SEED + size * 50 })).roster).toHaveLength(size);
    }
    const { roster } = await alice.client.getTable(id);
    expect(new Set(roster.map((entry) => entry.name)).size).toBe(20);
    expect(await outcome(alice.client.rollParty(id, { count: 1 }))).toBe('forbidden: The party is full.');
  }, 60_000);

  it('fills the places beside the characters that people made', async () => {
    const { id } = await gather();
    const wren = await createCharacter(bob, 'Wren', 'fighter', 21, id);
    await bob.client.addToRoster(id, wren.id);
    const { roster } = await alice.client.rollParty(id, { size: 4, seed: SEED });
    expect(roster.map((entry) => entry.owner_user_id)).toEqual([bob.id, alice.id, alice.id, alice.id]);
    // Bob's fighter leaves three of the four classes that every score may take.
    expect(roster.filter((entry) => entry.class_id === 'fighter')).toHaveLength(1);
    // One more, whatever the size.
    const more = await bob.client.rollParty(id, { count: 1, seed: SEED + 10 });
    expect(more.roster.map((entry) => entry.owner_user_id).at(-1)).toBe(bob.id);
    expect(more.roster).toHaveLength(5);
  });

  it('keeps the characters already made when one fails, and a repeat makes the rest', async () => {
    const { id } = await gather();
    failCreation(3);
    expect(await outcome(alice.client.rollParty(id, { size: 4, seed: SEED }))).toMatch(/^bxapi_unavailable:/);
    vi.restoreAllMocks();
    const { roster } = await alice.client.getTable(id);
    expect(roster).toHaveLength(2);
    const filled = await alice.client.rollParty(id, { size: 4, seed: SEED + 10 });
    expect(filled.roster.slice(0, 2)).toEqual(roster);
    expect(filled.roster).toHaveLength(4);
  });

  it('gives an arcane caster a first spell from its list', async () => {
    const { id } = await gather();
    const filled = await alice.client.rollParty(id, { size: 7, seed: SEED });
    const casters = (await sheets(filled)).filter((each) => ['magic_user', 'elf'].includes(each.class_id));
    expect(casters.length).toBeGreaterThan(0);
    const { items: spells } = await alice.client.fullCatalog('spells');
    for (const { character } of casters) {
      expect(character.spell_book).toHaveLength(1);
      const known = spells.find((spell) => JSON.stringify(character.spell_book).includes(`"${spell.id}"`));
      expect(known).toMatchObject({ spell_list: 'magic_user', level: 1 });
      expect(character.memorized_spells).toEqual([]);
    }
  });

  it('makes 200 characters that bxapi never refuses, down to the poorest', async () => {
    const heard = listen();
    for (let party = 0; party < 10; party += 1) {
      const { id } = await gather();
      const filled = await alice.client.rollParty(id, { size: 20, seed: party * 20 + 1 });
      expect(heard.refusals).toEqual([]);
      expect(filled.roster).toHaveLength(20);
      expect(new Set(filled.roster.map((entry) => entry.name)).size).toBe(20);
      for (const { character } of await sheets(filled)) {
        expect(belongings(character), character.name).toBeGreaterThan(0);
      }
      await alice.client.deleteTable(id);
    }
    expect(heard.refusals).toEqual([]);
    // 3d6 times 10 is 30 at worst.
    expect(Math.min(...heard.gold)).toBeLessThanOrEqual(40);
  }, 180_000);

  it('goes without its kit when bxapi refuses the kit', async () => {
    const { id } = await gather();
    const { bxapi } = server.server.ctx;
    const request = bxapi.request.bind(bxapi);
    vi.spyOn(bxapi, 'request').mockImplementation((method, path, options) => {
      const body = options?.body as { purchases?: { item_id: string }[] } | undefined;
      if (path === '/v1/characters' && body?.purchases?.[0] !== undefined)
        body.purchases[0].item_id = 'no_such';
      return request(method, path, options) as never;
    });
    const filled = await alice.client.rollParty(id, { size: 1, seed: SEED });
    expect((await sheets(filled)).map(({ character }) => belongings(character))).toEqual([0]);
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
    const problem = await problemFrom(eve.client.rollParty(id, { size: 3 }));
    expect(problem).toMatchObject({ code: 'rate_limited', reason: 'rolling_fast', retry_after: 30 });
    expect(problem.detail).toBe("You're rolling too quickly. Wait 30 seconds, then roll again.");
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
    const { bxapi } = server.server.ctx;
    const request = bxapi.request.bind(bxapi);
    let made = '';
    vi.spyOn(bxapi, 'request').mockImplementation(async (method, path, options) => {
      const answer = await request(method, path, options);
      if (method === 'POST' && path === '/v1/characters') {
        made = (answer as StoredCharacter).id;
        await bob.client.joinTable(table.invite_code);
      }
      return answer as never;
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

  it('never makes the party smaller when it fails halfway', async () => {
    const { id } = await gather();
    const { roster } = await alice.client.rollParty(id, { size: 3, seed: SEED });
    failCreation(2);
    expect(await outcome(alice.client.rollPartyAgain(id, { seed: SEED + 100 }))).toMatch(
      /^bxapi_unavailable:/,
    );
    vi.restoreAllMocks();
    const after = (await alice.client.getTable(id)).roster;
    expect(after.slice(1)).toEqual(roster.slice(1));
    expect(after[0]?.character_id).not.toBe(roster[0]?.character_id);
    expect(await Promise.all(after.map((entry) => stored(entry.character_id)))).toEqual([true, true, true]);
  });
});

describe('a ready-made character during a game', () => {
  const begin = async (): Promise<string> => {
    const { id } = await gather();
    await alice.client.rollParty(id, { size: 2, seed: SEED });
    await alice.client.startGame(id, { adventure_id: BARROW, seed: 1 });
    return id;
  };

  it('joins the party in town for the person who asks, once for a double click', async () => {
    const id = await begin();
    const { revision } = await bob.client.getGame(id);
    const [first, second] = await Promise.all([
      outcome(bob.client.rollGameMember(id, { expected_revision: revision, seed: SEED + 50 })),
      outcome(bob.client.rollGameMember(id, { expected_revision: revision, seed: SEED + 60 })),
    ]);
    expect([first, second].filter((each) => each === 'ok')).toHaveLength(1);
    expect(`${first} ${second}`).toContain('revision_conflict');
    const { seats, view } = await bob.client.getGame(id);
    expect(seats.map((seat) => seat.user_id)).toEqual([alice.id, alice.id, bob.id]);
    expect(new Set(view.party.map((member) => member.name)).size).toBe(3);
    expect(new Set(view.party.map((member) => member.class_id)).size).toBe(3);
    const { roster } = await bob.client.getTable(id);
    expect(roster).toHaveLength(3);
    expect(roster[2]).toMatchObject({ owner_user_id: bob.id, ready_made: true, member_id: 'character-0003' });
    // The character that didn't join is gone.
    expect(server.server.ctx.db.all('SELECT id FROM characters WHERE table_id = ?', id)).toHaveLength(3);
  });

  it('comes back to its game, and goes when it leaves the roster', async () => {
    const id = await begin();
    await bob.client.rollGameMember(id, { seed: SEED + 50 });
    const entry = (await bob.client.getTable(id)).roster[2];
    const characterId = entry?.character_id ?? '';
    await bob.client.removeGameMember(id, 'character-0003', null);
    expect((await bob.client.addGameMember(id, characterId)).accepted).toBe(true);
    await bob.client.removeGameMember(id, 'character-0004', null);
    await bob.client.removeFromRoster(id, entry?.id ?? '');
    expect(await stored(characterId)).toBe(false);
  });

  it('waits for the start, and for town', async () => {
    const { id } = await gather();
    expect(await outcome(bob.client.rollGameMember(id))).toBe("no_game: The adventure hasn't begun yet.");
    const game = await begin();
    const entered = await alice.client.sendCommand(game, {
      command_type: 'enter_dungeon',
      dungeon_id: 'barrow',
    });
    expect(entered.accepted).toBe(true);
    expect(await outcome(bob.client.rollGameMember(game))).toMatch(
      /^forbidden: You can't add a party member /,
    );
    expect(server.server.ctx.db.all('SELECT id FROM characters WHERE table_id = ?', game)).toHaveLength(2);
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
    expect(await outcome(alice.client.rollGameMember(id))).toMatch(/^not_found:/);
  });

  it('is nobody outside the game', async () => {
    const { id } = await alice.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
    expect(await outcome(bob.client.rollParty(id))).toMatch(/^not_found:/);
    expect(await outcome(bob.client.rollPartyAgain(id))).toMatch(/^not_found:/);
    expect(await outcome(bob.client.rollGameMember(id))).toMatch(/^not_found:/);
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
    await eve.client.startGame(id, { adventure_id: BARROW });
    expect(await outcome(eve.client.rollGameMember(id, { seed: 1 }))).toMatch(/^forbidden:/);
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
