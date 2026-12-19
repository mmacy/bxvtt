import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FeedEntry, GameState } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import { connect, createCharacter, createTable, createUser, startServer, waitFor } from './helpers';

/**
 * The caller keeps the role in town. When the party sets out and the caller owns no living member, the role goes to
 * the player who owns the first living member in marching order, or to nobody (mmacy/bxvtt#265).
 */
describe('handing the caller role on when the party sets out', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let bob: TestUser;
  let cara: TestUser;

  /** The ID of the member with a name. */
  const memberId = (state: GameState, name: string) =>
    state.view.party.find((member) => member.name === name)?.id ?? '';

  /** The feed entries after `seq`, as a user reads them. */
  const feedAfter = async (user: TestUser, tableId: string, seq: number): Promise<FeedEntry[]> =>
    (await user.client.getFeed(tableId)).entries.filter((entry) => entry.seq > seq);

  const callerNotices = (entries: FeedEntry[]) =>
    entries.filter((entry) => entry.kind === 'system' && entry.code === 'caller_changed');

  /**
   * Creates a table with the three players, puts each named character on the roster in order for its owner, starts
   * a game in town, and makes `caller` the caller. Returns the newest feed entry's `seq` too.
   */
  const setUp = async (roster: Array<[TestUser, string, number]>, caller: TestUser) => {
    const tableId = (await createTable(referee, [alice, bob, cara])).id;
    for (const [owner, name, seed] of roster)
      await owner.client.addToRoster(
        tableId,
        (await createCharacter(owner, name, 'fighter', seed, tableId)).id,
      );
    let state = await referee.client.startGame(tableId, { adventure_id: 'builtin-barrow', seed: 7 });
    expect(state.mode).toBe('town');
    await referee.client.updateTable(tableId, { settings: { caller_user_id: caller.id } });
    state = await referee.client.getGame(tableId);
    expect(state.caller_user_id).toBe(caller.id);
    // The newest entry so far, after the referee's change of caller.
    const seq = (await referee.client.getFeed(tableId)).entries.at(-1)?.seq ?? 0;
    return { tableId, state, seq };
  };

  const kill = async (tableId: string, character_id: string) => {
    const result = await referee.client.sendCommand(tableId, {
      command_type: 'damage_member',
      character_id,
      amount: 1000,
    } as never);
    expect(result.rejections).toEqual([]);
  };

  beforeAll(async () => {
    server = await startServer();
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
    cara = await createUser(server, 'Cara');
  }, 60_000);

  afterAll(async () => {
    await server.close();
  });

  it("keeps the caller in town, then gives the role to the first living member's player, passing a referee's", async () => {
    const { tableId, state, seq } = await setUp(
      [
        [referee, 'Wren', 22],
        [alice, 'Brenna', 21],
        [bob, 'Odo', 24],
        [cara, 'Cato', 25],
      ],
      alice,
    );
    // Alice retires her only character in town and stays the caller, because she may add another.
    const retired = await alice.client.removeGameMember(
      tableId,
      memberId(state, 'Brenna'),
      null,
      state.revision,
    );
    expect(retired.accepted).toBe(true);
    expect(retired.game.caller_user_id).toBe(alice.id);
    await kill(tableId, memberId(retired.game, 'Odo'));
    expect((await referee.client.getTable(tableId)).settings.caller_user_id).toBe(alice.id);

    const bobWs = await connect(server, bob, tableId);
    try {
      // Alice is still the caller, so she can set out. Wren is the referee's and Odo is dead, so the role goes to
      // Cara, who owns Cato.
      const result = await alice.client.sendCommand(tableId, {
        command_type: 'enter_dungeon',
        dungeon_id: 'barrow',
      } as never);
      expect(result.rejections).toEqual([]);
      expect(result.game.mode).not.toBe('town');
      expect(result.game.caller_user_id).toBe(cara.id);
      // Every member's table and game state name the new caller.
      await waitFor(() =>
        bobWs.messages.some(
          (message) => message.type === 'table' && message.table.settings.caller_user_id === cara.id,
        ),
      );
      await waitFor(() =>
        bobWs.messages.some((message) => message.type === 'game' && message.game?.caller_user_id === cara.id),
      );
    } finally {
      bobWs.close();
    }
    expect((await cara.client.getTable(tableId)).settings.caller_user_id).toBe(cara.id);

    // The feed records the change after the command that set out, made by nobody at the table.
    const entries = await feedAfter(bob, tableId, seq);
    const notices = callerNotices(entries);
    expect(notices).toEqual([expect.objectContaining({ user_id: null, params: { user_id: cara.id } })]);
    const setOut = entries.findIndex(
      (entry) => entry.kind === 'game' && entry.command_type === 'enter_dungeon',
    );
    expect(setOut).toBeGreaterThanOrEqual(0);
    expect(entries.indexOf(notices[0] as FeedEntry)).toBeGreaterThan(setOut);
  }, 120_000);

  it('clears the caller when no player owns a living member', async () => {
    const { tableId, state, seq } = await setUp(
      [
        [referee, 'Wren', 22],
        [alice, 'Brenna', 21],
      ],
      bob,
    );
    await kill(tableId, memberId(state, 'Brenna'));
    const result = await referee.client.sendCommand(tableId, {
      command_type: 'enter_dungeon',
      dungeon_id: 'barrow',
    } as never);
    expect(result.rejections).toEqual([]);
    expect(result.game.caller_user_id).toBeNull();
    expect(callerNotices(await feedAfter(alice, tableId, seq))).toEqual([
      expect.objectContaining({ user_id: null, params: { user_id: null } }),
    ]);
  }, 120_000);

  it('leaves a referee who is the caller alone, with no living member of their own', async () => {
    const { tableId, state, seq } = await setUp(
      [
        [referee, 'Wren', 22],
        [alice, 'Brenna', 21],
      ],
      referee,
    );
    await kill(tableId, memberId(state, 'Wren'));
    const result = await referee.client.sendCommand(tableId, {
      command_type: 'enter_dungeon',
      dungeon_id: 'barrow',
    } as never);
    expect(result.rejections).toEqual([]);
    expect(result.game.mode).not.toBe('town');
    expect(result.game.caller_user_id).toBe(referee.id);
    expect(callerNotices(await feedAfter(alice, tableId, seq))).toEqual([]);
  }, 120_000);

  it('gives the role to the player of the first living member in marching order, not on the roster', async () => {
    const { tableId, state, seq } = await setUp(
      [
        [alice, 'Brenna', 21],
        [bob, 'Odo', 24],
        [cara, 'Cato', 25],
      ],
      alice,
    );
    const retired = await alice.client.removeGameMember(
      tableId,
      memberId(state, 'Brenna'),
      null,
      state.revision,
    );
    expect(retired.accepted).toBe(true);
    // Cato, Cara's, now leads the marching order, ahead of Odo, Bob's, who is first on the roster.
    const order = [memberId(retired.game, 'Cato'), memberId(retired.game, 'Odo')];
    const reordered = await referee.client.sendCommand(tableId, {
      command_type: 'reorder_party',
      order,
    } as never);
    expect(reordered.rejections).toEqual([]);
    expect(reordered.game.view.party.map((member) => member.name)).toEqual(['Cato', 'Odo']);
    const result = await alice.client.sendCommand(tableId, {
      command_type: 'enter_dungeon',
      dungeon_id: 'barrow',
    } as never);
    expect(result.rejections).toEqual([]);
    expect(result.game.caller_user_id).toBe(cara.id);
    expect(callerNotices(await feedAfter(bob, tableId, seq))).toEqual([
      expect.objectContaining({ user_id: null, params: { user_id: cara.id } }),
    ]);
  }, 120_000);

  it('leaves a caller who owns a living member alone', async () => {
    const { tableId, seq } = await setUp(
      [
        [alice, 'Brenna', 21],
        [bob, 'Odo', 24],
      ],
      bob,
    );
    const result = await bob.client.sendCommand(tableId, {
      command_type: 'enter_dungeon',
      dungeon_id: 'barrow',
    } as never);
    expect(result.rejections).toEqual([]);
    expect(result.game.caller_user_id).toBe(bob.id);
    expect(callerNotices(await feedAfter(alice, tableId, seq))).toEqual([]);
  }, 120_000);
});
