import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BxvttProblemError } from '@bxvtt/shared/client';
import { settingsFileOf } from '@bxvtt/shared/protocol';
import type { ServerMessage, TableDetail } from '@bxvtt/shared/protocol';
import { BxapiProblem } from '../src/bxapi';
import { ApiError } from '../src/errors';
import type { TestServer, TestUser } from './helpers';
import { connect, createCharacter, createTable, createUser, startServer, waitFor } from './helpers';

const BARROW = 'builtin-barrow';

/** Runs a request that the server must refuse, and returns the problem. */
async function refused(request: Promise<unknown>): Promise<BxvttProblemError['problem']> {
  try {
    await request;
  } catch (error) {
    if (error instanceof BxvttProblemError) return error.problem;
    throw error;
  }
  throw new Error('The server accepted a request that it should have refused.');
}

const createGame = (user: TestUser) => user.client.createTable({ kind: 'no_referee', adventure_id: BARROW });

describe('a game with no referee', () => {
  let server: TestServer;
  let alice: TestUser;
  let bob: TestUser;

  beforeAll(async () => {
    server = await startServer({ throwOnRefereeData: false });
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await server.close();
  });

  it('has the name of its adventure, and its creator is a player with the invite code', async () => {
    const created = await createGame(alice);
    expect(created).toMatchObject({
      kind: 'no_referee',
      adventure_id: BARROW,
      phase: 'lobby',
      members: [{ user_id: alice.id, role: 'player' }],
      created_by: alice.id,
    });
    const table = await createTable(alice, []);
    const barrow = (await alice.client.listAdventures(table.id)).items.find((each) => each.id === BARROW);
    expect(created.name).toBe(barrow?.info.name);
    // Every member may bring someone in, so a friend who joins receives the code too.
    const joined = await bob.client.joinTable(created.invite_code);
    expect(joined).toMatchObject({ kind: 'no_referee', invite_code: created.invite_code });
    const listed = (await bob.client.listTables()).items.find((each) => each.id === created.id);
    expect(listed).toMatchObject({ kind: 'no_referee', role: 'player' });
  });

  it('leaves a refereed table as it was', async () => {
    const table = await createTable(alice, [bob]);
    expect(table).toMatchObject({ kind: 'refereed', adventure_id: null });
    expect(table.members.map((member) => member.role)).toEqual(['referee', 'player']);
    expect(await bob.client.getTable(table.id)).not.toHaveProperty('invite_code');
    expect((await alice.client.createTable({ kind: 'refereed', name: 'Named' })).name).toBe('Named');
  });

  it('refuses an adventure that is not one of the server’s own', async () => {
    const table = await createTable(alice, []);
    server.server.ctx.db.run(
      "INSERT INTO adventures (id, table_id, info_json, uploaded_by, uploaded_at) VALUES ('adv_mine', ?, ?, ?, 'now')",
      table.id,
      JSON.stringify({ id: 'adv_mine', name: 'Mine', dungeons: [] }),
      alice.id,
    );
    for (const adventure_id of ['adv_mine', 'sample:none', '']) {
      const problem = await refused(alice.client.createTable({ kind: 'no_referee', adventure_id }));
      expect(problem.code).toBe(adventure_id === '' ? 'validation_error' : 'not_found');
    }
    // The name comes from the adventure, so a request can't choose one.
    const named = { kind: 'no_referee', adventure_id: BARROW, name: 'Mine' } as never;
    expect((await refused(alice.client.createTable(named))).code).toBe('validation_error');
  });

  it('has the settings that need no referee, whatever its creator’s default or its row says', async () => {
    const table = await createTable(bob, []);
    await bob.client.updateTable(table.id, {
      settings: {
        party_control: 'caller',
        auto_resolve: false,
        autosave: false,
        ability_score_rerolls: 2,
        ruleset: { companion_control: 'referee', combat_mode: 'tactical' },
      },
    });
    await bob.client.setTableDefaults(settingsFileOf((await bob.client.getTable(table.id)).settings));
    const game = await createGame(bob);
    const forced = {
      party_control: 'anyone',
      auto_resolve: true,
      autosave: true,
      caller_user_id: null,
      ruleset: { companion_control: 'player' },
    };
    expect(game.settings).toMatchObject({
      ...forced,
      // The rest of the default applies.
      ability_score_rerolls: 2,
      ruleset: { companion_control: 'player', combat_mode: 'tactical' },
    });
    server.server.ctx.db.run(
      "UPDATE tables SET party_control = 'caller', auto_resolve = 0, autosave = 0, caller_user_id = ? WHERE id = ?",
      bob.id,
      game.id,
    );
    expect((await bob.client.getTable(game.id)).settings).toMatchObject(forced);
    // The kind of game says whether the engine's game has a referee, whatever a row or a file says.
    for (const [id, stored, referee] of [
      [game.id, 'present', 'absent'],
      [table.id, 'absent', 'present'],
    ] as const) {
      server.server.ctx.db.run(
        "UPDATE tables SET ruleset_json = json_set(ruleset_json, '$.referee', ?) WHERE id = ?",
        stored,
        id,
      );
      expect((await bob.client.getTable(id)).settings.ruleset.referee).toBe(referee);
    }
    const change = bob.client.updateTable(game.id, { settings: { auto_resolve: false } });
    expect((await refused(change)).code).toBe('referee_required');
    await bob.client.clearTableDefaults();
  });

  it('never has a referee, whatever its rows say', async () => {
    const { db, tables } = server.server.ctx;
    const game = await createGame(alice);
    await bob.client.joinTable(game.invite_code);
    expect(() =>
      db.run("UPDATE members SET role = 'referee' WHERE table_id = ? AND user_id = ?", game.id, alice.id),
    ).toThrow(/no referee/);
    expect((await refused(alice.client.setMemberRole(game.id, bob.id, 'referee'))).code).toBe(
      'referee_required',
    );
    // The role stays `player` even in a database that lost its triggers.
    db.run('DROP TRIGGER members_update_no_referee');
    db.run("UPDATE members SET role = 'referee' WHERE table_id = ? AND user_id = ?", game.id, alice.id);
    expect(tables.roleOf(game.id, alice.id)).toBe('player');
    expect((await alice.client.listTables()).items.find((each) => each.id === game.id)?.role).toBe('player');
  });

  it('starts only on its own adventure, with no caller, and with no seed unless the server allows it', async () => {
    const { ctx } = server.server;
    const game = await createGame(alice);
    const user = await alice.client.me();
    const character = await createCharacter(alice, 'Wren', 'fighter', 21, game.id);
    await alice.client.addToRoster(game.id, character.id);
    const start = (request: { adventure_id: string; seed?: number }) =>
      ctx.game.start(game.id, user, { ...request, game_number: 0 });
    await expect(start({ adventure_id: 'builtin-other' })).rejects.toMatchObject({ code: 'not_found' });
    ctx.config.allowGameSeeds = false;
    try {
      await expect(start({ adventure_id: BARROW, seed: 5 })).rejects.toMatchObject({
        code: 'validation_error',
      });
      expect((await start({ adventure_id: BARROW })).referee).toBeNull();
    } finally {
      ctx.config.allowGameSeeds = true;
    }
    expect((await alice.client.getTable(game.id)).settings.caller_user_id).toBeNull();
    // The server keeps no referee's copy of what happened.
    await alice.client.sendCommand(game.id, { command_type: 'enter_dungeon', dungeon_id: 'barrow' });
    expect(
      ctx.db.get(
        "SELECT count(*) AS n, count(referee_json) AS copies FROM feed WHERE table_id = ? AND kind = 'game'",
        game.id,
      ),
    ).toEqual({ n: 1, copies: 0 });
  });

  it('starts two abreast without a word in the feed, and a table with a referee as the space allows', async () => {
    const party = async (tableId: string, names: readonly string[]) => {
      for (const [index, name] of names.entries())
        await alice.client.addToRoster(
          tableId,
          (await createCharacter(alice, name, 'fighter', 21 + index)).id,
        );
    };
    const names = ['Wren', 'Odo', 'Tamsin'];
    const game = await createGame(alice);
    await party(game.id, names);
    const ws = await connect(server, alice, game.id);
    const started = await alice.client.startGame(game.id, { adventure_id: BARROW, seed: 7 });
    expect(started.view).toMatchObject({ party_columns: 2, rank_width: 2 });
    // Nobody receives the game as it was before the width.
    await waitFor(() => ws.messages.some((message) => message.type === 'game' && message.game !== null));
    const widths = ws.messages.flatMap((message) =>
      message.type === 'game' && message.game !== null ? [message.game.view.party_columns] : [],
    );
    expect(new Set(widths)).toEqual(new Set([2]));
    ws.close();
    const { entries } = await alice.client.getFeed(game.id);
    expect(entries.map((entry) => (entry.kind === 'system' ? entry.code : entry.kind))).toEqual(
      expect.arrayContaining(['game_started']),
    );
    expect(entries.filter((entry) => entry.kind === 'game')).toEqual([]);

    const table = await createTable(alice, []);
    await party(table.id, names);
    const refereed = await alice.client.startGame(table.id, { adventure_id: BARROW, seed: 7 });
    expect(refereed.view.party_columns).toBeNull();
  });

  it('goes two abreast without a word when a person alone hires a retainer', async () => {
    /** Starts with Wren alone, sends what `first` says, and hires a retainer. */
    const grow = async (first: (Record<string, unknown> & { command_type: string }) | null) => {
      const game = await createGame(alice);
      await alice.client.addToRoster(game.id, (await createCharacter(alice, 'Wren', 'fighter', 21)).id);
      const ws = await connect(server, alice, game.id);
      let { view } = await alice.client.startGame(game.id, { adventure_id: BARROW, seed: 7 });
      expect(view.party_columns).toBeNull();
      const send = async (command: Record<string, unknown> & { command_type: string }) => {
        const result = await alice.client.sendCommand(game.id, command);
        expect(result.rejections).toEqual([]);
        ({ view } = result.game);
        return result;
      };
      if (first !== null) await send(first);
      await send({ command_type: 'seek_retainers' });
      for (const { id } of view.town_applicants) {
        const { game: after, revision } = await send({
          command_type: 'offer_retainer',
          character_id: view.party[0]?.id ?? '',
          applicant_id: id,
          wage_cp_per_day: 100,
          treasure_share_pct: 50,
        });
        if (after.view.party.length === 1) continue;
        // Nobody receives the grown party without the width, and the next command follows on from it.
        await waitFor(() =>
          ws.messages.some((each) => each.type === 'game' && each.game?.revision === revision),
        );
        const widths = ws.messages.flatMap((each) =>
          each.type === 'game' && each.game !== null && each.game.view.party.length > 1
            ? [each.game.view.party_columns]
            : [],
        );
        expect(new Set(widths)).toEqual(new Set([after.view.party_columns]));
        await alice.client.sendCommand(game.id, { command_type: 'rest', kind: 'night' }, revision);
        ws.close();
        const { entries } = await alice.client.getFeed(game.id);
        const commands = entries.flatMap((entry) => (entry.kind === 'game' ? [entry.command_type] : []));
        return { width: after.view.party_columns, commands };
      }
      throw new Error('Nobody took the offer.');
    };
    const grown = await grow(null);
    expect(grown.width).toBe(2);
    expect(grown.commands).toContain('offer_retainer');
    expect(grown.commands).not.toContain('set_party_columns');
    // A width that the person chose stays.
    expect((await grow({ command_type: 'set_party_columns', columns: 1 })).width).toBe(1);
  });

  it('starts all the same when the game service refuses the width or fails', async () => {
    const { ctx } = server.server;
    const begin = async (names: readonly string[]) => {
      const game = await createGame(alice);
      for (const name of names)
        await alice.client.addToRoster(game.id, (await createCharacter(alice, name, 'fighter', 21)).id);
      return alice.client.startGame(game.id, { adventure_id: BARROW, seed: 7 });
    };
    // bxapi takes no width above the number of members.
    const refused = vi.spyOn(ctx.log, 'info');
    expect((await begin(['Wren'])).view.party_columns).toBeNull();
    expect(refused.mock.calls.map(([, message]) => message)).toContain(
      'bxapi refused the starting marching width',
    );
    const { request } = ctx.bxapi;
    vi.spyOn(ctx.bxapi, 'request').mockImplementation((method, path, options) =>
      path.endsWith('/commands') && method === 'POST'
        ? Promise.reject(new BxapiProblem(500, { code: 'internal_error', detail: '', status: 500 }, null))
        : request.call(ctx.bxapi, method, path, options),
    );
    const failed = vi.spyOn(ctx.log, 'warn');
    expect((await begin(['Wren', 'Odo'])).view.party_columns).toBeNull();
    expect(failed.mock.calls.map(([, message]) => message)).toContain(
      'could not set the starting marching width',
    );
  });

  it('never passes on what the game service says about the adventure when a start fails', async () => {
    const { ctx } = server.server;
    const game = await createGame(alice);
    const user = await alice.client.me();
    const character = await createCharacter(alice, 'Wren', 'fighter', 21, game.id);
    await alice.client.addToRoster(game.id, character.id);
    const failWith = (detail: string) => {
      const error = new BxapiProblem(422, { code: 'content_invalid', detail, status: 422 }, null);
      vi.spyOn(ctx.bxapi, 'post').mockRejectedValueOnce(error);
      return ctx.game
        .start(game.id, user, { adventure_id: BARROW, game_number: 0 })
        .catch((thrown: unknown) => thrown);
    };
    // The first line quotes a word that also starts the messages about a character.
    const refusal = await failWith("adventure validation failed: the vault's trap affects 'party'");
    expect(refusal).toMatchObject({ code: 'content_invalid' });
    expect((refusal as ApiError).message).not.toContain('vault');
    // A message about a character still reaches the player.
    const own = await failWith('character document payload failed validation');
    expect((own as ApiError).message).toContain('character document');
  });

  it('leaves the game service’s own message out of every refusal', async () => {
    const { tables } = server.server.ctx;
    const game = await createGame(alice);
    const table = await createTable(alice, []);
    vi.spyOn(tables, 'detail').mockImplementation(() => {
      throw new ApiError('content_invalid', 'No.', { engine_detail: 'The vault has no door.', kept: true });
    });
    const problem = await refused(alice.client.getTable(game.id));
    expect(problem).toMatchObject({ code: 'content_invalid', detail: 'No.', kept: true });
    expect(problem).not.toHaveProperty('engine_detail');
    // A referee still reads it.
    expect(await refused(alice.client.getTable(table.id))).toHaveProperty('engine_detail');
  });

  it('sends nothing when a response or a frame holds referee data', async () => {
    const { ctx } = server.server;
    const game = await createGame(alice);
    const table = await createTable(alice, []);
    const secret = { referee: { gold: 'under the altar' } };

    const ws = await connect(server, alice, game.id);
    const refereeWs = await connect(server, alice, table.id);
    const poisoned = { type: 'game', game: secret } as unknown as ServerMessage;
    const holdsSecret = (messages: ServerMessage[]) => JSON.stringify(messages).includes('altar');
    for (const id of [game.id, table.id]) {
      ctx.hub.broadcast(id, poisoned);
      ctx.hub.broadcast(id, { type: 'game', game: null });
    }
    await waitFor(() => refereeWs.messages.some((message) => message.type === 'game'));
    await waitFor(() => ws.messages.some((message) => message.type === 'game'));
    expect(holdsSecret(refereeWs.messages)).toBe(true);
    expect(holdsSecret(ws.messages)).toBe(false);

    const { detail } = ctx.tables;
    vi.spyOn(ctx.tables, 'detail').mockImplementation(
      (...args) => ({ ...detail.apply(ctx.tables, args), ...secret }) as unknown as TableDetail,
    );
    // A snapshot carries the table's description. The connection gets an error in its place, and closes.
    ws.connection.resync();
    await waitFor(() => ws.messages.some((message) => message.type === 'error'));
    expect(holdsSecret(ws.messages)).toBe(false);
    ws.close();
    refereeWs.close();

    alice.received.length = 0;
    expect((await refused(alice.client.getTable(game.id))).code).toBe('internal_error');
    expect(alice.received.join()).not.toContain('altar');
    expect(await alice.client.getTable(table.id)).toMatchObject(secret);

    // A handler that serializes its own response is checked too.
    vi.spyOn(ctx.tables, 'detailFor').mockImplementation(
      () => JSON.stringify(secret) as unknown as TableDetail,
    );
    alice.received.length = 0;
    expect((await refused(alice.client.getTable(game.id))).code).toBe('internal_error');
    expect(alice.received.join()).not.toContain('altar');
  });
});

describe('who may create a game with no referee', () => {
  it('asks for the host key', async () => {
    const server = await startServer({ hostKey: 'open sesame' });
    try {
      const alice = await createUser(server, 'Alice');
      expect((await refused(createGame(alice))).code).toBe('host_key_required');
      const body = { kind: 'no_referee', adventure_id: BARROW, host_key: 'open sesame' } as const;
      expect((await alice.client.createTable(body)).kind).toBe('no_referee');
    } finally {
      await server.close();
    }
  });

  it('counts games and refereed tables toward one limit, until their creator leaves', async () => {
    const server = await startServer({ quotas: { tablesPerUser: 2 } });
    try {
      const alice = await createUser(server, 'Alice');
      const bob = await createUser(server, 'Bob');
      const game = await createGame(alice);
      await bob.client.joinTable(game.invite_code);
      await createTable(alice, []);
      expect((await refused(createGame(alice))).code).toBe('forbidden');
      expect((await refused(alice.client.createTable({ name: 'Third' }))).code).toBe('forbidden');
      await alice.client.leaveTable(game.id);
      expect((await createGame(alice)).kind).toBe('no_referee');
    } finally {
      await server.close();
    }
  });
});
