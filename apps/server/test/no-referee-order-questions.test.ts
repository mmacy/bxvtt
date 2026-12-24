import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { isProblem } from '@bxvtt/shared/client';
import type {
  AskedOrder,
  Command,
  GameEntry,
  OrderQuestion,
  OrderQuestionEnd,
  ServerMessageOf,
} from '@bxvtt/shared/protocol';
import { BxapiUnreachable } from '../src/bxapi';
import type { TestServer, TestUser } from './helpers';
import {
  createCharacter,
  createFromRoll,
  createTable,
  createUser,
  startGamesAsBefore,
  startServer,
  waitFor,
} from './helpers';
import { clock, pass, Tab, tabs } from './tabs';

const BARROW = 'builtin-barrow';
const MINUTE = 60_000;
/** Alice's fighter. */
const WREN = 'character-0001';
/** Bob's fighter. */
const ODO = 'character-0002';
const SEARCH: AskedOrder = { command_type: 'search', character_id: ODO, kind: 'secret_doors' };
const TALK: AskedOrder = { command_type: 'parley', character_id: ODO };
/** Goblins that see the party come, and don't know what to make of it. */
const GOBLINS: Command = {
  command_type: 'spawn_monsters',
  template_id: 'goblin',
  count_fixed: 3,
  distance_feet: 60,
  aware: true,
  party_aware: true,
  stance: 'uncertain',
};
const NOT_OFFERED = "forbidden: That didn't work.";
const ENDED = 'not_found: The question ended before you answered.';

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
  tabs: { alice: Tab; bob: Tab; cass: Tab };
}

beforeAll(async () => {
  server = await startServer({ clock, quotas: { tablesPerUser: 10_000 } });
  alice = await createUser(server, 'Alice');
  bob = await createUser(server, 'Bob');
  cass = await createUser(server, 'Cass');
  for (const user of [alice, bob]) await createTable(user, []);
  const kit = ['leather', 'sword'];
  const wren = await createFromRoll(
    alice,
    {
      name: 'Wren',
      class_id: 'fighter',
      alignment: 'lawful',
      purchases: [...kit, 'torch', 'tinder_box'].map((item_id) => ({ item_id })),
      equip_item_ids: kit,
    },
    21,
  );
  wrenId = wren.id;
  odoId = (await createCharacter(bob, 'Odo', 'fighter', 24)).id;
}, 60_000);

afterEach(() => {
  vi.restoreAllMocks();
  for (const tab of tabs) tab.drop();
});

afterAll(async () => {
  await server.close();
}, 60_000);

/** Does what only the engine's referee commands do, which no person in the game can. */
const force = async (id: string, command: Command): Promise<void> => {
  const user = await alice.client.me();
  const result = await server.server.ctx.game.command(id, user, 'referee', { command }, 'req_force');
  expect(result.rejections).toEqual([]);
};

const questions = (tab: Tab): ServerMessageOf<'order_questions'>[] =>
  tab.messages.filter((message) => message.type === 'order_questions');
/** How the last question ended, as a tab heard it, once one has. */
const ended = async (tab: Tab): Promise<OrderQuestionEnd | null> => {
  await waitFor(() => questions(tab).at(-1)?.ended != null);
  return questions(tab).at(-1)?.ended ?? null;
};
const ask = async (user: TestUser, id: string, order: AskedOrder): Promise<OrderQuestion> =>
  (await user.client.askOrder(id, order)).question;

const lastEntry = async (id: string): Promise<GameEntry> => {
  const { entries } = await alice.client.getFeed(id, { limit: 20 });
  const entry = entries.findLast((each) => each.kind === 'game');
  if (entry === undefined) throw new Error('No command is in the feed.');
  return entry;
};

describe.each([
  ['a new game with no referee', false],
  ['a game with no referee that began on an older release', true],
])('in %s', (_name, older) => {
  /** A game of three in the barrow. */
  const begin = async (): Promise<Game> => {
    const { id, invite_code } = await alice.client.createTable({ kind: 'no_referee', adventure_id: BARROW });
    await bob.client.joinTable(invite_code);
    await cass.client.joinTable(invite_code);
    // The test's clock runs ahead of the computer's.
    server.server.ctx.db.run(
      'UPDATE members SET joined_at = ? WHERE table_id = ?',
      new Date(clock.now()).toISOString(),
      id,
    );
    await alice.client.addToRoster(id, wrenId);
    await bob.client.addToRoster(id, odoId);
    const restore = older ? startGamesAsBefore(server) : () => {};
    const game = await alice.client.startGame(id, { adventure_id: BARROW, seed: 1 });
    restore();
    expect(game.ruleset?.referee).toBe(older ? 'present' : 'absent');
    await alice.client.sendCommand(id, { command_type: 'enter_dungeon', dungeon_id: 'barrow' });
    const torch = { command_type: 'light_source', character_id: WREN, item_id: 'torch', until_lit: true };
    expect((await alice.client.sendCommand(id, torch)).rejections).toEqual([]);
    return {
      id,
      tabs: {
        alice: await Tab.open(server, alice, id),
        bob: await Tab.open(server, bob, id),
        cass: await Tab.open(server, cass, id),
      },
    };
  };

  /** The same with goblins before the party. */
  const meet = async (): Promise<Game> => {
    const game = await begin();
    await force(game.id, GOBLINS);
    expect((await alice.client.getGame(game.id)).mode).toBe('encounter');
    return game;
  };

  it("sends the order as the member's player's when they agree", async () => {
    const { id, tabs: open } = await begin();
    expect(await outcome(alice.client.sendCommand(id, SEARCH))).toBe('forbidden: Bob plays Odo.');
    const question = await ask(alice, id, SEARCH);
    expect(question).toMatchObject({ user_id: alice.id, player_id: bob.id, command: SEARCH });
    await waitFor(() => questions(open.bob).length === 1 && questions(open.alice).length === 1);
    expect(questions(open.bob)[0]).toEqual({ type: 'order_questions', questions: [question], ended: null });
    // A browser that comes back has the question still, and a third person never hears of it.
    const again = await Tab.open(server, bob, id);
    expect(again.messages[0]).toMatchObject({ type: 'snapshot', order_questions: [question] });
    const third = await Tab.open(server, cass, id);
    expect(third.messages[0]).toMatchObject({ type: 'snapshot', order_questions: [] });
    expect(questions(open.cass)).toEqual([]);
    expect(await outcome(cass.client.answerOrder(id, question.id, 'agree'))).toBe(ENDED);
    expect(await outcome(alice.client.answerOrder(id, question.id, 'agree'))).toBe(NOT_OFFERED);
    expect(await outcome(bob.client.answerOrder(id, question.id, 'withdraw'))).toBe(NOT_OFFERED);

    const { result } = await bob.client.answerOrder(id, question.id, 'agree');
    expect(result).toMatchObject({ accepted: true, game: { referee: null } });
    expect(await ended(open.alice)).toMatchObject({ id: question.id, reason: 'answered' });
    expect(await ended(open.bob)).toMatchObject({ reason: 'answered' });
    expect(questions(open.bob).at(-1)?.questions).toEqual([]);
    const entry = await lastEntry(id);
    expect(entry).toMatchObject({ command_type: 'search', user_id: bob.id, actor_id: ODO });
    expect(entry).not.toHaveProperty('for_user_id');
    expect(await outcome(bob.client.answerOrder(id, question.id, 'agree'))).toBe(ENDED);
  });

  it('gives one order for two answers that arrive together', async () => {
    const { id } = await begin();
    const question = await ask(alice, id, SEARCH);
    const answers = await Promise.all([
      outcome(bob.client.answerOrder(id, question.id, 'agree')),
      outcome(bob.client.answerOrder(id, question.id, 'agree')),
    ]);
    expect(answers.sort()).toEqual([ENDED, 'ok']);
  });

  it('ends with a refusal, and when the person who asked takes it back', async () => {
    const { id, tabs: open } = await meet();
    const first = await ask(alice, id, TALK);
    expect(await bob.client.answerOrder(id, first.id, 'refuse')).toEqual({ result: null });
    expect(await ended(open.alice)).toMatchObject({ id: first.id, reason: 'refused' });
    const second = await ask(alice, id, TALK);
    await waitFor(() => questions(open.bob).at(-1)?.questions.length === 1);
    expect(await alice.client.answerOrder(id, second.id, 'withdraw')).toEqual({ result: null });
    expect(await ended(open.bob)).toMatchObject({ id: second.id, reason: 'withdrawn' });
    expect(await outcome(bob.client.answerOrder(id, second.id, 'agree'))).toBe(ENDED);
  });

  it('has one question for each person who asks, and the newest takes the place of the last', async () => {
    const { id, tabs: open } = await begin();
    const first = await ask(alice, id, SEARCH);
    expect(await ask(alice, id, SEARCH)).toEqual(first);
    const second = await ask(alice, id, { ...SEARCH, kind: 'room_traps' });
    await waitFor(() => questions(open.bob).at(-1)?.questions[0]?.id === second.id);
    expect(questions(open.bob).at(-1)?.questions).toEqual([second]);
    // Bob asks Alice meanwhile, and each has both.
    const back = await ask(bob, id, { ...SEARCH, character_id: WREN });
    await waitFor(() => questions(open.alice).at(-1)?.questions.length === 2);
    expect(questions(open.alice).at(-1)?.questions).toEqual([second, back]);
  });

  it('ends when the party moves, and not when a torch is lit', async () => {
    const { id, tabs: open } = await begin();
    const question = await ask(alice, id, SEARCH);
    await alice.client.sendCommand(id, { command_type: 'reorder_party', order: [ODO, WREN] });
    expect(server.server.ctx.game.orderQuestions.forPerson(id, bob.id)).toEqual([question]);
    let moved = false;
    for (const direction of ['north', 'east', 'south', 'west']) {
      if (moved) break;
      moved = (await alice.client.sendCommand(id, { command_type: 'move_party', direction })).accepted;
    }
    expect(moved).toBe(true);
    expect(await ended(open.bob)).toMatchObject({ id: question.id, reason: 'over' });
    expect(await ended(open.alice)).toMatchObject({ reason: 'over' });
  });

  it('ends when the encounter begins, changes, or ends', async () => {
    const { id, tabs: open } = await begin();
    const search = await ask(alice, id, SEARCH);
    await force(id, GOBLINS);
    expect(await ended(open.bob)).toMatchObject({ id: search.id, reason: 'over' });
    const talk = await ask(alice, id, TALK);
    // The goblins make up their minds as Wren talks to them.
    for (let tries = 0; tries < 6 && questions(open.bob).at(-1)?.ended?.id !== talk.id; tries += 1) {
      await alice.client.sendCommand(id, { ...TALK, character_id: WREN });
      await open.bob.beat();
    }
    expect(await ended(open.bob)).toMatchObject({ id: talk.id, reason: 'over' });
    const last = await ask(alice, id, TALK);
    await force(id, { command_type: 'end_encounter', outcome: 'departed' });
    expect(await ended(open.bob)).toMatchObject({ id: last.id, reason: 'over' });
    // Nobody talks where nobody is.
    expect(await outcome(alice.client.askOrder(id, TALK))).toBe(NOT_OFFERED);
  });

  it("ends when the member's player gives the order without the card", async () => {
    const { id, tabs: open } = await begin();
    const question = await ask(alice, id, SEARCH);
    await bob.client.sendCommand(id, { ...SEARCH, kind: 'room_traps' });
    expect(server.server.ctx.game.orderQuestions.forPerson(id, bob.id)).toEqual([question]);
    await bob.client.sendCommand(id, SEARCH);
    expect(await ended(open.alice)).toMatchObject({ id: question.id, reason: 'answered' });
  });

  it('ends when either person is away or leaves, and then anyone gives the order', async () => {
    const { id, tabs: open } = await begin();
    const first = await ask(alice, id, SEARCH);
    await bob.client.setAway(id, true);
    await pass(1000);
    expect(await ended(open.alice)).toMatchObject({ id: first.id, reason: 'over' });
    expect(await outcome(alice.client.askOrder(id, SEARCH))).toBe(NOT_OFFERED);
    expect((await alice.client.sendCommand(id, SEARCH)).accepted).toBe(true);
    expect(await lastEntry(id)).toMatchObject({ user_id: alice.id, actor_id: ODO, for_user_id: bob.id });
    await bob.client.setAway(id, false);

    const traps: AskedOrder = { ...SEARCH, kind: 'room_traps' };
    const second = await ask(alice, id, traps);
    await alice.client.setAway(id, true);
    await pass(1000);
    expect(await ended(open.bob)).toMatchObject({ id: second.id, reason: 'withdrawn' });
    expect(await outcome(alice.client.askOrder(id, traps))).toMatch(/^forbidden: You stepped away/);
    await alice.client.setAway(id, false);

    const third = await ask(alice, id, traps);
    await alice.client.leaveTable(id);
    open.alice.drop();
    await pass(1000);
    expect(await ended(open.bob)).toMatchObject({ id: third.id, reason: 'withdrawn' });
  });

  it('marks a friend away who does nothing about it for 2 minutes', async () => {
    const { id, tabs: open } = await begin();
    open.bob.busy = false;
    await pass(10 * MINUTE);
    const question = await ask(alice, id, SEARCH);
    await pass(MINUTE);
    expect(server.server.ctx.game.orderQuestions.forPerson(id, bob.id)).toEqual([question]);
    await pass(MINUTE + 10_000);
    expect(await ended(open.alice)).toMatchObject({ id: question.id, reason: 'over' });
    expect(open.alice.presence?.away?.map((person) => person.user_id)).toEqual([bob.id]);
  });

  it("ends when the member's player changes", async () => {
    const { id, tabs: open } = await begin();
    const question = await ask(alice, id, SEARCH);
    await bob.client.setSeat(id, ODO, cass.id);
    expect(await ended(open.bob)).toMatchObject({ id: question.id, reason: 'over' });
    expect((await ask(alice, id, SEARCH)).player_id).toBe(cass.id);
  });

  it('is only about a member whose orders a friend gives, from someone who acts for the party', async () => {
    const { id } = await begin();
    expect(await outcome(bob.client.askOrder(id, SEARCH))).toBe(NOT_OFFERED);
    expect(await outcome(cass.client.askOrder(id, SEARCH))).toBe(
      'forbidden: You have no living character in the party.',
    );
    expect(await outcome(alice.client.askOrder(id, { ...SEARCH, character_id: 'character-0099' }))).toMatch(
      /^not_found/,
    );
    expect(await outcome(alice.client.askOrder(id, { ...SEARCH, kind: 'Hello' } as never))).toMatch(
      /^validation_error/,
    );
    expect(
      await outcome(alice.client.askOrder(id, { command_type: 'drop_items', character_id: ODO } as never)),
    ).toMatch(/^validation_error/);
    const { revision } = await alice.client.getGame(id);
    await alice.client.sendCommand(id, { command_type: 'reorder_party', order: [ODO, WREN] });
    expect(await outcome(alice.client.askOrder(id, SEARCH, revision))).toMatch(/^revision_conflict/);
  });

  it('tells both people when the game refuses the order', async () => {
    const { id, tabs: open } = await begin();
    await bob.client.sendCommand(id, SEARCH);
    const question = await ask(alice, id, SEARCH);
    const { result } = await bob.client.answerOrder(id, question.id, 'agree');
    expect(result).toMatchObject({ accepted: false });
    expect(await ended(open.alice)).toMatchObject({ reason: 'answered' });
    const { entries } = await alice.client.getFeed(id, { limit: 5 });
    expect(entries.at(-1)).toMatchObject({ code: 'action_refused', user_id: bob.id });
  });

  it('stays open when the order fails to reach the game', async () => {
    const { id } = await begin();
    const question = await ask(alice, id, SEARCH);
    vi.spyOn(server.server.ctx.game, 'executeLocked').mockRejectedValueOnce(
      new BxapiUnreachable('down', false),
    );
    expect(await outcome(bob.client.answerOrder(id, question.id, 'agree'))).not.toBe('ok');
    expect((await bob.client.answerOrder(id, question.id, 'agree')).result?.accepted).toBe(true);
  });
});

it('has no questions at a table with a referee', async () => {
  const table = await createTable(alice, [bob]);
  expect(await outcome(alice.client.askOrder(table.id, SEARCH))).toMatch(/^not_found/);
  expect(await outcome(bob.client.answerOrder(table.id, 'orq_1', 'agree'))).toBe(ENDED);
});
