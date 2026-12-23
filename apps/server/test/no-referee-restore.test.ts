import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BxvttClient, BxvttProblemError, isProblem } from '@bxvtt/shared/client';
import type { Command, RestoreQuestion, RestoreQuestionEnd, SaveEntry } from '@bxvtt/shared/protocol';
import { LIMITS } from '@bxvtt/shared/protocol';
import { BxapiProblem, BxapiUnreachable } from '../src/bxapi';
import type { TestServer, TestUser } from './helpers';
import { createCharacter, createTable, createUser, startServer, waitFor } from './helpers';
import { clock, pass, Tab, tabs } from './tabs';

const BARROW = 'builtin-barrow';
const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** Alice's fighter. */
const WREN = 'character-0001';
/** Bob's fighter. */
const ODO = 'character-0002';
const STEPPED = 'forbidden: You stepped away, so you have no say in restoring a save.';

let server: TestServer;
let alice: TestUser;
let bob: TestUser;
/** Is in the game with no character. */
let cass: TestUser;
let wrenId: string;
let odoId: string;

/** A request's problem code and detail, or `ok`. */
const outcome = async (request: Promise<unknown>): Promise<string> => {
  try {
    await request;
    return 'ok';
  } catch (error) {
    if (!isProblem(error)) throw error;
    return `${error.problem.code}: ${error.problem.detail}`;
  }
};

interface Game {
  id: string;
  invite: string;
  save: SaveEntry;
  tabs: { alice: Tab; bob: Tab; cass: Tab };
}

const enter = async (user: TestUser, id: string): Promise<void> => {
  const result = await user.client.sendCommand(id, { command_type: 'enter_dungeon', dungeon_id: 'barrow' });
  expect(result.rejections).toEqual([]);
};

/** A game of three that was saved in town and has gone on into the dungeon. */
const begin = async (): Promise<Game> => {
  const table = await alice.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
  const { id, invite_code: invite } = table;
  await bob.client.joinTable(invite);
  await cass.client.joinTable(invite);
  // The test's clock runs ahead of the computer's.
  server.server.ctx.db.run(
    'UPDATE members SET joined_at = ? WHERE table_id = ?',
    new Date(clock.now()).toISOString(),
    id,
  );
  await alice.client.addToRoster(id, wrenId);
  await bob.client.addToRoster(id, odoId);
  await alice.client.startGame(id, { adventure_id: BARROW, seed: 1 });
  const save = await bob.client.createSave(id, 'In town');
  await enter(alice, id);
  const opened = {
    alice: await Tab.open(server, alice, id),
    bob: await Tab.open(server, bob, id),
    cass: await Tab.open(server, cass, id),
  };
  return { id, invite, save, tabs: opened };
};

/** Asks for the save, and expects a question. */
const ask = async (user: TestUser, { id, save }: Pick<Game, 'id' | 'save'>): Promise<RestoreQuestion> => {
  const { game, question } = await user.client.askToRestore(id, save.id);
  expect(game).toBeNull();
  if (question === null) throw new Error('Nobody was asked.');
  return question;
};

const mode = async (id: string): Promise<string> => (await alice.client.getGame(id)).mode;
const automatic = async (id: string): Promise<SaveEntry[]> =>
  (await alice.client.listSaves(id)).items.filter((save) => save.autosave);
const labels = async (id: string) => (await automatic(id)).map((save) => save.label);
const SAFETY = 'Autosave: Before a restore';

/** How the last question ended, as a tab heard it. */
const ended = async (tab: Tab): Promise<RestoreQuestionEnd | null> => {
  const last = () => tab.messages.findLast((message) => message.type === 'restore_question');
  await waitFor(() => last()?.question === null);
  return last()?.ended ?? null;
};
/** Whom the question waits for, as a tab last heard it. */
const waiting = (tab: Tab): string[] | undefined =>
  tab.messages.findLast((message) => message.type === 'restore_question')?.question?.waiting;

/** Does what only the engine's referee commands do, which no person in the game can. */
const force = async (id: string, command: Command): Promise<void> => {
  const user = await alice.client.me();
  const result = await server.server.ctx.game.command(id, user, 'referee', { command }, 'req_force');
  expect(result.rejections).toEqual([]);
};

const NO_SAVE = new BxapiProblem(500, { code: 'internal', detail: 'No.' } as never, null);

/** Makes every new save fail in bxapi. */
const refuseSaves = (error: Error = NO_SAVE): void => {
  const { bxapi } = server.server.ctx;
  const post = bxapi.post.bind(bxapi);
  vi.spyOn(bxapi, 'post').mockImplementation(async (path, body, options) => {
    if (path.endsWith('/saves')) throw error;
    return (await post(path, body, options)) as never;
  });
};

beforeAll(async () => {
  server = await startServer({ clock, quotas: { tablesPerUser: 10_000 } });
  alice = await createUser(server, 'Alice');
  bob = await createUser(server, 'Bob');
  cass = await createUser(server, 'Cass');
  for (const user of [alice, bob]) await createTable(user, []);
  wrenId = (await createCharacter(alice, 'Wren', 'fighter', 21)).id;
  odoId = (await createCharacter(bob, 'Odo', 'fighter', 24)).id;
}, 60_000);

afterEach(() => {
  vi.restoreAllMocks();
  for (const tab of tabs) tab.drop();
});

afterAll(async () => {
  await server.close();
}, 60_000);

describe('a person with nobody else here', () => {
  it('restores at once, and can undo it', async () => {
    const { id, save, tabs: open } = await begin();
    await open.bob.close(server, bob, id);
    await bob.client.setAway(id, true);
    await cass.client.leaveTable(id);
    const { game, question } = await alice.client.askToRestore(id, save.id);
    expect(question).toBeNull();
    expect(game).toMatchObject({ mode: 'town', referee: null });
    const [safety] = await automatic(id);
    expect(safety).toMatchObject({ label: SAFETY, created_by: null, mode: 'exploring' });
    expect((await alice.client.askToRestore(id, safety?.id ?? '')).game?.mode).toBe('exploring');
    const notice = open.alice.messages.find((message) => message.type === 'notice');
    expect(notice).toMatchObject({ code: 'game_restored', detail: 'Alice restored a save.' });
  });

  it('restores nothing while they have stepped away, when the others are here', async () => {
    const { id, save } = await begin();
    await alice.client.setAway(id, true);
    expect(await outcome(alice.client.askToRestore(id, save.id))).toBe(STEPPED);
    expect(await mode(id)).toBe('exploring');
  });

  it('never gets the document of a save', async () => {
    const { id, save } = await begin();
    expect(await outcome(alice.client.exportSave(id, save.id))).toMatch(/^referee_required:/);
  });
});

describe('a question to the others', () => {
  it('restores the save once everyone has agreed, while play goes on', async () => {
    const game = await begin();
    const { id, save, tabs: open } = game;
    const question = await ask(alice, game);
    expect(question).toMatchObject({
      save: { id: save.id, label: 'In town' },
      user_id: alice.id,
      waiting: [bob.id, cass.id],
      agreed: [],
    });
    expect(Date.parse(question.ends_at) - Date.parse(question.asked_at)).toBe(5 * MINUTE);
    for (const tab of [open.alice, open.bob, open.cass]) {
      await waitFor(() => waiting(tab)?.length === 2);
    }
    const late = await Tab.open(server, bob, id);
    expect(late.messages[0]).toMatchObject({ type: 'snapshot', restore_question: { id: question.id } });

    const moved = await alice.client.sendCommand(id, { command_type: 'rest', kind: 'turn' });
    expect(moved.accepted).toBe(true);
    const once = await bob.client.answerRestore(id, question.id, 'agree');
    expect(once.question).toMatchObject({ waiting: [cass.id], agreed: [bob.id] });
    expect(await mode(id)).toBe('exploring');
    expect(await cass.client.answerRestore(id, question.id, 'agree')).toEqual({ question: null });
    expect(await mode(id)).toBe('town');
    expect(await ended(open.alice)).toMatchObject({ reason: 'restored', by_user_id: alice.id });
    expect(await labels(id)).toContain(SAFETY);
    const { entries } = await alice.client.getFeed(id, { limit: 50 });
    expect(entries.at(-1)).toMatchObject({ code: 'save_restored', user_id: alice.id });
  });

  it('ends with one refusal', async () => {
    const game = await begin();
    const question = await ask(alice, game);
    await cass.client.answerRestore(game.id, question.id, 'agree');
    expect(await bob.client.answerRestore(game.id, question.id, 'refuse')).toEqual({ question: null });
    expect(await ended(game.tabs.alice)).toMatchObject({ reason: 'refused', by_user_id: bob.id });
    expect(await outcome(cass.client.answerRestore(game.id, question.id, 'agree'))).toMatch(/^not_found:/);
    expect(await mode(game.id)).toBe('exploring');
    // Someone can ask again.
    await ask(alice, game);
  });

  it('counts a refusal that arrives while the restore waits for its turn', async () => {
    const game = await begin();
    const question = await ask(alice, game);
    await cass.client.leaveTable(game.id);
    let release = (): void => undefined;
    const held = server.server.ctx.game.locked(
      game.id,
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    const agreed = bob.client.answerRestore(game.id, question.id, 'agree');
    await waitFor(() => server.server.ctx.game.restores.question(game.id)?.agreed.length === 1);
    await bob.client.answerRestore(game.id, question.id, 'refuse');
    release();
    await held;
    expect(await agreed).toEqual({ question: null });
    expect(await mode(game.id)).toBe('exploring');
  });

  it('is taken back only by the person who asked', async () => {
    const game = await begin();
    const question = await ask(alice, game);
    expect(await outcome(bob.client.answerRestore(game.id, question.id, 'withdraw'))).toMatch(/^forbidden:/);
    expect(await outcome(alice.client.answerRestore(game.id, question.id, 'agree'))).toMatch(/^forbidden:/);
    await alice.client.answerRestore(game.id, question.id, 'withdraw');
    expect(await ended(game.tabs.bob)).toMatchObject({ reason: 'withdrawn', user_id: alice.id });
    expect(await mode(game.id)).toBe('exploring');
  });

  it('ends when the person who asked leaves the game', async () => {
    const game = await begin();
    await ask(alice, game);
    game.tabs.alice.drop();
    await alice.client.leaveTable(game.id);
    await pass(SECOND);
    expect(await ended(game.tabs.bob)).toMatchObject({ reason: 'withdrawn', user_id: alice.id });
    expect((await bob.client.getGame(game.id)).mode).toBe('exploring');
  });

  it('ends after five minutes when someone here stays silent', async () => {
    const game = await begin();
    const question = await ask(alice, game);
    await cass.client.answerRestore(game.id, question.id, 'agree');
    // Bob moves the pointer all the time, so he is never away.
    await pass(5 * MINUTE - 10 * SECOND);
    expect(waiting(game.tabs.alice)).toEqual([bob.id]);
    await pass(10 * SECOND);
    expect(await ended(game.tabs.alice)).toMatchObject({ reason: 'lapsed', unanswered: [bob.id] });
    expect(await mode(game.id)).toBe('exploring');
  });

  it('gives an idle person two minutes from the moment it opens, and then goes on without them', async () => {
    const game = await begin();
    game.tabs.bob.busy = false;
    await pass(3 * MINUTE);
    const question = await ask(alice, game);
    expect(question.waiting).toContain(bob.id);
    await cass.client.answerRestore(game.id, question.id, 'agree');
    await pass(MINUTE + 50 * SECOND);
    expect(waiting(game.tabs.alice)).toEqual([bob.id]);
    await pass(20 * SECOND);
    expect(await ended(game.tabs.alice)).toMatchObject({ reason: 'restored' });
    expect(await mode(game.id)).toBe('town');
  });

  it('gives an idle person the same two minutes when the party already waited for them', async () => {
    const game = await begin();
    game.tabs.alice.busy = game.tabs.bob.busy = false;
    await pass(MINUTE + 50 * SECOND);
    // Cass has no character, so the longest idle of the two who can act is away 10 seconds later.
    await ask(cass, game);
    await pass(30 * SECOND);
    const { away } = game.tabs.cass.presence ?? {};
    expect(away).toHaveLength(1);
    expect(waiting(game.tabs.cass)).toEqual([alice.id, bob.id]);
    expect(await mode(game.id)).toBe('exploring');
    // `mode` was no order of Alice's, so both have now done nothing since the question opened.
    await pass(MINUTE + 40 * SECOND);
    expect(await ended(game.tabs.cass)).toMatchObject({ reason: 'restored', by_user_id: cass.id });
  });

  it('asks a person and not a browser, when one of their two browsers signs out', async () => {
    const game = await begin();
    const { secret } = await bob.client.createReturnLink();
    const { token } = await new BxvttClient({ baseUrl: server.url }).signInWithReturnLink(secret);
    const elsewhere: TestUser = { ...bob, token, client: new BxvttClient({ baseUrl: server.url, token }) };
    const second = await Tab.open(server, elsewhere, game.id);
    const question = await ask(alice, game);
    expect(question.waiting).toEqual([bob.id, cass.id]);
    // The second browser signs out. Bob is still here in the first, so the question still waits for him.
    second.drop();
    await elsewhere.client.signOut();
    await cass.client.answerRestore(game.id, question.id, 'agree');
    await pass(MINUTE);
    expect(waiting(game.tabs.alice)).toEqual([bob.id]);
    expect(await mode(game.id)).toBe('exploring');
    const old = new BxvttClient({ baseUrl: server.url, token });
    expect(await outcome(old.answerRestore(game.id, question.id, 'agree'))).toMatch(/^unauthorized:/);
    // One answer is the person's, whichever browser it comes from.
    const third = await new BxvttClient({ baseUrl: server.url }).signInWithReturnLink(secret);
    const last = new BxvttClient({ baseUrl: server.url, token: third.token });
    expect(await last.answerRestore(game.id, question.id, 'agree')).toEqual({ question: null });
    expect(await mode(game.id)).toBe('town');
  });

  it('ends when somebody deletes the save', async () => {
    const game = await begin();
    await ask(alice, game);
    await bob.client.deleteSave(game.id, game.save.id);
    await pass(SECOND);
    expect(await ended(game.tabs.alice)).toMatchObject({
      reason: 'failed',
      by_user_id: bob.id,
      problem: { code: 'not_found', detail: "Bob deleted the save, so it can't be restored." },
    });
  });

  it('goes on without a person who leaves, or whose browser goes', async () => {
    const game = await begin();
    await ask(alice, game);
    game.tabs.cass.drop();
    await cass.client.leaveTable(game.id);
    await game.tabs.bob.close(server, bob, game.id);
    await pass(20 * SECOND);
    expect(waiting(game.tabs.alice)).toEqual([bob.id]);
    await pass(20 * SECOND);
    expect(await ended(game.tabs.alice)).toMatchObject({ reason: 'restored' });
  });

  it('asks a person again who comes back while it is open', async () => {
    const game = await begin();
    await ask(alice, game);
    await bob.client.setAway(game.id, true);
    await pass(SECOND);
    await waitFor(() => waiting(game.tabs.alice)?.join() === cass.id);
    await bob.client.setAway(game.id, false);
    await pass(SECOND);
    await waitFor(() => waiting(game.tabs.alice)?.join() === [bob.id, cass.id].join());
  });

  it('restores nothing once everyone has gone', async () => {
    const game = await begin();
    await ask(alice, game);
    for (const [tab, user] of [
      [game.tabs.alice, alice],
      [game.tabs.bob, bob],
      [game.tabs.cass, cass],
    ] as const)
      await tab.close(server, user, game.id);
    await pass(6 * MINUTE);
    expect(server.server.ctx.game.restores.question(game.id)).toBeNull();
    expect(await mode(game.id)).toBe('exploring');
  });

  it('is the only one at a time, and says who asked what', async () => {
    const game = await begin();
    await ask(alice, game);
    expect(await outcome(bob.client.askToRestore(game.id, game.save.id))).toBe(
      'restore_pending: Alice has already asked to restore a save.',
    );
    expect(await outcome(alice.client.askToRestore(game.id, game.save.id))).toBe(
      "restore_pending: You've already asked to restore a save.",
    );
  });

  it('ends when the server restarts', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'bxvtt-restore-'));
    const first = await startServer({ dataDir });
    const [ana, ben] = [await createUser(first, 'Ana'), await createUser(first, 'Ben')];
    const table = await ana.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
    await ben.client.joinTable(table.invite_code);
    await ana.client.rollParty(table.id, { size: 1, seed: 1 });
    await ana.client.startGame(table.id, { adventure_id: BARROW, seed: 1 });
    const save = await ana.client.createSave(table.id, 'In town');
    await enter(ana, table.id);
    const question = await ask(ana, { id: table.id, save });
    await first.close({ keepInBxapi: true });

    const second = await startServer({ dataDir });
    const clientOf = ({ token }: TestUser) => new BxvttClient({ baseUrl: second.url, token });
    expect(await outcome(clientOf(ben).answerRestore(table.id, question.id, 'agree'))).toMatch(/^not_found:/);
    expect((await clientOf(ana).getGame(table.id)).mode).toBe('exploring');
    // Everyone counts as here for a while after a restart, so Ben is asked.
    const again = await clientOf(ana).askToRestore(table.id, save.id);
    expect(again.question?.waiting).toEqual([ben.id]);
    await second.close();
    await rm(dataDir, { recursive: true, force: true });
  });
});

describe('the save that the server makes first', () => {
  it('stops the restore when it fails, and tells whoever has to know', async () => {
    const game = await begin();
    const { ctx } = server.server;
    const before = ctx.tables.game(game.id)?.sessionId;
    const question = await ask(alice, game);
    refuseSaves();
    await cass.client.answerRestore(game.id, question.id, 'agree');
    await bob.client.answerRestore(game.id, question.id, 'agree');
    const detail = "The game couldn't save this moment first, so nothing changed.";
    expect(await ended(game.tabs.alice)).toMatchObject({
      reason: 'failed',
      problem: { code: 'restore_not_saved', detail },
    });
    await bob.client.leaveTable(game.id);
    await cass.client.leaveTable(game.id);
    expect(await outcome(alice.client.askToRestore(game.id, game.save.id))).toBe(
      `restore_not_saved: ${detail}`,
    );
    expect(ctx.tables.game(game.id)?.sessionId).toBe(before);
    expect(await mode(game.id)).toBe('exploring');
  });

  it("doesn't push out the save that is being restored, or the one that people are asked about", async () => {
    const game = await begin();
    const { id } = game;
    const { ctx } = server.server;
    const oldest = (await automatic(id)).at(-1);
    if (oldest === undefined) throw new Error('The game made no autosave.');
    const fill = async (count: number) => {
      for (let made = 0; made < count; made += 1)
        await ctx.game.locked(id, async () =>
          ctx.game.saves.createLocked(await ctx.game.require(id), null, `Autosave: ${made}`, true),
        );
    };
    await fill(LIMITS.autosaves - 1);
    const question = await ask(alice, { id, save: oldest });
    await fill(2);
    expect((await automatic(id)).map((save) => save.id)).toContain(oldest.id);
    await alice.client.answerRestore(id, question.id, 'withdraw');
    await bob.client.leaveTable(id);
    await cass.client.leaveTable(id);
    await alice.client.askToRestore(id, oldest.id);
    const kept = await automatic(id);
    expect(kept.map((save) => save.id)).toContain(oldest.id);
    expect(kept).toHaveLength(LIMITS.autosaves + 1);
    // It still restores.
    expect((await alice.client.askToRestore(id, oldest.id)).game?.mode).toBe('exploring');
    // The next autosave brings the count back to the limit.
    await fill(1);
    expect(await automatic(id)).toHaveLength(LIMITS.autosaves);
  });

  /** A game that only Alice is in, and everything about it that a restore changes. */
  const alone = async () => {
    const game = await begin();
    await bob.client.leaveTable(game.id);
    await cass.client.leaveTable(game.id);
    const rows = () => {
      const { db, tables } = server.server.ctx;
      return {
        session: tables.game(game.id)?.sessionId,
        roster: db.all('SELECT * FROM roster WHERE table_id = ? ORDER BY id', game.id),
        seats: db.all('SELECT * FROM seats WHERE table_id = ? ORDER BY member_id', game.id),
        saves: db.all('SELECT id FROM saves WHERE table_id = ? ORDER BY id', game.id),
      };
    };
    return { game, rows };
  };

  it.each([
    ['has no storage left', new BxapiProblem(507, { code: 'storage_full', detail: 'Full.' } as never, null)],
    ['never answers', new BxapiUnreachable("bxapi didn't answer.", true)],
  ])('leaves the game as it was when bxapi %s', async (_when, error) => {
    const { game, rows } = await alone();
    const before = rows();
    refuseSaves(error);
    expect(await outcome(alice.client.askToRestore(game.id, game.save.id))).toMatch(/^restore_not_saved:/);
    expect(rows()).toEqual(before);
    expect(await mode(game.id)).toBe('exploring');
  });

  it('leaves the game as it was when the server cannot read all of the restored one', async () => {
    const { game, rows } = await alone();
    const before = rows();
    const { bxapi } = server.server.ctx;
    const get = bxapi.get.bind(bxapi);
    vi.spyOn(bxapi, 'get').mockImplementation(async (path, options) => {
      if (path.endsWith('/referee-view')) throw NO_SAVE;
      return (await get(path, options)) as never;
    });
    expect(await outcome(alice.client.askToRestore(game.id, game.save.id))).toMatch(/^bxapi_error:/);
    expect(rows()).toEqual(before);
    expect(await mode(game.id)).toBe('exploring');
  });
});

describe('an order that waits while the game is restored', () => {
  it('is refused, and never reaches the restored game', async () => {
    const game = await begin();
    await bob.client.leaveTable(game.id);
    await cass.client.leaveTable(game.id);
    await alice.client.askToRestore(game.id, game.save.id);
    // Both the game now and the one after the next restore are at revision 0.
    const { ctx } = server.server;
    let release = (): void => undefined;
    const held = ctx.game.locked(game.id, () => new Promise<void>((resolve) => (release = resolve)));
    const user = await alice.client.me();
    const restore = ctx.game.restores.ask(game.id, user, game.save.id);
    const command: Command = { command_type: 'enter_dungeon', dungeon_id: 'barrow' };
    const order = outcome(
      ctx.game
        .command(game.id, user, 'player', { command, expected_revision: 0 }, 'req_order')
        .catch((error) => {
          throw new BxvttProblemError({ code: error.code, detail: error.message } as never);
        }),
    );
    // The command looks its type up before it waits for the lock.
    await new Promise((resolve) => setTimeout(resolve, 50));
    release();
    await held;
    await restore;
    expect(await order).toMatch(/^revision_conflict: The game changed/);
    expect(await mode(game.id)).toBe('town');
  });
});

describe('a finished game', () => {
  it('is restored by anyone in it at once, with no question and no save first', async () => {
    const game = await begin();
    for (const character_id of [WREN, ODO])
      await force(game.id, { command_type: 'damage_member', character_id, amount: 1000 });
    expect((await cass.client.getTable(game.id)).phase).toBe('finished');
    const before = await labels(game.id);
    const answer = await cass.client.askToRestore(game.id, game.save.id);
    expect(answer).toMatchObject({ question: null, game: { mode: 'town', ended: false } });
    expect(await labels(game.id)).toEqual(before);
    expect((await cass.client.getTable(game.id)).phase).toBe('playing');
  });

  it('closes a question that was open when it ended', async () => {
    const game = await begin();
    await ask(alice, game);
    for (const character_id of [WREN, ODO])
      await force(game.id, { command_type: 'damage_member', character_id, amount: 1000 });
    await pass(SECOND);
    expect(await ended(game.tabs.bob)).toMatchObject({ reason: 'withdrawn', by_user_id: null });
    expect(await mode(game.id)).toBe('game_over');
  });
});

describe('a game that the game service lost', () => {
  const lose = async (id: string): Promise<void> => {
    const { ctx } = server.server;
    await ctx.bxapi.request('DELETE', `/v1/sessions/${ctx.tables.game(id)?.sessionId ?? ''}`);
  };

  it('is restored with the agreement of the others, who stay connected to it', async () => {
    const game = await begin();
    await lose(game.id);
    expect(await outcome(alice.client.sendCommand(game.id, { command_type: 'rest', kind: 'turn' }))).toMatch(
      /^game_missing:/,
    );
    const tab = await Tab.open(server, bob, game.id);
    expect(tab.messages[0]).toMatchObject({
      type: 'snapshot',
      game: null,
      table: { game: { missing: true } },
    });
    await cass.client.leaveTable(game.id);
    const question = await ask(alice, game);
    await waitFor(() => waiting(tab)?.length === 1);
    await bob.client.answerRestore(game.id, question.id, 'agree');
    expect(await ended(tab)).toMatchObject({ reason: 'restored' });
    await waitFor(() => tab.messages.some((message) => message.type === 'game' && message.game !== null));
    expect((await bob.client.getTable(game.id)).game?.missing).toBe(false);
  });

  it('is restored alone, also when the server learns of the loss only then', async () => {
    const game = await begin();
    await bob.client.leaveTable(game.id);
    await cass.client.leaveTable(game.id);
    await lose(game.id);
    expect((await alice.client.askToRestore(game.id, game.save.id)).game?.mode).toBe('town');
    expect(await labels(game.id)).not.toContain(SAFETY);
  });

  it('comes back to the people who stayed when the game service has it again', async () => {
    const game = await begin();
    server.server.ctx.game['live'].delete(game.id);
    const { bxapi } = server.server.ctx;
    vi.spyOn(bxapi, 'get').mockRejectedValue(
      new BxapiProblem(404, { code: 'not_found', resource: 'session', detail: 'Gone.' } as never, null),
    );
    expect(await outcome(alice.client.getGame(game.id))).toMatch(/^game_missing:/);
    const tab = await Tab.open(server, bob, game.id);
    expect(tab.messages[0]).toMatchObject({ game: null });
    vi.restoreAllMocks();
    await alice.client.getGame(game.id);
    await waitFor(() => tab.messages.some((message) => message.type === 'game' && message.game !== null));
  });
});

describe('a game that the game service has but cannot read', () => {
  const UNREADABLE = new BxapiProblem(500, { code: 'session_unreadable', detail: 'No.' } as never, null);

  /** Makes every request about the game's session fail as after an update of the engine. Returns the session. */
  const spoil = (id: string): string => {
    const { bxapi, tables } = server.server.ctx;
    const session = tables.game(id)?.sessionId ?? '';
    const [get, post, request] = [bxapi.get.bind(bxapi), bxapi.post.bind(bxapi), bxapi.request.bind(bxapi)];
    const spoiled = (path: string) => path.startsWith(`/v1/sessions/${session}`);
    vi.spyOn(bxapi, 'get').mockImplementation(async (path, ...rest) => {
      if (spoiled(path)) throw UNREADABLE;
      return (await get(path, ...rest)) as never;
    });
    vi.spyOn(bxapi, 'post').mockImplementation(async (path, ...rest) => {
      if (spoiled(path)) throw UNREADABLE;
      return (await post(path, ...rest)) as never;
    });
    vi.spyOn(bxapi, 'request').mockImplementation(async (method, path, ...rest) => {
      if (spoiled(path) && method !== 'DELETE') throw UNREADABLE;
      return (await request(method, path, ...rest)) as never;
    });
    return session;
  };
  /** Whether bxapi still has a session. */
  const kept = async (session: string): Promise<boolean> => {
    vi.restoreAllMocks();
    return server.server.ctx.bxapi.get(`/v1/sessions/${session}`).then(
      () => true,
      () => false,
    );
  };

  it('is restored with the agreement of the others, and stays in the game service', async () => {
    const game = await begin();
    await cass.client.leaveTable(game.id);
    const session = spoil(game.id);
    expect(await outcome(alice.client.sendCommand(game.id, { command_type: 'rest', kind: 'turn' }))).toBe(
      "game_unreadable: The game service can't read this game. Ask the server host to recover it. The server's log says where it is.",
    );
    const tab = await Tab.open(server, bob, game.id);
    expect(tab.messages[0]).toMatchObject({
      type: 'snapshot',
      game: null,
      table: { game: { missing: false, unreadable: true } },
    });
    const warn = vi.spyOn(server.server.ctx.log, 'warn');
    const question = await ask(alice, game);
    await bob.client.answerRestore(game.id, question.id, 'agree');
    expect(await ended(tab)).toMatchObject({ reason: 'restored' });
    await waitFor(() => tab.messages.some((message) => message.type === 'game' && message.game !== null));
    const table = await bob.client.getTable(game.id);
    expect(table.game?.unreadable).toBe(false);
    expect(await labels(game.id)).not.toContain(SAFETY);
    expect(warn.mock.calls.map(([, line]) => line)).toContain(
      `The game service can't read session ${session} of “${table.name}” (${game.id}). The server left it there and moved the game to a restored save.`,
    );
    // The hourly cleanup leaves it too, and deleting the game takes it.
    await server.server.ctx.janitor.sweep();
    expect(await kept(session)).toBe(true);
    await alice.client.deleteTable(game.id);
    expect(await kept(session)).toBe(false);
  });

  it('is restored alone, also when the server learns of it only then', async () => {
    const game = await begin();
    await bob.client.leaveTable(game.id);
    await cass.client.leaveTable(game.id);
    const session = spoil(game.id);
    expect((await alice.client.askToRestore(game.id, game.save.id)).game?.mode).toBe('town');
    expect(await labels(game.id)).not.toContain(SAFETY);
    expect(await kept(session)).toBe(true);
  });

  it('comes back to the people who stayed when the game service can read it again', async () => {
    const game = await begin();
    spoil(game.id);
    server.server.ctx.game['live'].delete(game.id);
    expect(await outcome(alice.client.getGame(game.id))).toMatch(/^game_unreadable:/);
    const tab = await Tab.open(server, bob, game.id);
    expect(tab.messages[0]).toMatchObject({ game: null });
    vi.restoreAllMocks();
    await alice.client.getGame(game.id);
    await waitFor(() => tab.messages.some((message) => message.type === 'game' && message.game !== null));
    expect((await alice.client.getTable(game.id)).game?.unreadable).toBe(false);
  });

  it('answers as before at a table with a referee, and stays in the game service there too', async () => {
    const { id } = await createTable(alice, []);
    await alice.client.addToRoster(id, (await createCharacter(alice, 'Una', 'fighter', 21)).id);
    await alice.client.startGame(id, { adventure_id: BARROW, seed: 1 });
    const save = await alice.client.createSave(id, 'In town');
    const session = spoil(id);
    server.server.ctx.game['live'].delete(id);
    expect(await outcome(alice.client.getGame(id))).toMatch(/^bxapi_error:/);
    expect((await alice.client.getTable(id)).game).not.toHaveProperty('unreadable');
    expect((await alice.client.restoreSave(id, save.id)).mode).toBe('town');
    expect(await kept(session)).toBe(true);
  });

  it('stays also when nothing read it before the restore, or before a referee ended the game', async () => {
    const { id } = await createTable(alice, []);
    await alice.client.addToRoster(id, (await createCharacter(alice, 'Una', 'fighter', 21)).id);
    await alice.client.startGame(id, { adventure_id: BARROW, seed: 1 });
    const save = await alice.client.createSave(id, 'In town');
    const replaced = spoil(id);
    await alice.client.restoreSave(id, save.id);
    expect(await kept(replaced)).toBe(true);
    const over = spoil(id);
    await alice.client.endGame(id);
    // A deletion that failed earlier doesn't take it either.
    server.server.ctx.db.run(
      "INSERT INTO bxapi_garbage (kind, id, added_at) VALUES ('session', ?, 'now')",
      over,
    );
    await server.server.ctx.janitor.sweep();
    expect(await kept(over)).toBe(true);
    expect(await kept(replaced)).toBe(true);
    await alice.client.deleteTable(id);
    expect([await kept(replaced), await kept(over)]).toEqual([false, false]);
  });

  it('is not marked, and not deleted unchecked, while the game service is only out of reach', async () => {
    const { id } = await createTable(alice, []);
    await alice.client.addToRoster(id, (await createCharacter(alice, 'Una', 'fighter', 21)).id);
    await alice.client.startGame(id, { adventure_id: BARROW, seed: 1 });
    const { bxapi, tables, janitor, game } = server.server.ctx;
    const session = tables.game(id)?.sessionId ?? '';
    const get = bxapi.get.bind(bxapi);
    vi.spyOn(bxapi, 'get').mockImplementation(async (path, ...rest) => {
      if (path.startsWith(`/v1/sessions/${session}`)) throw new BxapiUnreachable('bxapi is slow.', true);
      return (await get(path, ...rest)) as never;
    });
    game['live'].delete(id);
    expect(await outcome(alice.client.getGame(id))).toMatch(/^bxapi_unavailable:/);
    await alice.client.endGame(id);
    expect(tables.isUnreadable(id, session)).toBe(false);
    expect(await kept(session)).toBe(true);
    await janitor.sweep();
    expect(await kept(session)).toBe(false);
  });

  it('counts as lost once the game service no longer has it', async () => {
    const game = await begin();
    spoil(game.id);
    server.server.ctx.game['live'].delete(game.id);
    expect(await outcome(alice.client.getGame(game.id))).toMatch(/^game_unreadable:/);
    vi.restoreAllMocks();
    const gone = { code: 'not_found', resource: 'session', detail: 'Gone.' } as never;
    vi.spyOn(server.server.ctx.bxapi, 'get').mockRejectedValue(new BxapiProblem(404, gone, null));
    expect(await outcome(alice.client.getGame(game.id))).toMatch(/^game_missing:/);
    expect((await alice.client.getTable(game.id)).game).toMatchObject({ missing: true, unreadable: false });
    vi.restoreAllMocks();
    spoil(game.id);
    expect(await outcome(alice.client.getGame(game.id))).toMatch(/^game_unreadable:/);
    expect((await alice.client.getTable(game.id)).game).toMatchObject({ missing: false, unreadable: true });
  });
});

describe('who plays whom after a restore', () => {
  const seats = async (id: string) =>
    Object.fromEntries((await alice.client.getGame(id)).seats.map((seat) => [seat.name, seat.user_id]));
  const players = async (id: string) =>
    Object.fromEntries(
      (await alice.client.getTable(id)).roster.map((entry) => [entry.name, entry.owner_user_id]),
    );
  /** A game that only Alice and Bob are in, with Bob stepped away, so Alice restores at once. */
  const pair = async (): Promise<Game> => {
    const game = await begin();
    await cass.client.leaveTable(game.id);
    await bob.client.setAway(game.id, true);
    return game;
  };

  it('is whoever played them when the save was made, on the roster too', async () => {
    const { id, save } = await pair();
    await alice.client.setSeat(id, WREN, bob.id);
    expect(await players(id)).toEqual({ Wren: bob.id, Odo: bob.id });
    await alice.client.askToRestore(id, save.id);
    expect(await seats(id)).toEqual({ Wren: alice.id, Odo: bob.id });
    expect(await players(id)).toEqual({ Wren: alice.id, Odo: bob.id });
    // The save from before the restore has the character as it was given away.
    await alice.client.askToRestore(id, (await automatic(id))[0]?.id ?? '');
    expect(await seats(id)).toEqual({ Wren: bob.id, Odo: bob.id });
    expect(await players(id)).toEqual({ Wren: bob.id, Odo: bob.id });
  });

  it('is nobody for a person who has left since', async () => {
    const { id, save } = await pair();
    await bob.client.leaveTable(id);
    await alice.client.askToRestore(id, save.id);
    expect(await seats(id)).toEqual({ Wren: alice.id, Odo: null });
    await alice.client.setSeat(id, ODO, alice.id);
    expect(await players(id)).toEqual({ Wren: alice.id, Odo: alice.id });
  });

  it('is nobody on the roster either, for a character someone took after the save', async () => {
    const { id } = await pair();
    await bob.client.leaveTable(id);
    const save = await alice.client.createSave(id, 'Without Bob');
    await alice.client.setSeat(id, ODO, alice.id);
    await alice.client.askToRestore(id, save.id);
    expect(await seats(id)).toEqual({ Wren: alice.id, Odo: null });
    expect(await players(id)).toEqual({ Wren: alice.id, Odo: bob.id });
  });

  it('leaves out a ready-made character who joined later, until that moment is restored', async () => {
    const { id, save } = await pair();
    await alice.client.askToRestore(id, save.id);
    const joined = await alice.client.rollGameMember(id, { seed: 5 });
    const rolled = joined.game.view.party.at(-1);
    const entry = (await alice.client.getTable(id)).roster.find((each) => each.name === rolled?.name);
    await alice.client.askToRestore(id, save.id);
    expect(Object.keys(await players(id))).toEqual(['Wren', 'Odo']);
    // Before the restore, the server saved the party with the character in it.
    const [safety] = await automatic(id);
    const { game } = await alice.client.askToRestore(id, safety?.id ?? '');
    expect(game?.view.party.map((member) => member.name)).toContain(rolled?.name);
    const back = (await alice.client.getTable(id)).roster.find((each) => each.name === rolled?.name);
    expect(back).toMatchObject({
      character_id: entry?.character_id,
      member_id: rolled?.id,
      owner_user_id: alice.id,
      ready_made: true,
    });
    await alice.client.getCharacter(entry?.character_id ?? '');
  });

  it('brings back a ready-made character who was replaced after the save', async () => {
    const { id, save: town } = await pair();
    await alice.client.askToRestore(id, town.id);
    const first = (await alice.client.rollGameMember(id, { seed: 5 })).game.view.party.at(-1);
    const save = await alice.client.createSave(id, 'With the first');
    await alice.client.removeGameMember(id, first?.id ?? '', null);
    const old = (await alice.client.getTable(id)).roster.find((each) => each.name === first?.name);
    await alice.client.removeFromRoster(id, old?.id ?? '');
    const second = (await alice.client.rollGameMember(id, { seed: 9 })).game.view.party.at(-1);
    await alice.client.askToRestore(id, save.id);
    const { roster } = await alice.client.getTable(id);
    expect(roster.map((each) => each.name).sort()).toEqual(['Odo', 'Wren', first?.name ?? ''].sort());
    expect(roster.map((each) => each.name)).not.toContain(second?.name);
    expect(roster.find((each) => each.name === first?.name)).toMatchObject({
      character_id: old?.character_id,
      member_id: first?.id,
      left_game: false,
    });
    await alice.client.getCharacter(old?.character_id ?? '');
    // The characters that only saves held go with the game.
    await alice.client.deleteTable(id);
    expect(server.server.ctx.db.all('SELECT id FROM characters WHERE table_id = ?', id)).toEqual([]);
  });

  it('deletes a ready-made character with the last save that has it', async () => {
    const { id } = await pair();
    await alice.client.askToRestore(id, (await alice.client.listSaves(id)).items.at(-1)?.id ?? '');
    const rolled = (await alice.client.rollGameMember(id, { seed: 5 })).game.view.party.at(-1);
    const entry = (await alice.client.getTable(id)).roster.find((each) => each.name === rolled?.name);
    const kept = () =>
      server.server.ctx.db.get('SELECT id FROM characters WHERE id = ?', entry?.character_id ?? '');
    const save = await alice.client.createSave(id, 'With them');
    const other = await alice.client.createSave(id, 'With them too');
    // A save that goes leaves alone a character that is still in the game.
    await alice.client.deleteSave(id, other.id);
    expect(kept()).toBeDefined();
    await alice.client.removeGameMember(id, rolled?.id ?? '', null);
    await alice.client.removeFromRoster(id, entry?.id ?? '');
    expect(kept()).toBeDefined();
    await alice.client.deleteSave(id, save.id);
    expect(kept()).toBeUndefined();
  });

  it('lets a person bring their own character again who joined after the save', async () => {
    const { id, save } = await pair();
    await alice.client.askToRestore(id, save.id);
    const una = await createCharacter(alice, 'Una', 'fighter', 30, id);
    const joined = await alice.client.addGameMember(id, una.id);
    await alice.client.setSeat(id, joined.game.view.party.at(-1)?.id ?? '', bob.id);
    await alice.client.askToRestore(id, save.id);
    expect(await players(id)).toEqual({ Wren: alice.id, Odo: bob.id, Una: alice.id });
    expect((await alice.client.addGameMember(id, una.id)).accepted).toBe(true);
    expect(await seats(id)).toMatchObject({ Una: alice.id });
  });
});
