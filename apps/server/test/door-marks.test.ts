import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DoorMark, GameState } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import {
  connect,
  createCharacter,
  createTable,
  createUser,
  startServer,
  viewHere,
  waitFor,
  commandFor,
} from './helpers';

const ADVENTURE = 'sample:cellar';
const WREN = 'character-0001';

/**
 * A cellar of two cells in a row, with a room behind each: a stuck door leads south from the first cell and a locked
 * door from the second. A secret door that is stuck leads east from the second.
 */
async function cellar(): Promise<string> {
  const base = JSON.parse(
    await readFile(new URL('fixtures/bundled-rules.adventure.json', import.meta.url), 'utf8'),
  ) as { payload: Record<string, unknown> };
  const door = (spec: object) => ({ kind: 'door', door: { kind: 'normal', ...spec } });
  const level = {
    number: 1,
    width: 3,
    height: 2,
    light: 'daylight',
    entrance: [0, 0],
    edges: {
      '1,0:west': { kind: 'open', door: null },
      '0,1:north': door({ stuck: true }),
      '1,1:north': door({ locked: true }),
      '2,0:west': door({ kind: 'secret', stuck: true }),
    },
    areas: [],
  };
  const dungeons = [{ id: 'cellar', name: 'The cellar', levels: [level] }];
  return JSON.stringify({ ...base, payload: { ...base.payload, name: 'The Cellar', dungeons } });
}

const STUCK: DoorMark = { dungeon_id: 'cellar', level_number: 1, edge: '0,1:north', mark: 'stuck' };
const LOCKED: DoorMark = { dungeon_id: 'cellar', level_number: 1, edge: '1,1:north', mark: 'locked' };

describe('the marks on doors that would not open', () => {
  let server: TestServer;
  let alice: TestUser;
  let bob: TestUser;

  beforeAll(async () => {
    server = await startServer({}, { 'cellar.json': await cellar() });
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
  }, 60_000);

  afterAll(async () => {
    await server.close();
  }, 60_000);

  const marksOf = async (user: TestUser, id: string) => (await user.client.getGame(id)).door_marks;
  /** Sends a command, and returns whether bxapi accepted it with the game after it. */
  const send = async (
    id: string,
    command: Record<string, unknown>,
  ): Promise<{ accepted: boolean; game: GameState }> => alice.client.sendCommand(id, command as never);
  const open = (id: string, direction: string) => send(id, { command_type: 'open_door', direction });
  const step = async (id: string, direction: string): Promise<void> => {
    expect((await send(id, { command_type: 'move_party', direction })).accepted).toBe(true);
  };
  /** Changes a door as only the engine's referee command does. */
  const setDoor = async (id: string, change: Record<string, unknown>, x = 0): Promise<void> => {
    const place = { dungeon_id: 'cellar', level_number: 1, x, y: 0, direction: 'south' };
    const command = { command_type: 'set_door_state', ...place, ...change } as never;
    const user = await alice.client.me();
    const result = await server.server.ctx.game.command(
      id,
      user,
      'referee',
      commandFor(server, id, command),
      'req_door',
    );
    expect(result.rejections).toEqual([]);
  };
  const begin = async (refereed = false): Promise<string> => {
    const { id, invite_code } = refereed
      ? await createTable(alice, [])
      : await alice.client.createTable({ kind: 'no_referee', adventure_id: ADVENTURE });
    await bob.client.joinTable(invite_code ?? '');
    const wren = await createCharacter(alice, 'Wren', 'fighter', 21, id);
    await alice.client.addToRoster(id, wren.id);
    await alice.client.startGame(id, { adventure_id: ADVENTURE, seed: 1 });
    expect((await send(id, { command_type: 'enter_dungeon', dungeon_id: 'cellar' })).accepted).toBe(true);
    return id;
  };

  it('reach everyone in the game on discovery, and stay after the server starts again', async () => {
    const id = await begin();
    const bobs = await connect(server, bob, id);
    expect(await marksOf(bob, id)).toEqual([]);
    const discovery = await open(id, 'south');
    expect(discovery.accepted).toBe(true);
    expect(discovery.game.door_marks).toEqual([STUCK]);
    expect(viewHere(discovery.game)?.level.edges[STUCK.edge]).toMatchObject({
      door_open: false,
      door_stuck: true,
    });
    const heard = () => bobs.messages.findLast((message) => message.type === 'game')?.game?.door_marks;
    await waitFor(() => heard()?.length === 1);
    expect(heard()).toEqual([STUCK]);
    // A second try tells the party nothing new.
    const before = bobs.messages.filter((message) => message.type === 'game').length;
    expect((await open(id, 'south')).accepted).toBe(false);
    await step(id, 'east');
    const lock = await open(id, 'south');
    expect(lock.accepted).toBe(true);
    expect(lock.game.door_marks).toEqual([STUCK, LOCKED]);
    await waitFor(() => heard()?.length === 2);
    expect(bobs.messages.filter((message) => message.type === 'game')).toHaveLength(before + 2);
    // The game as the server reads it from bxapi and its database.
    server.server.ctx.game['live'].delete(id);
    expect(await marksOf(bob, id)).toEqual([STUCK, LOCKED]);
    bobs.close();
  });

  it('come from no other refusal, and give away no secret door', async () => {
    const id = await begin();
    // A wall, a door that the players' view shows as a wall, and a step into a door.
    for (const direction of ['north', 'west']) expect((await open(id, direction)).accepted).toBe(false);
    expect((await send(id, { command_type: 'move_party', direction: 'south' })).accepted).toBe(false);
    await step(id, 'east');
    const secret = await open(id, 'east');
    expect(secret.accepted).toBe(false);
    expect(viewHere(secret.game)?.level.edges['2,0:west']?.kind).toBe('wall');
    expect(secret.game.door_marks).toEqual([]);
  });

  it('come off a door that opens', async () => {
    const id = await begin();
    await open(id, 'south');
    // The party forces it open, which can take some tries.
    const force = { command_type: 'force_door', direction: 'south', character_id: WREN };
    for (let tries = 0; tries < 60; tries += 1) {
      const { game } = await send(id, force);
      if (viewHere(game)?.level.edges['0,1:north']?.door_open === true) break;
      // A try that fails is an event and no refusal, and the door keeps its mark.
      expect(game.door_marks).toEqual([STUCK]);
    }
    expect(await marksOf(alice, id)).toEqual([]);
  });

  it('come off a door that something else opens', async () => {
    const id = await begin();
    await step(id, 'east');
    await open(id, 'south');
    await setDoor(id, { open: true }, 1);
    expect(await marksOf(alice, id)).toEqual([]);
  });

  it('go back with a restore to the ones that the save was made with', async () => {
    const id = await begin();
    await open(id, 'south');
    const save = await alice.client.createSave(id, 'Before the second door');
    await step(id, 'east');
    await open(id, 'south');
    await setDoor(id, { open: true });
    expect(await marksOf(alice, id)).toEqual([LOCKED]);
    // With nobody else here, the server restores at once.
    await bob.client.leaveTable(id);
    const { game } = await alice.client.askToRestore(id, save.id);
    expect(game?.door_marks).toEqual([STUCK]);
    // The player view alone preserves the discovery.
    server.server.ctx.db.run('UPDATE saves SET door_marks_json = NULL WHERE id = ?', save.id);
    expect((await alice.client.askToRestore(id, save.id)).game?.door_marks).toEqual([STUCK]);
  });

  it('are not part of a game with a referee', async () => {
    const id = await begin(true);
    const { accepted, game } = await open(id, 'south');
    expect(accepted).toBe(true);
    expect(viewHere(game)?.level.edges[STUCK.edge]?.door_stuck).toBe(true);
    expect(game).not.toHaveProperty('door_marks');
    expect(JSON.stringify(server.server.ctx.tables.game(id)?.record)).not.toContain('door_marks');
  });
});
