/**
 * Restores each autosave and compares the game with the moment that the save's name states. Every die is seeded: with
 * seed 3 the two goblins in the guardroom of The Drowned Bell surprise the party, attack, and kill a member before
 * anyone can act.
 */
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Command, GameState, SaveEntry } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import { createUser, recordBxapi, startServer } from './helpers';

const BELL = 'sample:the-drowned-bell';
const NORTH: Command = { command_type: 'move_party', direction: 'north' };
const AMBUSH = 3;
const MEETING = 7;

let server: TestServer;
let alice: TestUser;

beforeAll(async () => {
  const bell = await readFile(new URL('../../../adventures/the-drowned-bell.json', import.meta.url), 'utf8');
  server = await startServer({ quotas: { tablesPerUser: 100 } }, { 'the-drowned-bell.json': bell });
  alice = await createUser(server, 'Alice');
}, 60_000);

afterAll(async () => {
  await server.close();
}, 60_000);

/** A game in town, with a rolled party of three. */
const begin = async (seed: number): Promise<string> => {
  const { id } = await alice.client.createTable({ kind: 'no_referee', adventure_id: BELL });
  await alice.client.rollParty(id, { seed: 41 });
  await alice.client.startGame(id, { adventure_id: BELL, seed });
  return id;
};

const send = async (id: string, command: Command): Promise<GameState> => {
  const result = await alice.client.sendCommand(id, command);
  expect(result.rejections).toEqual([]);
  return result.game;
};

/** Does what only the engine's referee commands do. */
const force = async (id: string, command: Command): Promise<GameState> => {
  const user = await alice.client.me();
  const result = await server.server.ctx.game.command(id, user, 'referee', { command }, 'req_force');
  expect(result.rejections).toEqual([]);
  return alice.client.getGame(id);
};

const enter = (id: string) => send(id, { command_type: 'enter_dungeon', dungeon_id: 'priory' });

const autosaves = async (id: string): Promise<SaveEntry[]> =>
  (await alice.client.listSaves(id)).items.filter((save) => save.autosave);
const labels = async (id: string) => (await autosaves(id)).map((save) => save.label);

/** What a save has to bring back. */
const moment = ({ mode, view }: GameState) => ({
  mode,
  location: view.location,
  clock: view.clock_rounds,
  hitPoints: view.party.map((member) => member.current_hp),
  monsters: view.encounter?.groups.map((group) => [group.label, group.count]) ?? [],
});

const restore = async (id: string, label: string): Promise<GameState> => {
  const save = (await autosaves(id)).find((each) => each.label === `Autosave: ${label}`);
  if (save === undefined) throw new Error(`No autosave has the name ${label}.`);
  const { game } = await alice.client.askToRestore(id, save.id);
  if (game === null) throw new Error('Nobody else is here to ask.');
  return game;
};

describe('each autosave restores the moment that its name states', () => {
  it('before a battle, when monsters attack the moment the party meets them', async () => {
    const id = await begin(AMBUSH);
    await enter(id);
    await send(id, NORTH);
    const before = await send(id, NORTH);
    const after = await send(id, NORTH);
    expect(after.mode).toBe('battle');
    expect(after.view.party.some((member) => member.current_hp === 0)).toBe(true);

    const [save] = await autosaves(id);
    expect(save).toMatchObject({
      label: "Autosave: Before the battle in the priory on Corvane's Holm, level 1",
      mode: 'exploring',
      clock: { rounds: before.view.clock_rounds },
    });
    const restored = await restore(id, "Before the battle in the priory on Corvane's Holm, level 1");
    expect(moment(restored)).toEqual(moment(before));
    expect(restored.view.party.every((member) => member.current_hp > 0)).toBe(true);
    expect(restored.seats).toEqual(before.seats);
  });

  it('entering a dungeon, meeting monsters, and before a restore', async () => {
    const id = await begin(MEETING);
    const entered = await enter(id);
    await send(id, NORTH);
    await send(id, NORTH);
    const met = await send(id, NORTH);
    expect(met.mode).toBe('encounter');
    const waited = await send(id, { command_type: 'wait' });

    expect(moment(await restore(id, "Entered the priory on Corvane's Holm"))).toEqual(moment(entered));
    expect(moment(await restore(id, 'Before a restore'))).toEqual(moment(waited));
    expect(moment(await restore(id, "Met 2 goblins in the priory on Corvane's Holm, level 1"))).toEqual(
      moment(met),
    );
  });

  it('reaching another level, and returning to town', async () => {
    const id = await begin(MEETING);
    await enter(id);
    const below = await force(id, {
      command_type: 'place_party',
      location: { kind: 'dungeon', dungeon_id: 'priory', level_number: 2, position: [0, 0], facing: 'north' },
    });
    const home = await force(id, { command_type: 'place_party', location: { kind: 'town' } });
    expect(home.mode).toBe('town');

    expect(moment(await restore(id, "The priory on Corvane's Holm, level 2"))).toEqual(moment(below));
    expect(moment(await restore(id, 'Returned to Hollin Ferry'))).toEqual(moment(home));
  });
});

describe('the save from before a command', () => {
  it('goes when no battle opens, and costs two requests', async () => {
    const id = await begin(MEETING);
    await enter(id);
    const kept = await labels(id);
    const recorder = recordBxapi(server);
    try {
      await send(id, NORTH);
      const saves = recorder.calls.filter((call) => call.path.includes('/saves'));
      expect(saves.map((call) => call.method)).toEqual(['POST', 'DELETE']);
    } finally {
      recorder.stop();
    }
    expect(await labels(id)).toEqual(kept);
  });

  it('is never made in town or in an encounter', async () => {
    const id = await begin(MEETING);
    const recorder = recordBxapi(server);
    const taken = () => recorder.posts('/saves').length;
    try {
      await send(id, { command_type: 'rest', kind: 'night' });
      expect(taken()).toBe(0);
      await enter(id);
      await send(id, NORTH);
      await send(id, NORTH);
      await send(id, NORTH);
      const before = taken();
      await send(id, { command_type: 'wait' });
      expect(taken()).toBe(before);
    } finally {
      recorder.stop();
    }
  });

  it('goes when the game refuses the command', async () => {
    const id = await begin(MEETING);
    await enter(id);
    const recorder = recordBxapi(server);
    try {
      const refused = await alice.client.sendCommand(id, { command_type: 'open_door', direction: 'south' });
      expect(refused.accepted).toBe(false);
      expect(recorder.calls.filter((call) => call.method === 'DELETE')).toHaveLength(1);
    } finally {
      recorder.stop();
    }
  });

  it("fails no command when the game service can't save, and names no later moment instead", async () => {
    const id = await begin(AMBUSH);
    await enter(id);
    await send(id, NORTH);
    await send(id, NORTH);
    const kept = await labels(id);
    const { bxapi } = server.server.ctx;
    const post = bxapi.post.bind(bxapi);
    const spy = vi.spyOn(bxapi, 'post').mockImplementation(async (path, body, options) => {
      if (path.endsWith('/saves')) throw new Error('No.');
      return (await post(path, body, options)) as never;
    });
    try {
      expect((await send(id, NORTH)).mode).toBe('battle');
    } finally {
      spy.mockRestore();
    }
    expect(await labels(id)).toEqual(kept);
  });
});

describe('a save that someone makes without a name', () => {
  it('has the name of the place, in town and in a dungeon, and keeps a name it is given', async () => {
    const id = await begin(MEETING);
    const { town_name: town } = (await alice.client.getGame(id)).view;
    expect((await alice.client.createSave(id)).label).toBe(`In ${town}`);
    await enter(id);
    expect((await alice.client.createSave(id)).label).toBe("In the priory on Corvane's Holm, level 1");
    expect((await alice.client.createSave(id, 'The stair')).label).toBe('The stair');
  });
});
