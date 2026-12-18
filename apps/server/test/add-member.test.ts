import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameState, StoredCharacter } from '@bxvtt/shared/protocol';
import { describeRejections } from '@bxvtt/shared/text';
import { findRepoRoot } from '../src/config';
import type { TestConnection, TestServer, TestUser } from './helpers';
import {
  connect,
  createCharacter,
  createTable,
  createUser,
  findRefereeData,
  received,
  startServer,
} from './helpers';

/** A table with a game running, and a player who joined with no character and made Tomas afterwards. */
interface Scene {
  server: TestServer;
  referee: TestUser;
  alice: TestUser;
  bob: TestUser;
  cara: TestUser;
  tableId: string;
  inviteCode: string;
  /** The game as `start` returned it: Brenna (Alice's) and Wren (the referee's). */
  game: GameState;
  /** Cara's cleric, stored but not on the roster. */
  tomas: StoredCharacter;
}

/** Starts a server and a table with a game in progress (seed 7). Each describe makes its own. */
async function openScene(): Promise<Scene> {
  const server = await startServer();
  const referee = await createUser(server, 'Rhea');
  const alice = await createUser(server, 'Alice');
  const bob = await createUser(server, 'Bob');
  const cara = await createUser(server, 'Cara');
  const table = await createTable(referee, [alice, bob, cara]);
  await alice.client.addToRoster(table.id, (await createCharacter(alice, 'Brenna', 'fighter', 21)).id);
  await referee.client.addToRoster(table.id, (await createCharacter(referee, 'Wren', 'thief', 22)).id);
  const game = await referee.client.startGame(table.id, { adventure_id: 'builtin-barrow', seed: 7 });
  const tomas = await createCharacter(cara, 'Tomas', 'cleric', 23, table.id);
  return {
    server,
    referee,
    alice,
    bob,
    cara,
    tableId: table.id,
    inviteCode: table.invite_code,
    game,
    tomas,
  };
}

/** The member names of a game's party, in marching order. */
const partyNames = (state: GameState) => state.view.party.map((member) => member.name);

describe('a player offers a character during a game', () => {
  let s: Scene;

  beforeAll(async () => {
    s = await openScene();
  }, 120_000);

  afterAll(async () => {
    await s.server.close();
  });

  it('shows the character waiting on the roster, and refuses it a second time', async () => {
    const odo = await createCharacter(s.bob, 'Odo', 'fighter', 24, s.tableId);
    const detail = await s.bob.client.addToRoster(s.tableId, odo.id);
    const byName = Object.fromEntries(detail.roster.map((entry) => [entry.name, entry.member_id]));
    expect(byName).toMatchObject({ Brenna: 'character-0001', Wren: 'character-0002', Odo: null });
    await expect(s.bob.client.addToRoster(s.tableId, odo.id)).rejects.toMatchObject({
      code: 'duplicate_character',
    });
    // The feed tells the table, in the player's name.
    const feed = await s.alice.client.getFeed(s.tableId);
    const offers = feed.entries.filter(
      (entry) => entry.kind === 'system' && entry.code === 'character_offered' && entry.params.name === 'Odo',
    );
    expect(offers).toEqual([
      expect.objectContaining({
        user_id: s.bob.id,
        visibility: 'everyone',
        params: { name: 'Odo', class_id: 'fighter', level: 1 },
      }),
    ]);
  });

  it('keeps a character in the party on the roster, and lets its owner withdraw or a referee decline a waiting one', async () => {
    const detail = await s.alice.client.getTable(s.tableId);
    const inGame = detail.roster.find((entry) => entry.name === 'Brenna');
    expect(inGame?.member_id).not.toBeNull();
    await expect(s.alice.client.removeFromRoster(s.tableId, inGame?.id ?? '')).rejects.toMatchObject({
      code: 'game_active',
      message: expect.stringContaining('Brenna is in the party. Ask the referee to remove them.') as string,
    });

    const waiting = await createCharacter(s.alice, 'Pip', 'fighter', 25, s.tableId);
    const added = await s.alice.client.addToRoster(s.tableId, waiting.id);
    const pip = added.roster.find((item) => item.name === 'Pip');
    expect(pip?.member_id).toBeNull();
    // Another player can't take the offer back.
    await expect(s.bob.client.removeFromRoster(s.tableId, pip?.id ?? '')).rejects.toMatchObject({
      code: 'forbidden',
    });
    const withdrawn = await s.alice.client.removeFromRoster(s.tableId, pip?.id ?? '');
    expect(withdrawn.roster.some((item) => item.name === 'Pip')).toBe(false);

    const quin = await createCharacter(s.alice, 'Quin', 'fighter', 27, s.tableId);
    const offered = await s.alice.client.addToRoster(s.tableId, quin.id);
    const declined = await s.referee.client.removeFromRoster(
      s.tableId,
      offered.roster.find((item) => item.name === 'Quin')?.id ?? '',
    );
    expect(declined.roster.some((item) => item.name === 'Quin')).toBe(false);
    // The character is still Alice's.
    expect((await s.alice.client.listCharacters()).items.some((item) => item.id === quin.id)).toBe(true);

    const feed = await s.bob.client.getFeed(s.tableId);
    const notices = feed.entries
      .map((entry) => (entry.kind === 'system' ? [entry.code, entry.user_id, entry.params.name] : []))
      .filter((row) => ['Pip', 'Quin'].includes(String(row[2])));
    expect(notices).toEqual([
      ['character_offered', s.alice.id, 'Pip'],
      ['character_withdrawn', s.alice.id, 'Pip'],
      ['character_offered', s.alice.id, 'Quin'],
      ['character_declined', s.referee.id, 'Quin'],
    ]);
  });

  it("answers a stranger, and a player naming another player's character, as for one that does not exist", async () => {
    const eve = await createUser(s.server, 'Eve');
    const sam = await createCharacter(s.bob, 'Sam', 'fighter', 28, s.tableId);
    const offered = await s.bob.client.addToRoster(s.tableId, sam.id);
    const entryId = offered.roster.find((item) => item.name === 'Sam')?.id ?? '';
    // Someone who isn't at the table learns nothing: the table isn't there for them.
    await expect(eve.client.addGameMember(s.tableId, sam.id)).rejects.toMatchObject({
      code: 'not_found',
      status: 404,
    });
    await expect(eve.client.removeFromRoster(s.tableId, entryId)).rejects.toMatchObject({
      code: 'not_found',
      status: 404,
    });
    // Another player gets the same refusal for Bob's character on the roster, for one off it, and for one that
    // doesn't exist.
    const unknownId = 'chr_AAAAAAAAAAAAAAAAAAAAAA';
    const kit = await createCharacter(s.bob, 'Kit', 'fighter', 30, s.tableId);
    for (const id of [sam.id, kit.id, unknownId]) {
      await expect(s.alice.client.addGameMember(s.tableId, id)).rejects.toMatchObject({
        code: 'not_found',
        status: 404,
      });
    }
    expect(partyNames(await s.referee.client.getGame(s.tableId))).not.toContain('Sam');
    expect((await s.bob.client.getTable(s.tableId)).roster.some((item) => item.name === 'Kit')).toBe(false);
  });
});

describe('adding a character to a running game', () => {
  let s: Scene;
  let aliceWs: TestConnection;
  let caraWs: TestConnection;
  let refereeWs: TestConnection;

  beforeAll(async () => {
    s = await openScene();
    aliceWs = await connect(s.server, s.alice, s.tableId);
    caraWs = await connect(s.server, s.cara, s.tableId);
    refereeWs = await connect(s.server, s.referee, s.tableId);
  }, 120_000);

  afterAll(async () => {
    aliceWs.close();
    caraWs.close();
    refereeWs.close();
    await s.server.close();
  });

  it('refuses a character that is not on the roster, and a stale revision', async () => {
    const stranger = await createCharacter(s.bob, 'Odo', 'fighter', 24, s.tableId);
    await expect(s.referee.client.addGameMember(s.tableId, stranger.id)).rejects.toMatchObject({
      code: 'not_found',
    });
    const ines = await createCharacter(s.cara, 'Ines', 'fighter', 29, s.tableId);
    await s.cara.client.addToRoster(s.tableId, ines.id);
    await expect(
      s.referee.client.addGameMember(s.tableId, ines.id, s.game.revision + 5),
    ).rejects.toMatchObject({ code: 'revision_conflict' });
    expect(partyNames(await s.referee.client.getGame(s.tableId))).toEqual(['Brenna', 'Wren']);
  });

  it('adds the character, seats it with its owner, and tells everyone at the table', async () => {
    await s.cara.client.addToRoster(s.tableId, s.tomas.id);
    const before = aliceWs.messages.length;
    const result = await s.referee.client.addGameMember(s.tableId, s.tomas.id, s.game.revision);
    expect(result.accepted).toBe(true);
    const joined = result.events.find((event) => event.event_type === 'member_added');
    expect(joined).toMatchObject({ name: 'Tomas', class_id: 'cleric', level: 1 });
    const memberId = joined && 'character_id' in joined ? joined.character_id : '';
    expect(memberId).toBe('character-0003');

    // The new member stands at the back, and the seat belongs to Cara.
    expect(result.game.view.party.map((member) => member.id)).toEqual([
      'character-0001',
      'character-0002',
      memberId,
    ]);
    expect(result.game.seats).toEqual([
      { member_id: 'character-0001', name: 'Brenna', user_id: s.alice.id },
      { member_id: 'character-0002', name: 'Wren', user_id: s.referee.id },
      { member_id: memberId, name: 'Tomas', user_id: s.cara.id },
    ]);

    // Another player gets the player's copy: the new member, no referee state, and nothing from the referee view.
    const alicePush = await received(
      aliceWs,
      'game',
      (message) => (message.game?.view.party.length ?? 0) === 3,
    );
    expect(alicePush.game?.referee).toBeNull();
    expect(alicePush.game?.seats.find((seat) => seat.member_id === memberId)?.user_id).toBe(s.cara.id);
    const joinedFeed = await received(
      aliceWs,
      'feed',
      (message) =>
        message.entry.kind === 'game' &&
        message.entry.events.some((event) => event.event_type === 'member_added'),
    );
    expect(joinedFeed.entry.visibility).toBe('everyone');
    const aliceReceived = [
      ...aliceWs.messages.slice(before).map((message) => JSON.stringify(message)),
      ...s.alice.received,
    ];
    expect(findRefereeData(aliceReceived)).toEqual([]);

    // The table summary and the roster say the character is in the game, in the push and when read.
    const tablePush = await received(aliceWs, 'table', (message) =>
      message.table.roster.some((entry) => entry.name === 'Tomas' && entry.member_id === memberId),
    );
    expect(tablePush.table.phase).toBe('playing');
    const detail = await s.alice.client.getTable(s.tableId);
    expect(detail.roster.find((entry) => entry.name === 'Tomas')?.member_id).toBe(memberId);

    // Cara controls Tomas, and Alice doesn't.
    const caraGame = await received(
      caraWs,
      'game',
      (message) => (message.game?.view.party.length ?? 0) === 3,
    );
    expect(caraGame.game?.referee).toBeNull();
    const bought = await s.cara.client.sendCommand(s.tableId, {
      command_type: 'purchase_equipment',
      character_id: memberId,
      item_ids: ['torch'],
    });
    expect(bought.accepted).toBe(true);
    await expect(
      s.alice.client.sendCommand(s.tableId, {
        command_type: 'purchase_equipment',
        character_id: memberId,
        item_ids: ['torch'],
      }),
    ).rejects.toMatchObject({ code: 'forbidden' });

    // The referee's own push and copy keep the referee state.
    const refereePush = await received(
      refereeWs,
      'game',
      (message) => (message.game?.view.party.length ?? 0) === 3 && message.game?.referee !== null,
    );
    expect(refereePush.game?.referee).not.toBeNull();

    // The same character can't join twice, and a refusal leaves the game as it was.
    const after = await s.referee.client.getGame(s.tableId);
    await expect(s.referee.client.addGameMember(s.tableId, s.tomas.id)).rejects.toMatchObject({
      code: 'duplicate_character',
      status: 409,
      message: expect.stringContaining('Tomas is already in the party.') as string,
    });
    const unchanged = await s.referee.client.getGame(s.tableId);
    expect(unchanged.revision).toBe(after.revision);
    expect(unchanged.view.party).toHaveLength(3);
  });
});

describe('adding several characters to a running game', () => {
  let s: Scene;

  beforeAll(async () => {
    s = await openScene();
  }, 120_000);

  afterAll(async () => {
    await s.server.close();
  });

  it('adds a character once when two requests race to add it', async () => {
    const odo = await createCharacter(s.bob, 'Odo', 'fighter', 24, s.tableId);
    await s.bob.client.addToRoster(s.tableId, odo.id);
    const results = await Promise.allSettled([
      s.referee.client.addGameMember(s.tableId, odo.id),
      s.referee.client.addGameMember(s.tableId, odo.id),
    ]);
    const accepted = results.filter((result) => result.status === 'fulfilled');
    const refused = results.filter((result) => result.status === 'rejected');
    expect(accepted).toHaveLength(1);
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatchObject({ reason: { code: 'duplicate_character' } });
    expect(
      partyNames(await s.referee.client.getGame(s.tableId)).filter((name) => name === 'Odo'),
    ).toHaveLength(1);
  });

  it('seats the owner, and leaves the seat empty when the owner leaves later', async () => {
    const dana = await createUser(s.server, 'Dana');
    await dana.client.joinTable(s.inviteCode);
    const rhys = await createCharacter(dana, 'Rhys', 'fighter', 26, s.tableId);
    await dana.client.addToRoster(s.tableId, rhys.id);
    const result = await s.referee.client.addGameMember(s.tableId, rhys.id);
    expect(result.accepted).toBe(true);
    const seat = result.game.seats.find((item) => item.name === 'Rhys');
    expect(seat?.user_id).toBe(dana.id);
    // When Dana leaves, the seat stays and is empty.
    await dana.client.leaveTable(s.tableId);
    const state = await s.referee.client.getGame(s.tableId);
    expect(state.seats.find((item) => item.name === 'Rhys')?.user_id).toBeNull();
  });
});

describe('a character whose member left the game', () => {
  let s: Scene;

  beforeAll(async () => {
    s = await openScene();
  }, 120_000);

  afterAll(async () => {
    await s.server.close();
  });

  it('can be added again, and the roster says it left until then', async () => {
    await s.cara.client.addToRoster(s.tableId, s.tomas.id);
    const first = await s.referee.client.addGameMember(s.tableId, s.tomas.id);
    expect(first.accepted).toBe(true);
    const memberId = first.game.view.party[2]?.id ?? '';
    const entry = async () =>
      (await s.cara.client.getTable(s.tableId)).roster.find((item) => item.name === 'Tomas');
    expect(await entry()).toMatchObject({ member_id: memberId, left_game: false });

    const removed = await s.referee.client.sendCommand(s.tableId, {
      command_type: 'remove_member',
      character_id: memberId,
    });
    expect(removed.accepted).toBe(true);
    expect(removed.game.seats.map((seat) => seat.member_id)).toEqual(['character-0001', 'character-0002']);
    // Nothing in the game stands behind the character now, and the table can see it left rather than waits.
    expect(await entry()).toMatchObject({ member_id: null, left_game: true });
    // The other entries aren't marked.
    const others = (await s.cara.client.getTable(s.tableId)).roster.filter((item) => item.name !== 'Tomas');
    expect(others.map((item) => item.left_game)).toEqual([false, false]);

    // A referee can bring it back, and then it is in the game again.
    const again = await s.referee.client.addGameMember(s.tableId, s.tomas.id);
    expect(again.accepted).toBe(true);
    const newest = again.game.view.party[again.game.view.party.length - 1];
    expect(newest?.name).toBe('Tomas');
    expect(again.game.seats.find((seat) => seat.member_id === newest?.id)?.user_id).toBe(s.cara.id);
    expect(await entry()).toMatchObject({ member_id: newest?.id, left_game: false });
  });

  it('reaches every browser at the table when a referee removes the member, and when the entry goes', async () => {
    const mara = await createCharacter(s.bob, 'Mara', 'cleric', 25, s.tableId);
    await s.bob.client.addToRoster(s.tableId, mara.id);
    const added = await s.referee.client.addGameMember(s.tableId, mara.id);
    const maraId = added.game.view.party.find((member) => member.name === 'Mara')?.id ?? '';
    const aliceWs = await connect(s.server, s.alice, s.tableId);
    const bobWs = await connect(s.server, s.bob, s.tableId);
    const refereeWs = await connect(s.server, s.referee, s.tableId);
    try {
      const marked = (message: {
        table: { roster: { name: string; member_id?: string | null; left_game?: boolean }[] };
      }) =>
        message.table.roster.some(
          (entry) => entry.name === 'Mara' && entry.member_id === null && entry.left_game === true,
        );
      await s.referee.client.sendCommand(s.tableId, { command_type: 'remove_member', character_id: maraId });
      // The `table` push carries the change, so a browser needs no reload to list the entry apart.
      for (const ws of [aliceWs, bobWs, refereeWs]) await received(ws, 'table', marked);

      // The owner takes the entry off the roster, and the table hears that too. The feed says nothing, because the
      // character was in the party and neither "withdraws" nor "declines" is true of it.
      const feedBefore = (await s.bob.client.getFeed(s.tableId)).entries.length;
      const entry = (await s.bob.client.getTable(s.tableId)).roster.find((item) => item.name === 'Mara');
      await s.bob.client.removeFromRoster(s.tableId, entry?.id ?? '');
      for (const ws of [aliceWs, refereeWs])
        await received(ws, 'table', (message) => message.table.roster.every((item) => item.name !== 'Mara'));
      expect((await s.bob.client.getFeed(s.tableId)).entries).toHaveLength(feedBefore);
    } finally {
      aliceWs.close();
      bobWs.close();
      refereeWs.close();
    }
  });

  it('counts as waiting again in a new game', async () => {
    const odo = await createCharacter(s.bob, 'Odo', 'fighter', 24, s.tableId);
    await s.bob.client.addToRoster(s.tableId, odo.id);
    const added = await s.referee.client.addGameMember(s.tableId, odo.id);
    const odoId = added.game.view.party.find((member) => member.name === 'Odo')?.id ?? '';
    await s.referee.client.sendCommand(s.tableId, { command_type: 'remove_member', character_id: odoId });
    expect((await s.bob.client.getTable(s.tableId)).roster.find((i) => i.name === 'Odo')?.left_game).toBe(
      true,
    );
    await s.referee.client.endGame(s.tableId);
    expect((await s.bob.client.getTable(s.tableId)).roster.every((item) => item.left_game === false)).toBe(
      true,
    );
  });
});

describe('offering and withdrawing characters in a loop', () => {
  let server: TestServer;
  let referee: TestUser;
  let bob: TestUser;
  let tableId: string;
  let odo: StoredCharacter;

  beforeAll(async () => {
    server = await startServer({ rateLimits: { rosterOffers: { capacity: 4, windowMs: 60_000 } } });
    referee = await createUser(server, 'Rhea');
    bob = await createUser(server, 'Bob');
    const table = await createTable(referee, [bob]);
    tableId = table.id;
    await referee.client.addToRoster(tableId, (await createCharacter(referee, 'Wren', 'thief', 22)).id);
    await referee.client.startGame(tableId, { adventure_id: 'builtin-barrow', seed: 7 });
    odo = await createCharacter(bob, 'Odo', 'fighter', 24, tableId);
  }, 120_000);

  afterAll(async () => {
    await server.close();
  });

  it('stops at a budget per user, in a sentence, and leaves the feed with the lines that were written', async () => {
    const lines = async () =>
      (await referee.client.getFeed(tableId)).entries.filter(
        (entry) =>
          entry.kind === 'system' && /character_offered|character_withdrawn/.test(JSON.stringify(entry)),
      ).length;
    const before = await lines();
    // Two offers and two withdrawals use the budget of four.
    for (let round = 0; round < 2; round += 1) {
      const table = await bob.client.addToRoster(tableId, odo.id);
      const entry = table.roster.find((item) => item.character_id === odo.id);
      await bob.client.removeFromRoster(tableId, entry?.id ?? '');
    }
    await expect(bob.client.addToRoster(tableId, odo.id)).rejects.toMatchObject({
      status: 429,
      code: 'rate_limited',
      message: expect.stringContaining('too quickly') as string,
    });
    expect((await bob.client.getTable(tableId)).roster.some((item) => item.character_id === odo.id)).toBe(
      false,
    );
    expect((await lines()) - before).toBe(4);
    // Another user has a budget of their own.
    const ivo = await createCharacter(referee, 'Ivo', 'fighter', 26, tableId);
    const offered = await referee.client.addToRoster(tableId, ivo.id);
    expect(offered.roster.some((item) => item.name === 'Ivo')).toBe(true);
  });
});

describe('a refusal from the game when a character is added', () => {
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

  it('reaches the referee as a rejection that reads as a sentence, and changes nothing', async () => {
    const tableId = (await createTable(referee, [alice])).id;
    await alice.client.addToRoster(
      tableId,
      (await createCharacter(alice, 'Brenna', 'fighter', 31, tableId)).id,
    );
    let state = await referee.client.startGame(tableId, { adventure_id: 'builtin-barrow', seed: 7 });
    const odo = await createCharacter(alice, 'Odo', 'fighter', 32, tableId);
    await alice.client.addToRoster(tableId, odo.id);
    for (const command of [
      { command_type: 'enter_dungeon', dungeon_id: 'barrow' },
      { command_type: 'move_party', direction: 'east' },
      { command_type: 'move_party', direction: 'east' },
      { command_type: 'engage_battle' },
    ]) {
      const result = await referee.client.sendCommand(tableId, command, state.revision);
      expect(result.accepted).toBe(true);
      state = result.game;
    }
    expect(state.mode).toBe('battle');
    const refused = await referee.client.addGameMember(tableId, odo.id, state.revision);
    expect(refused.accepted).toBe(false);
    expect(refused.rejections.map((rejection) => rejection.code)).toEqual(['session.command.wrong_mode']);
    expect(describeRejections(refused.rejections).join(' ')).toMatch(/battle/);
    expect(refused.revision).toBe(state.revision);
    expect(refused.game.view.party).toHaveLength(1);
    expect(refused.game.seats).toHaveLength(1);
    // The table still lists Odo as waiting, so the referee can add him when the battle ends.
    const detail = await referee.client.getTable(tableId);
    expect(detail.roster.find((entry) => entry.name === 'Odo')?.member_id).toBeNull();
  });
});

describe('a dead member in the party', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let tableId: string;
  let flargId: string;

  beforeAll(async () => {
    const bell = await readFile(`${findRepoRoot()}/adventures/the-drowned-bell.json`, 'utf8');
    server = await startServer({}, { 'the-drowned-bell.json': bell });
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    tableId = (await createTable(referee, [alice])).id;
    // Seed 106 rolls a 1 on Flarg's hit die, which the standard rules would roll again.
    await referee.client.updateTable(tableId, {
      settings: { auto_resolve: false, ruleset: { hp_reroll_at_first_level: false } },
    });
    const flarg = await createCharacter(alice, 'Flarg', 'fighter', 106);
    const brenna = await createCharacter(alice, 'Brenna', 'fighter', 61);
    const clarence = await createCharacter(alice, 'Clarence', 'cleric', 62);
    for (const character of [flarg, brenna, clarence]) await alice.client.addToRoster(tableId, character.id);
    await referee.client.startGame(tableId, { adventure_id: 'sample:the-drowned-bell', seed: 7 });
    let state = await alice.client.getGame(tableId);
    flargId = state.view.party.find((member) => member.name === 'Flarg')?.id ?? '';
    const send = async (user: TestUser, command: Record<string, unknown>) => {
      const result = await user.client.sendCommand(tableId, command as never);
      expect(result.accepted).toBe(true);
      return result;
    };
    const flargDead = (view: GameState) =>
      view.view.party.find((member) => member.id === flargId)?.conditions.includes('dead') ?? false;
    await send(alice, { command_type: 'enter_dungeon', dungeon_id: 'priory' });
    state = (
      await send(referee, {
        command_type: 'spawn_monsters',
        template_id: 'goblin',
        count_fixed: 1,
        distance_feet: 0,
      })
    ).game;
    if (state.mode === 'encounter') state = (await send(alice, { command_type: 'engage_battle' })).game;
    for (let round = 0; round < 30 && state.mode === 'battle' && !flargDead(state); round += 1) {
      await referee.client.resolveRound(tableId, true);
      state = await alice.client.getGame(tableId);
    }
    expect(flargDead(state)).toBe(true);
  }, 120_000);

  afterAll(async () => {
    await server.close();
  });

  it('is still in the party, so the same character is refused until a referee removes the member', async () => {
    const flargEntry = (await referee.client.getTable(tableId)).roster.find((item) => item.name === 'Flarg');
    expect(flargEntry?.member_id).toBe(flargId);
    await expect(referee.client.addGameMember(tableId, flargEntry?.character_id ?? '')).rejects.toMatchObject(
      { code: 'duplicate_character' },
    );
    await expect(alice.client.removeFromRoster(tableId, flargEntry?.id ?? '')).rejects.toMatchObject({
      code: 'game_active',
    });
  });
});

describe('a save made before a member left', () => {
  let s: Scene;

  beforeAll(async () => {
    s = await openScene();
  }, 120_000);

  afterAll(async () => {
    await s.server.close();
  });

  /** The roster and the party as one line, to compare. */
  const lineup = async (state: GameState) => ({
    party: partyNames(state),
    seats: state.seats.map((seat) => [seat.name, seat.user_id]),
    roster: (await s.referee.client.getTable(s.tableId)).roster.map((entry) => [
      entry.name,
      entry.member_id !== null && entry.member_id !== undefined,
    ]),
  });

  it('puts the member back with their owner, and still refuses the same character twice', async () => {
    await s.cara.client.addToRoster(s.tableId, s.tomas.id);
    const added = await s.referee.client.addGameMember(s.tableId, s.tomas.id);
    const tomasMember = added.game.view.party[2]?.id ?? '';
    const save = await s.referee.client.createSave(s.tableId, 'With Tomas');
    const removed = await s.referee.client.sendCommand(s.tableId, {
      command_type: 'remove_member',
      character_id: tomasMember,
    });
    expect(removed.accepted).toBe(true);
    expect(partyNames(removed.game)).toEqual(['Brenna', 'Wren']);

    const restored = await s.referee.client.restoreSave(s.tableId, save.id);
    expect(await lineup(restored)).toEqual({
      party: ['Brenna', 'Wren', 'Tomas'],
      seats: [
        ['Brenna', s.alice.id],
        ['Wren', s.referee.id],
        ['Tomas', s.cara.id],
      ],
      roster: [
        ['Brenna', true],
        ['Wren', true],
        ['Tomas', true],
      ],
    });
    await expect(s.referee.client.addGameMember(s.tableId, s.tomas.id)).rejects.toMatchObject({
      code: 'duplicate_character',
    });
    expect(partyNames(await s.referee.client.getGame(s.tableId))).toEqual(['Brenna', 'Wren', 'Tomas']);
    // Tomas is in the party in this game, so he didn't leave it.
    const entry = (await s.referee.client.getTable(s.tableId)).roster.find((item) => item.name === 'Tomas');
    expect(entry?.left_game).toBe(false);
  });

  it('falls back to the seats of its game for a save that has no record of them', async () => {
    const ines = await createCharacter(s.cara, 'Ines', 'fighter', 29, s.tableId);
    await s.cara.client.addToRoster(s.tableId, ines.id);
    await s.referee.client.addGameMember(s.tableId, ines.id);
    const save = await s.referee.client.createSave(s.tableId, 'Made by an older server');
    // A save from before the server recorded seats has no `seats_json`.
    s.server.server.ctx.db.run('UPDATE saves SET seats_json = NULL WHERE id = ?', save.id);
    const restored = await s.referee.client.restoreSave(s.tableId, save.id);
    expect(restored.seats.find((seat) => seat.name === 'Ines')?.user_id).toBe(s.cara.id);
    await expect(s.referee.client.addGameMember(s.tableId, ines.id)).rejects.toMatchObject({
      code: 'duplicate_character',
    });
  });

  it('does not give a seat back to a player who left the table, and keeps no trace of them', async () => {
    const dana = await createUser(s.server, 'Dana');
    await dana.client.joinTable(s.inviteCode);
    const rhys = await createCharacter(dana, 'Rhys', 'fighter', 26, s.tableId);
    await dana.client.addToRoster(s.tableId, rhys.id);
    await s.referee.client.addGameMember(s.tableId, rhys.id);
    const save = await s.referee.client.createSave(s.tableId, 'With Rhys');
    await dana.client.leaveTable(s.tableId);
    const rows = s.server.server.ctx.db.all('SELECT seats_json FROM saves WHERE id = ?', save.id);
    expect(JSON.stringify(rows)).not.toContain(dana.id);
    const restored = await s.referee.client.restoreSave(s.tableId, save.id);
    expect(restored.seats.find((seat) => seat.name === 'Rhys')?.user_id).toBeNull();
  });

  it('does the same for an autosave', async () => {
    await s.referee.client.updateTable(s.tableId, { settings: { autosave: true } });
    const odo = await createCharacter(s.bob, 'Odo', 'fighter', 24, s.tableId);
    await s.bob.client.addToRoster(s.tableId, odo.id);
    const added = await s.referee.client.addGameMember(s.tableId, odo.id);
    const odoMember = added.game.view.party.find((member) => member.name === 'Odo')?.id ?? '';
    // Entering the dungeon makes an autosave, with Odo in the party.
    const entered = await s.referee.client.sendCommand(s.tableId, {
      command_type: 'enter_dungeon',
      dungeon_id: 'barrow',
    });
    expect(entered.accepted).toBe(true);
    const autosave = (await s.referee.client.listSaves(s.tableId)).items.find((save) => save.autosave);
    expect(autosave).toBeDefined();
    const removed = await s.referee.client.sendCommand(s.tableId, {
      command_type: 'remove_member',
      character_id: odoMember,
    });
    expect(removed.accepted).toBe(true);
    expect((await s.bob.client.getTable(s.tableId)).roster.find((i) => i.name === 'Odo')?.left_game).toBe(
      true,
    );

    const restored = await s.referee.client.restoreSave(s.tableId, autosave?.id ?? '');
    expect(restored.seats.find((seat) => seat.name === 'Odo')?.user_id).toBe(s.bob.id);
    await expect(s.referee.client.addGameMember(s.tableId, odo.id)).rejects.toMatchObject({
      code: 'duplicate_character',
    });
    const entry = (await s.bob.client.getTable(s.tableId)).roster.find((item) => item.name === 'Odo');
    expect(entry).toMatchObject({ member_id: expect.stringMatching(/^character-\d{4}$/) as string });
    expect(entry?.left_game).toBe(false);
  });
});

describe('a member that the referee made from a character on the roster', () => {
  let s: Scene;

  beforeAll(async () => {
    s = await openScene();
  }, 120_000);

  afterAll(async () => {
    await s.server.close();
  });

  it('keeps the same character from joining a second time, by its name', async () => {
    // The referee's own "add a party member" action sends the character's document, which carries no stored ID.
    await s.cara.client.addToRoster(s.tableId, s.tomas.id);
    const stored = await s.referee.client.getCharacter(s.tomas.id);
    const made = await s.referee.client.sendCommand(s.tableId, {
      command_type: 'add_member',
      character: { ...(stored.character as object), id: null },
    } as never);
    expect(made.accepted).toBe(true);
    expect(partyNames(made.game)).toEqual(['Brenna', 'Wren', 'Tomas']);
    await expect(s.referee.client.addGameMember(s.tableId, s.tomas.id)).rejects.toMatchObject({
      code: 'duplicate_character',
      message: expect.stringContaining('Tomas is already in the party.') as string,
    });
    expect(partyNames(await s.referee.client.getGame(s.tableId))).toEqual(['Brenna', 'Wren', 'Tomas']);
  });
});

describe('the roster while a game changes', () => {
  let s: Scene;

  beforeAll(async () => {
    s = await openScene();
  }, 120_000);

  afterAll(async () => {
    await s.server.close();
  });

  it('settles a withdrawal that races an add, so the roster and the party agree', async () => {
    await s.cara.client.addToRoster(s.tableId, s.tomas.id);
    const entryId =
      (await s.cara.client.getTable(s.tableId)).roster.find((item) => item.name === 'Tomas')?.id ?? '';
    const add = s.referee.client.addGameMember(s.tableId, s.tomas.id).then(
      (result) => ({ added: result.accepted }),
      () => ({ added: false }),
    );
    // The add is waiting on the game service by now. The withdrawal must wait for it, not slip in between.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const withdraw = s.cara.client.removeFromRoster(s.tableId, entryId).then(
      () => ({ withdrawn: true }),
      () => ({ withdrawn: false }),
    );
    const [{ added }, { withdrawn }] = await Promise.all([add, withdraw]);
    expect(added !== withdrawn).toBe(true);
    const roster = (await s.cara.client.getTable(s.tableId)).roster;
    const game = await s.referee.client.getGame(s.tableId);
    const tomasEntry = roster.find((item) => item.name === 'Tomas');
    if (added) {
      // The character joined, so the roster still lists it, as a member.
      expect(partyNames(game)).toContain('Tomas');
      expect(tomasEntry?.member_id).not.toBeNull();
    } else {
      expect(partyNames(game)).not.toContain('Tomas');
      expect(tomasEntry).toBeUndefined();
    }
  });
});

describe('deleting a stored character during a game', () => {
  let s: Scene;

  beforeAll(async () => {
    s = await openScene();
  }, 120_000);

  afterAll(async () => {
    await s.server.close();
  });

  it('refuses while the character is in the party, and removes it from the roster once it only waits', async () => {
    const brenna = (await s.alice.client.getTable(s.tableId)).roster.find((item) => item.name === 'Brenna');
    await expect(s.alice.client.deleteCharacter(brenna?.character_id ?? '')).rejects.toMatchObject({
      code: 'game_active',
      message: expect.stringContaining('Brenna is in the party. Ask the referee to remove them.') as string,
    });
    // Nothing changed: the character, the roster entry, and the member are all still there.
    expect(
      (await s.alice.client.listCharacters()).items.some((item) => item.id === brenna?.character_id),
    ).toBe(true);
    expect(
      (await s.alice.client.getTable(s.tableId)).roster.find((item) => item.name === 'Brenna')?.member_id,
    ).toBe('character-0001');

    // A character that only waits is deleted, and its roster entry goes with it.
    await s.cara.client.addToRoster(s.tableId, s.tomas.id);
    await s.cara.client.deleteCharacter(s.tomas.id);
    expect((await s.referee.client.getTable(s.tableId)).roster.map((item) => item.name)).toEqual([
      'Brenna',
      'Wren',
    ]);
  });
});

describe('adding a character to a party of 20', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let tableId: string;

  beforeAll(async () => {
    server = await startServer();
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    tableId = (await createTable(referee, [alice])).id;
  }, 120_000);

  afterAll(async () => {
    await server.close();
  });

  it('says the party is full, in the referee terms, and changes nothing', async () => {
    // Twenty characters fill the roster and the party. Alice leaves, which frees her roster entries but leaves
    // her members in the game, so the roster has room for a twenty-first character that has no place to go.
    for (let index = 0; index < 20; index += 1) {
      const character = await createCharacter(alice, `Hero ${index + 1}`, 'fighter', 100 + index, tableId);
      await alice.client.addToRoster(tableId, character.id);
    }
    const started = await referee.client.startGame(tableId, { adventure_id: 'builtin-barrow', seed: 7 });
    expect(started.view.party).toHaveLength(20);
    await alice.client.leaveTable(tableId);
    const late = await createCharacter(referee, 'Latecomer', 'fighter', 200, tableId);
    await referee.client.addToRoster(tableId, late.id);
    await expect(referee.client.addGameMember(tableId, late.id)).rejects.toMatchObject({
      code: 'party_invalid',
      status: 422,
      message: expect.stringContaining(
        "The party is full, so Latecomer can't join. A member who died stays in the party until you remove them.",
      ) as string,
    });
    const after = await referee.client.getGame(tableId);
    expect(after.view.party).toHaveLength(20);
    expect(after.revision).toBe(started.revision);
  }, 120_000);
});
