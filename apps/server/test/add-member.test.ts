import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameState, StoredCharacter } from '@bxvtt/shared/protocol';
import { describeRejections } from '@bxvtt/shared/text';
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

/**
 * Adding one of the table's characters to a running game (#117). The referee's route puts a character from the
 * roster into the game through bxapi, gives the new member's seat to the character's owner, and tells the table.
 */
describe('adding a character to a running game', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let bob: TestUser;
  let cara: TestUser;
  let tableId: string;
  let inviteCode: string;
  let aliceWs: TestConnection;
  let caraWs: TestConnection;
  let refereeWs: TestConnection;
  let game: GameState;
  let tomas: StoredCharacter;

  beforeAll(async () => {
    server = await startServer();
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
    cara = await createUser(server, 'Cara');
    const table = await createTable(referee, [alice, bob, cara]);
    tableId = table.id;
    inviteCode = table.invite_code;
    await alice.client.addToRoster(tableId, (await createCharacter(alice, 'Brenna', 'fighter', 21)).id);
    await referee.client.addToRoster(tableId, (await createCharacter(referee, 'Wren', 'thief', 22)).id);
    aliceWs = await connect(server, alice, tableId);
    caraWs = await connect(server, cara, tableId);
    refereeWs = await connect(server, referee, tableId);
    game = await referee.client.startGame(tableId, { adventure_id: 'builtin-barrow', seed: 7 });
    // Cara joined with no character, and makes one while the game runs.
    tomas = await createCharacter(cara, 'Tomas', 'cleric', 23, tableId);
  });

  afterAll(async () => {
    aliceWs.close();
    caraWs.close();
    refereeWs.close();
    await server.close();
  });

  it('lets a player put a character on the roster during a game, and shows it waiting there', async () => {
    const detail = await cara.client.addToRoster(tableId, tomas.id);
    const byName = Object.fromEntries(detail.roster.map((entry) => [entry.name, entry.member_id]));
    expect(byName).toEqual({ Brenna: 'character-0001', Wren: 'character-0002', Tomas: null });
    await expect(cara.client.addToRoster(tableId, tomas.id)).rejects.toMatchObject({
      code: 'duplicate_character',
    });
    // The feed tells the table, in the player's name.
    const feed = await alice.client.getFeed(tableId);
    const offers = feed.entries.filter(
      (entry) => entry.kind === 'system' && entry.code === 'character_offered',
    );
    expect(offers).toEqual([
      expect.objectContaining({
        user_id: cara.id,
        visibility: 'everyone',
        params: { name: 'Tomas', class_id: 'cleric', level: 1 },
      }),
    ]);
  });

  it('refuses a player, a character that is not on the roster, and a stale revision', async () => {
    await expect(alice.client.addGameMember(tableId, tomas.id)).rejects.toMatchObject({
      code: 'referee_required',
    });
    const stranger = await createCharacter(bob, 'Odo', 'fighter', 24, tableId);
    await expect(referee.client.addGameMember(tableId, stranger.id)).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(referee.client.addGameMember(tableId, tomas.id, game.revision + 5)).rejects.toMatchObject({
      code: 'revision_conflict',
    });
    expect((await referee.client.getGame(tableId)).view.party.map((member) => member.name)).toEqual([
      'Brenna',
      'Wren',
    ]);
  });

  it('adds the character, seats it with its owner, and tells everyone at the table', async () => {
    const before = aliceWs.messages.length;
    const result = await referee.client.addGameMember(tableId, tomas.id, game.revision);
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
      { member_id: 'character-0001', name: 'Brenna', user_id: alice.id },
      { member_id: 'character-0002', name: 'Wren', user_id: referee.id },
      { member_id: memberId, name: 'Tomas', user_id: cara.id },
    ]);

    // Another player gets the player's copy: the new member, no referee state, and nothing from the referee view.
    const alicePush = await received(
      aliceWs,
      'game',
      (message) => (message.game?.view.party.length ?? 0) === 3,
    );
    expect(alicePush.game?.referee).toBeNull();
    expect(alicePush.game?.seats.find((seat) => seat.member_id === memberId)?.user_id).toBe(cara.id);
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
      ...alice.received,
    ];
    expect(findRefereeData(aliceReceived)).toEqual([]);

    // The table summary and the roster say the character is in the game, in the push and when read.
    const tablePush = await received(aliceWs, 'table', (message) =>
      message.table.roster.some((entry) => entry.name === 'Tomas' && entry.member_id === memberId),
    );
    expect(tablePush.table.phase).toBe('playing');
    const detail = await alice.client.getTable(tableId);
    expect(detail.roster.find((entry) => entry.name === 'Tomas')?.member_id).toBe(memberId);

    // Cara controls Tomas, and Alice doesn't.
    const caraGame = await received(
      caraWs,
      'game',
      (message) => (message.game?.view.party.length ?? 0) === 3,
    );
    expect(caraGame.game?.referee).toBeNull();
    const bought = await cara.client.sendCommand(tableId, {
      command_type: 'purchase_equipment',
      character_id: memberId,
      item_ids: ['torch'],
    });
    expect(bought.accepted).toBe(true);
    await expect(
      alice.client.sendCommand(tableId, {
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
  });

  it('refuses a character that is already in the game, and leaves the game as it was', async () => {
    const before = await referee.client.getGame(tableId);
    await expect(referee.client.addGameMember(tableId, tomas.id)).rejects.toMatchObject({
      code: 'duplicate_character',
      status: 409,
      message: expect.stringContaining('Tomas is already in the party.') as string,
    });
    const after = await referee.client.getGame(tableId);
    expect(after.revision).toBe(before.revision);
    expect(after.view.party).toHaveLength(3);
  });

  it('lets a referee add a character again after its member was removed', async () => {
    const removed = await referee.client.sendCommand(tableId, {
      command_type: 'remove_member',
      character_id: 'character-0003',
    });
    expect(removed.accepted).toBe(true);
    expect(removed.game.seats.map((seat) => seat.member_id)).toEqual(['character-0001', 'character-0002']);
    // Nothing in the game stands behind the character now, so a referee can bring it back.
    const again = await referee.client.addGameMember(tableId, tomas.id);
    expect(again.accepted).toBe(true);
    const newest = again.game.view.party[again.game.view.party.length - 1];
    expect(newest?.name).toBe('Tomas');
    expect(again.game.seats.find((seat) => seat.member_id === newest?.id)?.user_id).toBe(cara.id);
  });

  it('keeps a character in the party on the roster, and lets its owner withdraw or a referee decline a waiting one', async () => {
    const detail = await alice.client.getTable(tableId);
    const inGame = detail.roster.find((entry) => entry.name === 'Brenna');
    expect(inGame?.member_id).not.toBeNull();
    await expect(alice.client.removeFromRoster(tableId, inGame?.id ?? '')).rejects.toMatchObject({
      code: 'game_active',
      message: expect.stringContaining('Brenna is in the party. Ask the referee to remove them.') as string,
    });

    const waiting = await createCharacter(alice, 'Pip', 'fighter', 25, tableId);
    const added = await alice.client.addToRoster(tableId, waiting.id);
    const pip = added.roster.find((item) => item.name === 'Pip');
    expect(pip?.member_id).toBeNull();
    // Another player can't take the offer back.
    await expect(bob.client.removeFromRoster(tableId, pip?.id ?? '')).rejects.toMatchObject({
      code: 'forbidden',
    });
    const withdrawn = await alice.client.removeFromRoster(tableId, pip?.id ?? '');
    expect(withdrawn.roster.some((item) => item.name === 'Pip')).toBe(false);

    const quin = await createCharacter(alice, 'Quin', 'fighter', 27, tableId);
    const offered = await alice.client.addToRoster(tableId, quin.id);
    const declined = await referee.client.removeFromRoster(
      tableId,
      offered.roster.find((item) => item.name === 'Quin')?.id ?? '',
    );
    expect(declined.roster.some((item) => item.name === 'Quin')).toBe(false);
    // The character is still Alice's.
    expect((await alice.client.listCharacters()).items.some((item) => item.id === quin.id)).toBe(true);

    const feed = await bob.client.getFeed(tableId);
    const notices = feed.entries
      .filter((entry) => entry.kind === 'system' && entry.params.name !== 'Tomas')
      .map((entry) => (entry.kind === 'system' ? [entry.code, entry.user_id, entry.params.name] : []))
      .filter((row) => String(row[0]).startsWith('character_'));
    expect(notices).toEqual([
      ['character_offered', alice.id, 'Pip'],
      ['character_withdrawn', alice.id, 'Pip'],
      ['character_offered', alice.id, 'Quin'],
      ['character_declined', referee.id, 'Quin'],
    ]);
  });

  it('seats the owner, and leaves the seat empty when the owner leaves later', async () => {
    const dana = await createUser(server, 'Dana');
    await dana.client.joinTable(inviteCode);
    const rhys = await createCharacter(dana, 'Rhys', 'fighter', 26, tableId);
    await dana.client.addToRoster(tableId, rhys.id);
    const result = await referee.client.addGameMember(tableId, rhys.id);
    expect(result.accepted).toBe(true);
    const seat = result.game.seats.find((item) => item.name === 'Rhys');
    expect(seat?.user_id).toBe(dana.id);
    // When Dana leaves, the seat stays and is empty.
    await dana.client.leaveTable(tableId);
    const state = await referee.client.getGame(tableId);
    expect(state.seats.find((item) => item.name === 'Rhys')?.user_id).toBeNull();
  });

  it('still knows which characters are in the game after a saved game is restored', async () => {
    const save = await referee.client.createSave(tableId, 'Before the restore');
    const restored = await referee.client.restoreSave(tableId, save.id);
    expect(restored.seats.find((seat) => seat.name === 'Tomas')?.user_id).toBe(cara.id);
    await expect(referee.client.addGameMember(tableId, tomas.id)).rejects.toMatchObject({
      code: 'duplicate_character',
    });
    const detail = await referee.client.getTable(tableId);
    expect(detail.roster.find((entry) => entry.name === 'Tomas')?.member_id).toMatch(/^character-\d{4}$/);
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
