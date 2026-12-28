import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CommandResult, GameState, StoredCharacter } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import {
  createCharacter,
  createTable,
  createUser,
  findRefereeData,
  startServer,
  ORDER_HEADERS,
} from './helpers';

/**
 * Who may retire, remove, and add a character during a game. A player's removal or add is a referee command that
 * the server sends for the player after it checks the seat, the mode, and the member's state. Each describe walks
 * one table from town into the dungeon and an encounter, so the tests in it run in order.
 */

/** The member names of a game's party, in marching order. */
const partyNames = (state: GameState) => state.view.party.map((member) => member.name);

/** The ID of the member with a name. */
const memberId = (state: GameState, name: string) =>
  state.view.party.find((member) => member.name === name)?.id ?? '';

describe('replacing a character during a game', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let bob: TestUser;
  let tableId: string;
  /** Alice's characters that start off the roster. */
  let tess: StoredCharacter;
  let uma: StoredCharacter;
  /** The referee's own character, off the roster. */
  let ivo: StoredCharacter;
  let state: GameState;

  /** Sends a referee command that must be accepted, and keeps the game it returns. */
  const refereeSends = async (command: Record<string, unknown>): Promise<CommandResult> => {
    const result = await referee.client.sendCommand(tableId, command as never);
    expect(result.rejections).toEqual([]);
    state = result.game;
    return result;
  };

  /** Kills a member with a referee's damage. */
  const kill = (name: string) =>
    refereeSends({ command_type: 'damage_member', character_id: memberId(state, name), amount: 1000 });

  /**
   * Runs refused requests and checks that the server sent bxapi no write to the session: no command and no new
   * member. The server checks a player's request before it sends anything.
   */
  const sendsNothing = async (refused: () => Promise<void>) => {
    const raw = vi.spyOn(server.server.ctx.bxapi, 'raw');
    try {
      await refused();
      const writes = raw.mock.calls.filter(
        ([method, path]) => method === 'POST' && /\/v1\/sessions\/[^/]+\/(commands|members)$/.test(path),
      );
      expect(writes).toEqual([]);
    } finally {
      raw.mockRestore();
    }
  };

  /** The roster entry of a character, by name. */
  const rosterEntry = async (name: string) =>
    (await referee.client.getTable(tableId)).roster.find((entry) => entry.name === name);

  beforeAll(async () => {
    server = await startServer();
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
    tableId = (await createTable(referee, [alice, bob])).id;
    await alice.client.addToRoster(tableId, (await createCharacter(alice, 'Brenna', 'fighter', 21)).id);
    await alice.client.addToRoster(tableId, (await createCharacter(alice, 'Pip', 'fighter', 25)).id);
    await bob.client.addToRoster(tableId, (await createCharacter(bob, 'Odo', 'fighter', 24)).id);
    await referee.client.addToRoster(tableId, (await createCharacter(referee, 'Wren', 'thief', 22)).id);
    state = await referee.client.startGame(tableId, { adventure_id: 'builtin-barrow', seed: 7 });
    tess = await createCharacter(alice, 'Tess', 'cleric', 23, tableId);
    uma = await createCharacter(alice, 'Uma', 'fighter', 26, tableId);
    ivo = await createCharacter(referee, 'Ivo', 'fighter', 27, tableId);
  }, 120_000);

  afterAll(async () => {
    await server.close();
  });

  it("refuses a player's removal or add of another player's character, and a stranger's", async () => {
    expect(state.mode).toBe('town');
    await sendsNothing(async () => {
      await expect(
        bob.client.removeGameMember(tableId, memberId(state, 'Brenna'), null),
      ).rejects.toMatchObject({
        code: 'forbidden',
        message: expect.stringContaining('Alice plays Brenna.') as string,
      });
      // Another player's character reads as one that doesn't exist, on the roster or off it.
      const brennaEntry = await rosterEntry('Brenna');
      for (const id of [brennaEntry?.character_id ?? '', tess.id, 'chr_AAAAAAAAAAAAAAAAAAAAAA']) {
        await expect(bob.client.addGameMember(tableId, id)).rejects.toMatchObject({
          code: 'not_found',
          status: 404,
        });
      }
    });
    // A referee's add names a character on the roster or the referee's own, and another's stored one is unknown.
    await expect(referee.client.addGameMember(tableId, tess.id)).rejects.toMatchObject({ code: 'not_found' });
    // Someone who isn't at the table learns nothing.
    const eve = await createUser(server, 'Eve');
    await expect(eve.client.removeGameMember(tableId, memberId(state, 'Brenna'), null)).rejects.toMatchObject(
      {
        code: 'not_found',
      },
    );
    const after = await referee.client.getGame(tableId);
    expect(after.revision).toBe(state.revision);
    expect(partyNames(after)).toEqual(['Brenna', 'Pip', 'Odo', 'Wren']);
  });

  it('refuses a stale revision and a body with fields it does not know', async () => {
    await expect(
      alice.client.removeGameMember(tableId, memberId(state, 'Pip'), null, state.revision + 5),
    ).rejects.toMatchObject({ code: 'revision_conflict' });
    const response = await fetch(
      `${server.url}/api/tables/${tableId}/game/members/${memberId(state, 'Pip')}/remove`,
      {
        method: 'POST',
        headers: {
          ...ORDER_HEADERS,
          authorization: `Bearer ${alice.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          give_to: null,
          game_number: state.game_number,
          character_id: 'character-0002',
        }),
      },
    );
    expect(response.status).toBe(422);
    expect(partyNames(await referee.client.getGame(tableId))).toContain('Pip');
  });

  it("lets a player retire their own living character in town, with bxapi's refusals as a result", async () => {
    const pip = memberId(state, 'Pip');
    const brenna = memberId(state, 'Brenna');
    // bxapi checks `give_to`, and its refusal comes back as a result that changes nothing.
    const refused = await alice.client.removeGameMember(tableId, pip, pip);
    expect(refused.accepted).toBe(false);
    expect(refused.rejections.map((rejection) => rejection.code)).toEqual(['party.remove.same_member']);
    expect(refused.revision).toBe(state.revision);

    const retired = await alice.client.removeGameMember(tableId, pip, brenna, state.revision);
    expect(retired.accepted).toBe(true);
    state = retired.game;
    expect(retired.events.find((event) => event.event_type === 'member_removed')).toMatchObject({
      character_id: pip,
      name: 'Pip',
      given_to: brenna,
    });
    // The player gets the player's copy of the game.
    expect(retired.game.referee).toBeNull();
    expect(findRefereeData([JSON.stringify(retired)])).toEqual([]);
    expect(partyNames(state)).toEqual(['Brenna', 'Odo', 'Wren']);
    expect(state.seats.map((seat) => seat.name)).toEqual(['Brenna', 'Odo', 'Wren']);
    expect(await rosterEntry('Pip')).toMatchObject({ member_id: null, left_game: true });
    // The feed narrates the departure for everyone, in Alice's name.
    const feed = await bob.client.getFeed(tableId);
    const departure = feed.entries.find(
      (entry) => entry.kind === 'game' && entry.events.some((event) => event.event_type === 'member_removed'),
    );
    expect(departure).toMatchObject({ user_id: alice.id, visibility: 'everyone' });
  });

  it('lets a player add their own stored character in town, and one that left, with no offer in the feed', async () => {
    const added = await alice.client.addGameMember(tableId, tess.id, state.revision);
    expect(added.accepted).toBe(true);
    expect(added.game.referee).toBeNull();
    state = added.game;
    expect(partyNames(state)).toEqual(['Brenna', 'Odo', 'Wren', 'Tess']);
    expect(state.seats.find((seat) => seat.name === 'Tess')?.user_id).toBe(alice.id);
    expect(await rosterEntry('Tess')).toMatchObject({
      owner_user_id: alice.id,
      member_id: memberId(state, 'Tess'),
      left_game: false,
    });

    // Pip left the party, and Alice brings him back.
    const back = await alice.client.addGameMember(tableId, (await rosterEntry('Pip'))?.character_id ?? '');
    expect(back.accepted).toBe(true);
    state = back.game;
    expect(partyNames(state)).toEqual(['Brenna', 'Odo', 'Wren', 'Tess', 'Pip']);
    expect(await rosterEntry('Pip')).toMatchObject({ member_id: memberId(state, 'Pip'), left_game: false });

    // A character in the party can't join again.
    await expect(alice.client.addGameMember(tableId, tess.id)).rejects.toMatchObject({
      code: 'duplicate_character',
    });
    const feed = await bob.client.getFeed(tableId);
    expect(feed.entries.some((entry) => entry.kind === 'system' && entry.code === 'character_offered')).toBe(
      false,
    );
  });

  it('lets a referee remove a dead member in town', async () => {
    await kill('Odo');
    const removed = await referee.client.removeGameMember(tableId, memberId(state, 'Odo'), null);
    expect(removed.accepted).toBe(true);
    state = removed.game;
    expect(partyNames(state)).toEqual(['Brenna', 'Wren', 'Tess', 'Pip']);
  });

  it("refuses a player's retirement and add while exploring, and lets them offer", async () => {
    await refereeSends({ command_type: 'enter_dungeon', dungeon_id: 'barrow' });
    expect(state.mode).toBe('exploring');
    await sendsNothing(async () => {
      await expect(
        alice.client.removeGameMember(tableId, memberId(state, 'Pip'), null),
      ).rejects.toMatchObject({
        code: 'forbidden',
        message: expect.stringContaining('You can retire a character only in town.') as string,
      });
      await expect(alice.client.addGameMember(tableId, uma.id)).rejects.toMatchObject({
        code: 'forbidden',
        message: expect.stringContaining("You can't add a party member while exploring.") as string,
      });
    });
    expect(await rosterEntry('Uma')).toBeUndefined();
    // A character in the party stays on the roster and in its owner's list, and the refusal says who takes it out
    // of the party, and when.
    const brenna = await rosterEntry('Brenna');
    await expect(alice.client.removeFromRoster(tableId, brenna?.id ?? '')).rejects.toMatchObject({
      code: 'game_active',
      message: expect.stringContaining(
        'Brenna is in the party. You can retire a character only in town.',
      ) as string,
    });
    // A deletion from the home page names the table, because the character's owner isn't looking at it.
    await expect(alice.client.deleteCharacter(brenna?.character_id ?? '')).rejects.toMatchObject({
      code: 'game_active',
      message: expect.stringContaining(
        'Brenna is in the party at Test table. You can retire a character only in town.',
      ) as string,
    });
    await expect(referee.client.removeFromRoster(tableId, brenna?.id ?? '')).rejects.toMatchObject({
      code: 'game_active',
      message: expect.stringContaining('Brenna is in the party. Retire Brenna first.') as string,
    });
    // A player with living characters can still offer one, and it waits for the referee.
    await alice.client.addToRoster(tableId, uma.id);
    expect(await rosterEntry('Uma')).toMatchObject({ member_id: null, left_game: false });
    const after = await referee.client.getGame(tableId);
    expect(partyNames(after)).toEqual(['Brenna', 'Wren', 'Tess', 'Pip']);
  });

  it('lets a player remove their own dead character while exploring', async () => {
    await kill('Pip');
    const pip = await rosterEntry('Pip');
    await expect(alice.client.removeFromRoster(tableId, pip?.id ?? '')).rejects.toMatchObject({
      code: 'game_active',
      message: expect.stringContaining('Pip is in the party. Remove Pip from the party first.') as string,
    });
    await expect(alice.client.deleteCharacter(pip?.character_id ?? '')).rejects.toMatchObject({
      code: 'game_active',
      message: 'game_active: Pip is in the party at Test table. Remove Pip from the party there first.',
    });
    const removed = await alice.client.removeGameMember(
      tableId,
      memberId(state, 'Pip'),
      memberId(state, 'Brenna'),
    );
    expect(removed.accepted).toBe(true);
    state = removed.game;
    expect(partyNames(state)).toEqual(['Brenna', 'Wren', 'Tess']);
  });

  it('lets a referee add their own stored character into their own seat, and retire anyone, while exploring', async () => {
    const added = await referee.client.addGameMember(tableId, ivo.id, state.revision);
    expect(added.accepted).toBe(true);
    state = added.game;
    expect(state.seats.find((seat) => seat.name === 'Ivo')?.user_id).toBe(referee.id);
    expect(await rosterEntry('Ivo')).toMatchObject({ owner_user_id: referee.id, left_game: false });
    // The referee adds the offered character too, as before.
    const offered = await referee.client.addGameMember(tableId, uma.id);
    expect(offered.accepted).toBe(true);
    state = offered.game;
    expect(state.seats.find((seat) => seat.name === 'Uma')?.user_id).toBe(alice.id);

    const retired = await referee.client.removeGameMember(tableId, memberId(state, 'Uma'), null);
    expect(retired.accepted).toBe(true);
    state = retired.game;
    expect(partyNames(state)).toEqual(['Brenna', 'Wren', 'Tess', 'Ivo']);
  });

  it('refuses every removal and add by a player in an encounter, and leaves the referee to bxapi', async () => {
    await refereeSends({
      command_type: 'spawn_monsters',
      template_id: 'goblin',
      count_fixed: 1,
      distance_feet: 0,
    });
    expect(['encounter', 'battle']).toContain(state.mode);
    const during = state.mode === 'encounter' ? 'during an encounter' : 'during a battle';
    await sendsNothing(async () => {
      await expect(
        alice.client.removeGameMember(tableId, memberId(state, 'Tess'), null),
      ).rejects.toMatchObject({
        code: 'forbidden',
        message: expect.stringContaining('You can retire a character only in town.') as string,
      });
    });
    await kill('Tess');
    await expect(alice.client.deleteCharacter(tess.id)).rejects.toMatchObject({
      code: 'game_active',
      message: expect.stringContaining(
        `Tess is in the party at Test table. You can't remove a party member ${during}.`,
      ) as string,
    });
    await sendsNothing(async () => {
      await expect(
        alice.client.removeGameMember(tableId, memberId(state, 'Tess'), null),
      ).rejects.toMatchObject({
        code: 'forbidden',
        message: expect.stringContaining(`You can't remove a party member ${during}.`) as string,
      });
      const offered = await createCharacter(alice, 'Vel', 'fighter', 28, tableId);
      await expect(alice.client.addGameMember(tableId, offered.id)).rejects.toMatchObject({
        code: 'forbidden',
        message: expect.stringContaining(`You can't add a party member ${during}.`) as string,
      });
    });
    // The server sends a referee's removal as it is, and bxapi refuses it. The spy sees that command, so the checks
    // above that saw none mean something.
    const raw = vi.spyOn(server.server.ctx.bxapi, 'raw');
    const refused = await referee.client.removeGameMember(tableId, memberId(state, 'Tess'), null);
    expect(raw.mock.calls.some(([method, path]) => method === 'POST' && path.endsWith('/commands'))).toBe(
      true,
    );
    raw.mockRestore();
    expect(refused.accepted).toBe(false);
    expect(refused.rejections.map((rejection) => rejection.code)).toEqual(['session.command.wrong_mode']);
    expect(partyNames(await referee.client.getGame(tableId))).toEqual(['Brenna', 'Wren', 'Tess', 'Ivo']);
  });
});
