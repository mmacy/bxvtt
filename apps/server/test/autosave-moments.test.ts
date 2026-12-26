/**
 * Restores each autosave and compares the game with the moment that the save's name states. Every die is seeded: with
 * seed 66 the two goblins in the guardroom of The Drowned Bell surprise the party, attack, and kill a member before
 * anyone can act.
 */
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Command, GameState, SaveEntry } from '@bxvtt/shared/protocol';
import { BxapiProblem } from '../src/bxapi';
import { BxapiJanitor } from '../src/cleanup';
import { BUSY } from '../src/game-words';
import type { TestServer, TestUser } from './helpers';
import { createUser, recordBxapi, startServer } from './helpers';

const BELL = 'sample:the-drowned-bell';
const NORTH: Command = { command_type: 'move_party', direction: 'north' };
const AMBUSH = 66;
const MEETING = 7;
const FIGHT = "Before the battle in the priory on Corvane's Holm, level 1";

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
    // The whole party stands in front, where the seed's ambush drops one of them.
    await send(id, { command_type: 'set_party_columns', columns: null });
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

describe('a restored save from before a battle', () => {
  it('has the same dice each time', async () => {
    const id = await begin(AMBUSH);
    await enter(id);
    await send(id, NORTH);
    await send(id, NORTH);
    const step = async () => {
      const result = await alice.client.sendCommand(id, NORTH);
      return { events: result.events, hitPoints: result.game.view.party.map((member) => member.current_hp) };
    };
    const first = await step();
    for (let time = 0; time < 2; time += 1) {
      await restore(id, FIGHT);
      expect(await step()).toEqual(first);
    }
  });

  it('has the arrival that the players were reading before the command', async () => {
    const id = await begin(AMBUSH);
    const entered = await enter(id);
    expect(entered.arrival?.dungeon).not.toBeNull();
    // The guardroom's own arrival comes with the command that the save is from before.
    await send(id, NORTH);
    const before = await send(id, NORTH);
    await send(id, NORTH);
    expect((await restore(id, FIGHT)).arrival).toEqual(before.arrival);
  });
});

describe('a battle that a referee command opens', () => {
  const GOBLINS: Command = {
    command_type: 'spawn_monsters',
    template_id: 'goblin',
    count_fixed: 2,
    distance_feet: 20,
    aware: true,
    party_aware: true,
    stance: 'attacks',
  };

  it('leaves a save from before the monsters came', async () => {
    const id = await begin(MEETING);
    const before = await enter(id);
    expect((await force(id, GOBLINS)).mode).toBe('battle');
    const [save] = await autosaves(id);
    expect(save?.label).toMatch(/^Autosave: Before the battle/);
    const { game } = await alice.client.askToRestore(id, save?.id ?? '');
    expect(game && moment(game)).toEqual(moment(before));
  });
});

describe('the save from before a command, when things go wrong', () => {
  const held = () =>
    server.server.ctx.db.all("SELECT id FROM bxapi_garbage WHERE kind = 'save'").map((row) => String(row.id));
  const stored = async (saveId: string): Promise<boolean> =>
    server.server.ctx.bxapi.get(`/v1/saves/${saveId}`).then(
      () => true,
      () => false,
    );
  const capture = async (id: string) => {
    const { game } = server.server.ctx;
    const taken = await game.saves.captureLocked(await game.require(id), 'move_party');
    if (taken === null) throw new Error('The game service made no save.');
    return taken;
  };

  it('goes at the next start when the server stops before it can delete it', async () => {
    const id = await begin(MEETING);
    await enter(id);
    const { info } = await capture(id);
    expect(held()).toEqual([info.id]);
    // The hourly cleanup of the same server leaves a save that a command is using.
    await server.server.ctx.janitor.sweep();
    expect(await stored(info.id)).toBe(true);
    // A new server knows only what the database says.
    await new BxapiJanitor(server.server.ctx).sweep();
    expect(await stored(info.id)).toBe(false);
    expect(held()).toEqual([]);
  });

  it('goes when the command fails half way', async () => {
    const id = await begin(MEETING);
    await enter(id);
    const { bxapi } = server.server.ctx;
    const request = bxapi.request.bind(bxapi);
    const recorder = recordBxapi(server);
    const spy = vi.spyOn(bxapi, 'request').mockImplementation(async (method, path, options) => {
      if (path.endsWith('/commands') && method === 'POST') throw new Error('No.');
      return (await request(method, path, options)) as never;
    });
    try {
      await expect(alice.client.sendCommand(id, NORTH)).rejects.toThrow();
    } finally {
      spy.mockRestore();
      recorder.stop();
    }
    expect(held()).toEqual([]);
    expect(await labels(id)).toEqual(["Autosave: Entered the priory on Corvane's Holm"]);
    await send(id, NORTH);
  });

  /** Has the game service refuse some requests as one too many in a minute, while `run` runs. */
  const limited = async <T>(refused: (method: string, path: string) => boolean, run: () => Promise<T>) => {
    const { bxapi } = server.server.ctx;
    const request = bxapi.request.bind(bxapi);
    let refusals = 0;
    const spy = vi.spyOn(bxapi, 'request').mockImplementation(async (method, path, options) => {
      if (!refused(method, path)) return (await request(method, path, options)) as never;
      refusals += 1;
      throw new BxapiProblem(429, { code: 'rate_limited', detail: 'Too many requests.', status: 429 }, 0);
    });
    try {
      return { result: await run(), refusals };
    } finally {
      spy.mockRestore();
    }
  };

  it('is left out, and the command goes on, when the game service has had too many requests', async () => {
    const id = await begin(MEETING);
    await enter(id);
    const { result, refusals } = await limited(
      (method, path) => method === 'POST' && path.endsWith('/saves'),
      () => alice.client.sendCommand(id, NORTH),
    );
    expect(refusals).toBeGreaterThan(0);
    expect(result.accepted).toBe(true);
    expect(held()).toEqual([]);
  });

  it('waits for the next cleanup, and the command goes on, when its deletion is one request too many', async () => {
    const id = await begin(MEETING);
    await enter(id);
    const { result, refusals } = await limited(
      (method) => method === 'DELETE',
      () => alice.client.sendCommand(id, NORTH),
    );
    expect(refusals).toBeGreaterThan(0);
    expect(result.accepted).toBe(true);
    const [left] = held();
    expect(left).toBeDefined();
    await server.server.ctx.janitor.sweep();
    expect(await stored(left ?? '')).toBe(false);
    expect(held()).toEqual([]);
  });

  it('goes, and the person hears that the game is busy, when the command is one request too many', async () => {
    const id = await begin(MEETING);
    const before = await enter(id);
    await limited(
      (method, path) => method === 'POST' && path.endsWith('/commands'),
      async () => {
        await expect(alice.client.sendCommand(id, NORTH)).rejects.toMatchObject({
          problem: { code: 'session_busy', detail: BUSY.game },
        });
      },
    );
    expect(held()).toEqual([]);
    expect((await alice.client.getGame(id)).revision).toBe(before.revision);
    await send(id, NORTH);
  });

  it('keeps one save for one battle when two friends act together', async () => {
    const bob = await createUser(server, 'Bob');
    const { id, invite_code: code } = await alice.client.createTable({
      kind: 'no_referee',
      adventure_id: BELL,
    });
    await bob.client.joinTable(code);
    await alice.client.rollParty(id, { seed: 41 });
    await alice.client.startGame(id, { adventure_id: BELL, seed: AMBUSH });
    await enter(id);
    await send(id, NORTH);
    const before = await send(id, NORTH);
    const answers = await Promise.allSettled([
      alice.client.sendCommand(id, NORTH, before.revision),
      bob.client.sendCommand(id, NORTH, before.revision),
    ]);
    expect(answers.filter((answer) => answer.status === 'fulfilled')).toHaveLength(1);
    const fights = (await autosaves(id)).filter((save) => save.label?.includes('Before the battle'));
    expect(fights).toHaveLength(1);
    expect(fights[0]).toMatchObject({ mode: 'exploring', clock: { rounds: before.view.clock_rounds } });
    expect(held()).toEqual([]);
  });

  it("never counts against a person's own saves, or pushes one out", async () => {
    const id = await begin(AMBUSH);
    await enter(id);
    const { quotas } = server.server.ctx.config;
    const most = quotas.savesPerTable;
    quotas.savesPerTable = 1;
    try {
      const own = await alice.client.createSave(id, 'Mine');
      await send(id, NORTH);
      await send(id, NORTH);
      expect((await send(id, NORTH)).mode).toBe('battle');
      const saves = (await alice.client.listSaves(id)).items;
      expect(saves.map((save) => save.id)).toContain(own.id);
      expect(saves[0]?.label).toBe(`Autosave: ${FIGHT}`);
      await alice.client.deleteSave(id, own.id);
      await alice.client.createSave(id, 'Another');
    } finally {
      quotas.savesPerTable = most;
    }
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
