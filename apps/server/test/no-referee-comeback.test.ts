import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Command } from '@bxvtt/shared/bxapi';
import { BxvttClient, isProblem } from '@bxvtt/shared/client';
import type {
  GameState,
  RejoinCancelReason,
  RejoinTicket,
  ServerMessageOf,
  TableDetail,
} from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import {
  BXAPI_URL,
  connect,
  createCharacter,
  createTable,
  createUser,
  startServer,
  viewHere,
  waitFor,
} from './helpers';
import { markedAdventure } from './no-referee-adventure';
import { clock, pass, Tab, tabs } from './tabs';

const MILL = 'sample:mill';
/** Alice's fighter. */
const WREN = 'character-0001';
/** Ben's fighter. */
const ODO = 'character-0002';

let server: TestServer;
/** Starts each game. */
let alice: TestUser;
/** Loses their browser. */
let ben: TestUser;
/** Is in each game with no character. */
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
const NOT_IN = /^not_found:/;

interface Game {
  id: string;
  invite: string;
  alice: Tab;
  cass: Tab;
}

/** A game of three in the lobby, where Ben has no browser open. */
const gather = async (starter = alice): Promise<Game> => {
  const { id, invite_code: invite = '' } = await starter.client.createTable({
    kind: 'no_referee',
    adventure_id: MILL,
  });
  for (const user of [alice, ben, cass]) if (user !== starter) await user.client.joinTable(invite);
  await alice.client.addToRoster(id, wrenId);
  await ben.client.addToRoster(id, odoId);
  // The test's clock runs ahead of the computer's.
  server.server.ctx.db.run(
    'UPDATE members SET joined_at = ? WHERE table_id = ?',
    new Date(clock.now()).toISOString(),
    id,
  );
  return { id, invite, alice: await Tab.open(server, alice, id), cass: await Tab.open(server, cass, id) };
};

/** The same game in town. */
const begin = async (starter = alice): Promise<Game> => {
  const game = await gather(starter);
  await alice.client.startGame(game.id, { adventure_id: MILL, seed: 5 });
  return game;
};

const must = async (user: TestUser, id: string, command: Record<string, unknown>): Promise<GameState> => {
  const result = await user.client.sendCommand(id, command as never);
  expect(result.rejections, JSON.stringify(command)).toEqual([]);
  return result.game;
};

/** The same game in a battle with the goblin. */
const fight = async (): Promise<Game> => {
  const game = await begin();
  await must(alice, game.id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
  await must(alice, game.id, { command_type: 'move_party', direction: 'east' });
  const beside = await must(alice, game.id, { command_type: 'move_party', direction: 'east' });
  await must(alice, game.id, { command_type: 'use_feature', feature_id: viewHere(beside)?.features[0]?.id });
  await must(alice, game.id, { command_type: 'move_party', direction: 'east' });
  expect((await must(alice, game.id, { command_type: 'engage_battle' })).mode).toBe('battle');
  return game;
};

/** A browser where nobody is signed in. */
const newBrowser = () => new BxvttClient({ baseUrl: server.url });

/** Someone in another browser, who asks to come back as a member. */
interface Visitor extends TestUser {
  ticket: RejoinTicket;
}

const ask = async (invite: string, asId: string, client = newBrowser()): Promise<Visitor> => {
  const ticket = await client.requestRejoin(invite, asId);
  const { id, name } = await client.me();
  return { client, id, name, token: client.getToken() ?? '', received: [], succeeded: [], ticket };
};

/** Lets a new browser in as Ben, or as someone else. */
const letIn = async (game: Game, asId = ben.id, client = newBrowser()): Promise<Visitor> => {
  const visitor = await ask(game.invite, asId, client);
  await alice.client.approveRejoin(game.id, visitor.ticket.request_id);
  return visitor;
};

const statusOf = ({ client, ticket }: Visitor) => client.rejoinStatus(ticket.request_id, ticket.secret);
const cancelled = async (visitor: Visitor): Promise<RejoinCancelReason | null | undefined> => {
  const status = await statusOf(visitor);
  expect(status.status).toBe('cancelled');
  return status.cancel_reason;
};

/** The earlier profiles that a member hears of. */
const earlier = async (user: TestUser, id: string) => (await user.client.getTable(id)).earlier_profiles;

/** The members in one order, because these games' members all joined at the same moment. */
const inOrder = (ids: string[]) => ids.slice().sort();
const memberIds = (table: TableDetail) => inOrder(table.members.map((member) => member.user_id));
const seatOf = async (user: TestUser, id: string, memberId: string) =>
  (await user.client.getGame(id)).seats.find((seat) => seat.member_id === memberId)?.user_id;
const playerOf = async (user: TestUser, id: string, characterId: string) =>
  (await user.client.getTable(id)).roster.find((entry) => entry.character_id === characterId)?.owner_user_id;
/** The user's places in one game that moved and that they haven't answered about. */
const movedOf = async (user: TestUser, id: string) =>
  ((await user.client.listTables()).moved ?? []).filter((each) => each.table_id === id);
const lines = async (user: TestUser, id: string) =>
  (await user.client.getFeed(id, { limit: 100 })).entries.flatMap((entry) =>
    entry.kind === 'system' ? [{ code: entry.code, user_id: entry.user_id, params: entry.params }] : [],
  );
const last = <T extends 'removed' | 'rejoin_requests' | 'restore_question'>(tab: Tab, type: T) =>
  tab.messages.findLast((message): message is ServerMessageOf<T> => message.type === type);

/** Every row that names a user in a game, so nothing that moved is forgotten. */
const mentions = (id: string, userId: string): string[] => {
  const { db } = server.server.ctx;
  return [
    ['members', 'user_id'],
    ['seats', 'user_id'],
    ['roster', 'owner_user_id'],
    ['saves', 'created_by'],
    ['saves', 'seats_json'],
    ['declarations', 'user_id'],
    ['declarations', 'for_user_id'],
  ].flatMap(([table, column]) =>
    db.get(`SELECT 1 FROM ${table} WHERE table_id = ? AND instr(${column}, ?) > 0 LIMIT 1`, id, userId) ===
    undefined
      ? []
      : [`${table}.${column}`],
  );
};

beforeAll(async () => {
  const goblin = (await (await fetch(`${BXAPI_URL}/v1/rules/monsters/goblin`)).json()) as Record<
    string,
    unknown
  >;
  server = await startServer(
    { clock, quotas: { tablesPerUser: 10_000 } },
    { 'mill.json': markedAdventure(goblin) },
  );
  alice = await createUser(server, 'Alice');
  ben = await createUser(server, 'Ben');
  cass = await createUser(server, 'Cass');
  for (const user of [alice, ben]) await createTable(user, []);
  wrenId = (await createCharacter(alice, 'Wren', 'fighter', 21)).id;
  odoId = (await createCharacter(ben, 'Odo', 'fighter', 24)).id;
}, 60_000);

afterEach(() => {
  for (const tab of tabs) tab.drop();
});

afterAll(async () => {
  await server.close();
}, 60_000);

describe('a visitor who asks to come back to a game', () => {
  it('sees who is away, and gets a profile of their own', async () => {
    const game = await begin();
    const lookup = await newBrowser().lookupRejoin(game.invite);
    expect(lookup.members.map((member) => member.name)).toEqual(['Ben']);
    const visitor = await ask(game.invite, ben.id);
    expect(visitor).toMatchObject({ name: '', ticket: { approvers_online: 2 } });
    expect(visitor.id).not.toBe(ben.id);
    for (const tab of [game.alice, game.cass]) {
      await waitFor(() => last(tab, 'rejoin_requests')?.requests.length === 1);
      expect(last(tab, 'rejoin_requests')?.requests[0]).toMatchObject({ user_id: ben.id, name: 'Ben' });
    }
    // Someone who opens the game later learns of it too.
    const late = await Tab.open(server, cass, game.id);
    expect(late.messages[0]).toMatchObject({ rejoin_requests: [{ user_id: ben.id }] });
    // Asking gives nothing away.
    expect(await outcome(visitor.client.getTable(game.id))).toMatch(NOT_IN);
    expect((await statusOf(visitor)).status).toBe('pending');
  });

  it('keeps the profile they have, with its name', async () => {
    const game = await begin();
    const dee = await createUser(server, 'Dee');
    const visitor = await letIn(game, ben.id, dee.client);
    expect(visitor.id).toBe(dee.id);
    expect(visitor.ticket).not.toHaveProperty('token');
    expect(await seatOf(alice, game.id, ODO)).toBe(dee.id);
    expect((await dee.client.me()).name).toBe('Dee');
  });

  it('is refused for a member who is here, for one who is alone, and with a token that does not work', async () => {
    const game = await begin();
    expect(await outcome(ask(game.invite, alice.id))).toBe(
      "rejoin_member_online: Alice is in the game now, so you can't come back as them.",
    );
    const stale = new BxvttClient({ baseUrl: server.url, token: 'bxt_gone' });
    expect(await outcome(ask(game.invite, ben.id, stale))).toMatch(/^unauthorized:/);
    expect(await outcome(ask(game.invite, `usr_${'x'.repeat(22)}`))).toMatch(NOT_IN);
    const alone = await ben.client.createTable({ kind: 'no_referee', adventure_id: MILL });
    expect((await newBrowser().lookupRejoin(alone.invite_code ?? '')).members).toEqual([]);
    expect(await outcome(ask(alone.invite_code ?? '', ben.id))).toBe(
      'rejoin_no_approver: Nobody is here to let you in. Ask again when a friend is playing.',
    );
  });

  it('waits while someone else asks for the same member, also at the same address', async () => {
    const game = await begin();
    const first = await ask(game.invite, ben.id);
    expect(await outcome(ask(game.invite, ben.id))).toBe(
      'rejoin_pending: Someone already asked to come back as Ben. Try again after a friend answers.',
    );
    // The same person may ask again, and the earlier request ends.
    const again = await ask(game.invite, ben.id, first.client);
    expect(await cancelled(first)).toBe('visitor');
    expect((await alice.client.listRejoinRequests(game.id)).items.map((each) => each.id)).toEqual([
      again.ticket.request_id,
    ]);
  });

  it('gets the first answer, from anyone in the game but the member', async () => {
    const game = await begin();
    const visitor = await ask(game.invite, ben.id);
    const { request_id } = visitor.ticket;
    expect(await outcome(ben.client.approveRejoin(game.id, request_id))).toBe(
      'forbidden: Someone else has to answer.',
    );
    expect(await outcome(visitor.client.approveRejoin(game.id, request_id))).toMatch(NOT_IN);
    await cass.client.declineRejoin(game.id, request_id);
    expect((await statusOf(visitor)).status).toBe('declined');
    expect(await outcome(alice.client.approveRejoin(game.id, request_id))).toBe(
      'rejoin_not_pending: That request has ended.',
    );
    expect(await seatOf(alice, game.id, ODO)).toBe(ben.id);
  });

  it('is refused when the member came back first', async () => {
    const game = await begin();
    const visitor = await ask(game.invite, ben.id);
    await Tab.open(server, ben, game.id);
    expect(await outcome(alice.client.approveRejoin(game.id, visitor.ticket.request_id))).toMatch(
      /^rejoin_not_pending:/,
    );
    expect(await cancelled(visitor)).toBe('member_returned');
    expect(await seatOf(alice, game.id, ODO)).toBe(ben.id);
  });

  it('is refused as a second person in the game, and when they joined or deleted their profile in between', async () => {
    const game = await begin();
    expect(await outcome(ask(game.invite, ben.id, cass.client))).toBe("forbidden: That didn't work.");
    const dee = await createUser(server, 'Dee');
    const joined = await ask(game.invite, ben.id, dee.client);
    await dee.client.joinTable(game.invite);
    expect(await outcome(alice.client.approveRejoin(game.id, joined.ticket.request_id))).toMatch(
      /^rejoin_not_pending:/,
    );
    const deleted = await ask(game.invite, ben.id);
    await deleted.client.deleteMe();
    expect((await alice.client.listRejoinRequests(game.id)).items).toEqual([]);
    expect(await seatOf(alice, game.id, ODO)).toBe(ben.id);
  });
});

const REMOVES = 'forbidden: Only Ben can remove someone from this game.';
const DELETES = 'forbidden: Only Ben can delete this game.';

describe('a place that a friend moved', () => {
  it('takes everything in the one game along, and leaves the old profile the rest', async () => {
    const game = await begin();
    const other = await begin();
    await ben.client.createSave(game.id, 'By Ben');
    const secret = (await ben.client.createReturnLink()).secret;
    const elsewhere = await Tab.open(server, ben, other.id);
    const before = (await alice.client.getTable(game.id)).members;

    const visitor = await letIn(game);
    expect(await statusOf(visitor)).toMatchObject({
      status: 'approved',
      token: null,
      table_id: game.id,
      user: { id: visitor.id, name: 'Ben' },
    });
    // The answer stays, however late the browser asks again.
    server.server.ctx.rejoin.sweep();
    expect((await statusOf(visitor)).status).toBe('approved');

    expect(mentions(game.id, ben.id)).toEqual([]);
    expect(mentions(game.id, visitor.id)).toEqual([
      'members.user_id',
      'seats.user_id',
      'roster.owner_user_id',
      'saves.created_by',
      'saves.seats_json',
    ]);
    const after = await visitor.client.getTable(game.id);
    // The same people, colors, and times of joining.
    const byName = (table: TableDetail['members']) => table.toSorted((a, b) => a.name.localeCompare(b.name));
    expect(byName(after.members)).toEqual(
      byName(before).map((each) => (each.user_id === ben.id ? { ...each, user_id: visitor.id } : each)),
    );
    expect(await lines(alice, game.id)).toContainEqual({
      code: 'member_rejoined',
      user_id: alice.id,
      params: { user_id: visitor.id, approved_by: alice.id },
    });

    // The old profile: its sign-in, its link, its connection to another game, its character, and that game's seat.
    expect((await ben.client.me()).name).toBe('Ben');
    expect((await newBrowser().lookupReturnLink(secret)).id).toBe(ben.id);
    expect(server.server.ctx.hub.connectionsOf(other.id, ben.id)).toBe(1);
    await elsewhere.beat();
    expect((await ben.client.listCharacters()).items.map((each) => each.id)).toEqual([odoId]);
    expect(await seatOf(ben, other.id, ODO)).toBe(ben.id);
    // The visitor has this game and nothing more.
    expect((await visitor.client.listTables()).items.map((each) => each.id)).toEqual([game.id]);
    expect((await visitor.client.listCharacters()).items).toEqual([]);
    expect(await outcome(visitor.client.getTable(other.id))).toMatch(NOT_IN);

    // The old browser is out of the game, and learns why.
    expect(await outcome(ben.client.getGame(game.id))).toMatch(NOT_IN);
    expect(await movedOf(ben, game.id)).toMatchObject([{ table_id: game.id }]);
    const socket = new WebSocket(server.wsUrl);
    const said = new Promise<string>((resolve) =>
      socket.addEventListener('message', (event) => resolve(String(event.data))),
    );
    socket.addEventListener('open', () =>
      socket.send(JSON.stringify({ type: 'auth', token: ben.token, table_id: game.id })),
    );
    expect(JSON.parse(await said)).toEqual({ type: 'removed', reason: 'moved' });
  });

  it('comes back with one request, and tells the other browser who took it', async () => {
    const game = await begin();
    const visitor = await letIn(game);
    const theirs = await Tab.open(server, visitor, game.id);
    await visitor.client.createSave(game.id, 'By the visitor');
    const table = await ben.client.takePlaceBack(game.id);
    expect(memberIds(table)).toEqual(inOrder([alice.id, ben.id, cass.id]));
    expect(mentions(game.id, visitor.id)).toEqual([]);
    expect(mentions(game.id, ben.id)).toContain('saves.created_by');
    expect(await seatOf(ben, game.id, ODO)).toBe(ben.id);
    await waitFor(() => last(theirs, 'removed') !== undefined);
    expect(last(theirs, 'removed')).toEqual({ type: 'removed', reason: 'taken_back', name: 'Ben' });
    expect(await outcome(visitor.client.getGame(game.id))).toMatch(NOT_IN);
    expect(await movedOf(ben, game.id)).toEqual([]);
    expect(await lines(alice, game.id)).toContainEqual({
      code: 'place_taken_back',
      user_id: ben.id,
      params: { user_id: ben.id },
    });
    // It works once, for that person alone.
    for (const user of [ben, visitor, alice])
      expect(await outcome(user.client.takePlaceBack(game.id))).toMatch(NOT_IN);
    await visitor.client.me();
  });

  it('keeps the name of each profile that had it, while someone has it through a friend', async () => {
    const game = await begin();
    expect(await earlier(alice, game.id)).toBeUndefined();
    const mallory = await createUser(server, 'Mallory');
    await letIn(game, ben.id, mallory.client);
    // What Ben wrote is Ben's, whatever the person in his place is called.
    const bens = { user_id: ben.id, member_user_id: mallory.id, name: 'Ben' };
    expect(await earlier(alice, game.id)).toMatchObject([bens]);
    const third = await letIn(game, mallory.id);
    for (const user of [alice, third])
      expect(await earlier(user, game.id)).toMatchObject([
        { ...bens, member_user_id: third.id },
        { user_id: mallory.id, member_user_id: third.id, name: 'Mallory' },
      ]);
    // Taking it back ends the later moves.
    await mallory.client.takePlaceBack(game.id);
    expect(await earlier(alice, game.id)).toMatchObject([bens]);
    await ben.client.takePlaceBack(game.id);
    expect(await earlier(alice, game.id)).toBeUndefined();
  });

  it("gives nobody else's words the name of the person who took it back, also when both are called Ben", async () => {
    const game = await begin();
    // A browser with no name takes the name of the person it comes back as.
    const visitor = await letIn(game);
    expect((await visitor.client.me()).name).toBe('Ben');
    await visitor.client.postFeed(game.id, { text: 'I never said this.' });
    await ben.client.takePlaceBack(game.id);
    expect(await earlier(alice, game.id)).toBeUndefined();
  });

  it('names nobody once the person who has it leaves, and gives them nothing when they join again', async () => {
    const game = await begin();
    const visitor = await letIn(game);
    await visitor.client.leaveTable(game.id);
    expect(await earlier(alice, game.id)).toBeUndefined();
    await visitor.client.joinTable(game.invite);
    expect(await earlier(alice, game.id)).toBeUndefined();
  });

  it('brings the person their drawings and pins, and nobody else', async () => {
    const game = await begin();
    await must(alice, game.id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
    const pin = { kind: 'pin', dungeon_id: 'mill', level_number: 1, x: 1, y: 1, text: 'Here' } as const;
    const marks: string[] = [];
    for (let count = 0; count < 4; count += 1)
      marks.push((await ben.client.createAnnotation(game.id, pin)).id);
    const [first = '', second = '', third = '', fourth = ''] = marks;
    const theirs = (await cass.client.createAnnotation(game.id, pin)).id;
    const erase = (user: TestUser, id: string) => outcome(user.client.deleteAnnotation(game.id, id));
    const visitor = await letIn(game);
    expect(await erase(visitor, first)).toBe('ok');
    for (const user of [alice, cass]) expect(await erase(user, second)).toMatch(/^forbidden:/);
    expect(await erase(visitor, theirs)).toMatch(/^forbidden:/);
    expect(await erase(ben, second)).toMatch(NOT_IN);
    // Through a second move, and no longer once the place is gone.
    const next = await letIn(game, visitor.id);
    expect(await erase(next, second)).toBe('ok');
    const drawn = (await next.client.createAnnotation(game.id, pin)).id;
    await next.client.leaveTable(game.id);
    await next.client.joinTable(game.invite);
    expect(await erase(next, third)).toMatch(/^forbidden:/);
    await ben.client.takePlaceBack(game.id);
    expect(await erase(ben, third)).toBe('ok');
    expect(await erase(ben, drawn)).toMatch(/^forbidden:/);
    expect(await erase(next, fourth)).toMatch(/^forbidden:/);
  });

  it('leaves a whisper with the profile it was sent to', async () => {
    const game = await begin();
    const secret = 'Alice has the key.';
    await cass.client.postFeed(game.id, { text: secret, to: [ben.id] });
    const visitor = await letIn(game);
    const theirs = await Tab.open(server, visitor, game.id);
    const read = async (user: TestUser) =>
      JSON.stringify(await user.client.getFeed(game.id, { limit: 100 })).includes(secret);
    expect(await read(visitor)).toBe(false);
    expect(await read(alice)).toBe(false);
    expect(JSON.stringify(theirs.messages)).not.toContain(secret);
    expect(await read(cass)).toBe(true);
    await ben.client.takePlaceBack(game.id);
    expect(await read(ben)).toBe(true);
  });

  it('tells the people of the next game nothing of a profile that was never in it', async () => {
    const game = await begin();
    const visitor = await letIn(game);
    const next = await alice.client.createTable({ kind: 'no_referee', adventure_id: MILL });
    await visitor.client.joinTable(next.invite_code ?? '');
    server.server.ctx.places.carryOver(game.id, next.id);
    expect(server.server.ctx.places.claim(next.id, ben.id)?.holderId).toBe(visitor.id);
    const table = await alice.client.getTable(next.id);
    expect(table).not.toHaveProperty('earlier_profiles');
    expect(JSON.stringify(table)).not.toContain(ben.id);
  });

  it('comes back when its owner joins with the invite link', async () => {
    const game = await begin();
    const visitor = await letIn(game);
    const table = await ben.client.joinTable(game.invite);
    expect(memberIds(table)).toEqual(inOrder([alice.id, ben.id, cass.id]));
    expect(await seatOf(ben, game.id, ODO)).toBe(ben.id);
    expect(await outcome(visitor.client.getTable(game.id))).toMatch(NOT_IN);
  });

  it('gives a person who let themselves in no profile, and nothing that lasts', async () => {
    const game = await begin();
    // Alice asks as Ben in a second browser, and approves it in her first.
    const second = await letIn(game);
    for (const user of [second, alice]) {
      expect((await user.client.me()).id).not.toBe(ben.id);
      expect(await outcome(user.client.deleteCharacter(odoId))).toMatch(NOT_IN);
    }
    // She hands Ben's fighter to herself, saves, and leaves with the second browser.
    await second.client.setSeat(game.id, ODO, alice.id);
    const save = await alice.client.createSave(game.id, 'Mine now');
    await second.client.leaveTable(game.id);
    expect(await movedOf(ben, game.id)).toHaveLength(1);

    const table = await ben.client.takePlaceBack(game.id);
    expect(memberIds(table)).toEqual(inOrder([alice.id, ben.id, cass.id]));
    expect(await seatOf(ben, game.id, ODO)).toBe(ben.id);
    expect(await playerOf(ben, game.id, odoId)).toBe(ben.id);
    // Her save doesn't give the fighter to her either.
    const { db } = server.server.ctx;
    expect(String(db.get('SELECT seats_json FROM saves WHERE id = ?', save.id)?.seats_json)).toContain(
      ben.id,
    );
    expect(await seatOf(ben, game.id, WREN)).toBe(alice.id);
  });

  it('is not lost when the others leave the game', async () => {
    const game = await begin();
    await cass.client.leaveTable(game.id);
    const second = await letIn(game);
    await second.client.leaveTable(game.id);
    await alice.client.leaveTable(game.id);
    expect(memberIds(await ben.client.getTable(game.id))).toEqual([ben.id]);
    expect(await seatOf(ben, game.id, ODO)).toBe(ben.id);
    expect((await ben.client.getTable(game.id)).created_by).toBe(ben.id);
    await ben.client.leaveTable(game.id);
    expect(server.server.ctx.tables.row(game.id)).toBeUndefined();
  });

  it('stays with the other browser once its owner says that it is theirs', async () => {
    const game = await begin();
    const visitor = await letIn(game);
    await ben.client.acceptMovedPlace(game.id);
    expect(await movedOf(ben, game.id)).toEqual([]);
    expect(await seatOf(alice, game.id, ODO)).toBe(visitor.id);
    // What they give away there is theirs to give, and leaving there is leaving.
    await visitor.client.setSeat(game.id, ODO, cass.id);
    await ben.client.takePlaceBack(game.id);
    expect(await seatOf(alice, game.id, ODO)).toBe(cass.id);
    const again = await letIn(game);
    await ben.client.acceptMovedPlace(game.id);
    await again.client.leaveTable(game.id);
    expect(await outcome(ben.client.takePlaceBack(game.id))).toMatch(NOT_IN);
  });

  it("leaves the starter's powers with the starter", async () => {
    const game = await begin(ben);
    const second = await letIn(game);
    const powers = async (user: TestUser) => [
      await outcome(user.client.removeMember(game.id, cass.id)),
      await outcome(user.client.deleteTable(game.id)),
    ];
    for (const user of [second, alice]) expect(await powers(user)).toEqual([REMOVES, DELETES]);
    // Leaving with the place doesn't pass them on either.
    await second.client.leaveTable(game.id);
    expect(await powers(alice)).toEqual([REMOVES, DELETES]);
    await ben.client.takePlaceBack(game.id);
    expect(await outcome(ben.client.removeMember(game.id, cass.id))).toBe('ok');

    // They pass on once the starter lets go: they say the browser is theirs, and it leaves.
    const { invite_code = '' } = await alice.client.getTable(game.id);
    const third = await letIn({ ...game, invite: invite_code });
    await ben.client.acceptMovedPlace(game.id);
    expect((await alice.client.getTable(game.id)).created_by).toBe(ben.id);
    await third.client.leaveTable(game.id);
    expect((await alice.client.getTable(game.id)).created_by).toBe(alice.id);
  });

  it('can move again, and the first to have it wins', async () => {
    const game = await begin();
    const second = await letIn(game);
    const third = await letIn(game, second.id);
    expect(await seatOf(alice, game.id, ODO)).toBe(third.id);
    expect(await movedOf(second, game.id)).toHaveLength(1);
    await second.client.takePlaceBack(game.id);
    expect(await seatOf(alice, game.id, ODO)).toBe(second.id);
    const fourth = await letIn(game, second.id);
    await ben.client.takePlaceBack(game.id);
    expect(await seatOf(alice, game.id, ODO)).toBe(ben.id);
    for (const user of [second, third, fourth]) {
      expect(await movedOf(user, game.id)).toEqual([]);
      expect(await outcome(user.client.takePlaceBack(game.id))).toMatch(NOT_IN);
    }
    // Back through a friend to where it was is the same as taking it back.
    const fifth = await letIn(game);
    await letIn(game, fifth.id, ben.client);
    expect(await seatOf(alice, game.id, ODO)).toBe(ben.id);
    expect(await movedOf(fifth, game.id)).toEqual([]);
  });

  it('outlives the profiles that had it', async () => {
    const game = await begin();
    const owner = await createUser(server, 'Eve');
    await owner.client.joinTable(game.invite);
    const visitor = await letIn(game, owner.id);
    await visitor.client.deleteMe();
    expect(await movedOf(owner, game.id)).toHaveLength(1);
    await owner.client.takePlaceBack(game.id);
    const next = await letIn(game, owner.id);
    await owner.client.deleteMe();
    const table = await next.client.getTable(game.id);
    expect(memberIds(table)).toContain(next.id);
    // A deleted profile leaves no name behind.
    expect(table.earlier_profiles?.map((each) => each.user_id) ?? []).not.toContain(owner.id);
  });
});

describe('what a person who let themselves in could try to keep', () => {
  it('cannot delete or rename the saves from before the move, also after leaving', async () => {
    const game = await begin();
    const save = await ben.client.createSave(game.id, 'By Ben');
    const second = await letIn(game);
    const refused = 'forbidden: Only Ben can rename or delete this save.';
    const tries = async (user: TestUser) => [
      await outcome(user.client.renameSave(game.id, save.id, 'Mine')),
      await outcome(user.client.deleteSave(game.id, save.id)),
    ];
    expect(await tries(second)).toEqual([refused, refused]);
    expect(await tries(alice)).toEqual([refused, refused]);
    await second.client.leaveTable(game.id);
    expect(await tries(alice)).toEqual([refused, refused]);

    await ben.client.takePlaceBack(game.id);
    const { db } = server.server.ctx;
    const stored = db.get('SELECT created_by, seats_json FROM saves WHERE id = ?', save.id);
    expect(stored?.created_by).toBe(ben.id);
    // Leaving clears a member's seats from every save, and these come back with the place.
    expect(String(stored?.seats_json)).toContain(ben.id);
    expect(await tries(alice)).toEqual([refused, refused]);
    expect(await tries(ben)).toEqual(['ok', 'ok']);
  });

  it('leaves the saves to the other browser once the person says that it is theirs', async () => {
    const game = await begin();
    const save = await ben.client.createSave(game.id, 'By Ben');
    const second = await letIn(game);
    await ben.client.acceptMovedPlace(game.id);
    expect(await outcome(second.client.deleteSave(game.id, save.id))).toBe('ok');
  });

  it('gives back the ready-made characters that were replaced or taken off the roster', async () => {
    const game = await gather();
    const { roster } = await ben.client.rollParty(game.id, { count: 2, seed: 41 });
    const [first, last] = roster.slice(-2);
    const second = await letIn(game);
    await second.client.removeFromRoster(game.id, first?.id ?? '');
    const odo = roster.find((entry) => entry.character_id === odoId);
    await second.client.removeFromRoster(game.id, odo?.id ?? '');
    await second.client.rollPartyAgain(game.id, { entry_id: last?.id, seed: 42 });
    await ben.client.takePlaceBack(game.id);
    for (const id of [first?.character_id, last?.character_id, odoId]) {
      expect(await playerOf(ben, game.id, id ?? '')).toBe(ben.id);
      expect(await outcome(ben.client.getCharacter(id ?? ''))).toBe('ok');
    }
  });

  it("does not get the starter's powers when the starter leaves", async () => {
    const game = await begin();
    server.server.ctx.db.run(
      "UPDATE members SET joined_at = '2020-01-01T00:00:00Z' WHERE table_id = ? AND user_id = ?",
      game.id,
      ben.id,
    );
    const second = await letIn(game);
    await alice.client.leaveTable(game.id);
    expect(await outcome(second.client.deleteTable(game.id))).toBe(DELETES);
    expect(await outcome(cass.client.deleteTable(game.id))).toBe(DELETES);
    await ben.client.takePlaceBack(game.id);
    expect(await outcome(ben.client.deleteTable(game.id))).toBe('ok');
  });

  it('does not keep the place in the next game', async () => {
    const game = await begin();
    const second = await letIn(game);
    for (const character_id of [WREN, ODO]) {
      const command = { command_type: 'damage_member', character_id, amount: 1000 } as Command;
      const user = await alice.client.me();
      const { rejections } = await server.server.ctx.game.command(
        game.id,
        user,
        'referee',
        { command },
        'req_force',
      );
      expect(rejections).toEqual([]);
    }
    const next = await second.client.startAgain(game.id);
    expect(next.created_by).toBe(second.id);
    expect(memberIds(next)).not.toContain(ben.id);
    expect(await movedOf(ben, next.id)).toHaveLength(1);

    await ben.client.takePlaceBack(game.id);
    // Pressing the button of the old game leads to the same new game.
    expect((await ben.client.startAgain(game.id)).id).toBe(next.id);
    const table = await ben.client.getTable(next.id);
    expect(memberIds(table)).toEqual(inOrder([alice.id, ben.id, cass.id]));
    expect(table.created_by).toBe(ben.id);
    expect(await outcome(second.client.getTable(next.id))).toMatch(NOT_IN);
  });
});

describe('a place that moves in the middle of something', () => {
  it('takes a battle along, with the declarations', async () => {
    const game = await fight();
    await ben.client.declare(game.id, ODO, { action: 'hold' });
    const visitor = await letIn(game);
    expect((await alice.client.getDeclarations(game.id))?.declared_by).toMatchObject({ [ODO]: visitor.id });
    await visitor.client.declare(game.id, ODO, { action: 'hold' });
    expect(await outcome(ben.client.declare(game.id, ODO, { action: 'hold' }))).toMatch(NOT_IN);
    await ben.client.takePlaceBack(game.id);
    expect((await alice.client.getDeclarations(game.id))?.declared_by).toMatchObject({ [ODO]: ben.id });
    expect(await outcome(visitor.client.declare(game.id, ODO, { action: 'hold' }))).toMatch(NOT_IN);
    await alice.client.declare(game.id, WREN, { action: 'hold' });
    expect((await alice.client.getGame(game.id)).seats.map((seat) => seat.user_id)).toEqual([
      alice.id,
      ben.id,
    ]);
  });

  it('says once that the person is back', async () => {
    const game = await begin();
    await pass(40_000);
    const told = async () =>
      (await lines(alice, game.id))
        .map((line) => line.code)
        .filter((code) => /^member_(away|back|rejoined)$/.test(code));
    expect(await told()).toEqual(['member_away']);
    await pass(130_000);
    const visitor = await letIn(game);
    await Tab.open(server, visitor, game.id);
    expect((await told()).slice().sort()).toEqual(['member_away', 'member_back', 'member_rejoined']);
    expect(server.server.ctx.away.here(game.id)).toContain(visitor.id);
  });

  it("carries the place's say in an open question about a restore", async () => {
    const game = await begin();
    const save = await alice.client.createSave(game.id, 'In town');
    const old = await Tab.open(server, ben, game.id);
    const { question } = await alice.client.askToRestore(game.id, save.id);
    await ben.client.answerRestore(game.id, question?.id ?? '', 'agree');
    await old.close(server, ben, game.id);
    const visitor = await letIn(game);
    const now = () => server.server.ctx.game.restores.question(game.id);
    // The server can't tell that it was this person who agreed.
    expect(now()).toMatchObject({ agreed: [] });
    expect(now()?.waiting.slice().sort()).toEqual([cass.id, visitor.id].sort());
    await cass.client.answerRestore(game.id, question?.id ?? '', 'agree');
    expect(now()?.waiting).toEqual([visitor.id]);
    expect(await outcome(ben.client.answerRestore(game.id, question?.id ?? '', 'refuse'))).toMatch(NOT_IN);
    await visitor.client.answerRestore(game.id, question?.id ?? '', 'agree');
    expect(now()).toBeNull();
    // The restored game's seats and roster follow the place.
    expect(await seatOf(alice, game.id, ODO)).toBe(visitor.id);
    expect(await playerOf(alice, game.id, odoId)).toBe(visitor.id);
  });

  it('ends a question that the person asked', async () => {
    const game = await begin();
    const save = await alice.client.createSave(game.id, 'In town');
    const visitor = await letIn(game);
    await Tab.open(server, visitor, game.id);
    await visitor.client.askToRestore(game.id, save.id);
    await ben.client.takePlaceBack(game.id);
    await waitFor(() => last(game.alice, 'restore_question')?.question === null);
    expect(last(game.alice, 'restore_question')?.ended).toMatchObject({
      reason: 'withdrawn',
      by_user_id: visitor.id,
    });
  });

  it('brings the character of the old profile into the party again after a restore', async () => {
    const game = await gather();
    await ben.client.removeFromRoster(
      game.id,
      (await ben.client.getTable(game.id)).roster.find((entry) => entry.character_id === odoId)?.id ?? '',
    );
    await alice.client.startGame(game.id, { adventure_id: MILL, seed: 5 });
    const early = await alice.client.createSave(game.id, 'Without Odo');
    await ben.client.addGameMember(game.id, odoId);
    const visitor = await letIn(game);
    await cass.client.leaveTable(game.id);
    const { question } = await alice.client.askToRestore(game.id, early.id);
    await visitor.client.answerRestore(game.id, question?.id ?? '', 'agree');
    // Alice has no WebSocket here, so her client hears of the restored game only when it reads it.
    await alice.client.getGame(game.id);
    expect(await playerOf(alice, game.id, odoId)).toBe(visitor.id);
    expect(await outcome(alice.client.addGameMember(game.id, odoId))).toMatch(NOT_IN);
    expect((await visitor.client.addGameMember(game.id, odoId)).accepted).toBe(true);
    await ben.client.takePlaceBack(game.id);
    expect(await seatOf(alice, game.id, ODO)).toBe(ben.id);
  });

  it('ends what the old profile was doing, which stays with its browser', async () => {
    const game = await begin();
    const shown = () => {
      const heard = game.alice.messages.findLast(
        (each) => each.type === 'activities' || each.type === 'snapshot',
      );
      return heard !== undefined && 'activities' in heard ? heard.activities : undefined;
    };
    const visitor = await letIn(game);
    const theirs = await connect(server, visitor, game.id);
    theirs.connection.sendActivity({ kind: 'town_place', place: 'temple', service: null });
    await waitFor(() => shown()?.length === 1);
    expect(shown()).toMatchObject([{ user_id: visitor.id }]);
    await ben.client.takePlaceBack(game.id);
    await waitFor(() => shown()?.length === 0);

    // The steps of a walk come over HTTP, so a member who isn't connected can have one.
    await must(alice, game.id, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
    await must(alice, game.id, { command_type: 'move_party', direction: 'east' });
    const walk = {
      id: randomUUID(),
      dungeon_id: 'mill',
      level_number: 1,
      to: { kind: 'way_out' as const },
    };
    const step = () =>
      ben.client.sendCommand(
        game.id,
        { command_type: 'move_party', direction: 'west' } as never,
        undefined,
        walk,
      );
    expect((await step()).rejections).toEqual([]);
    await waitFor(() => shown()?.length === 1);
    const second = await letIn(game);
    await waitFor(() => shown()?.length === 0);
    expect(await outcome(step())).toMatch(NOT_IN);
    expect(server.server.ctx.activities.others(game.id, second.id)).toEqual([]);
    // The walk is over for good, also when its owner is back.
    await ben.client.takePlaceBack(game.id);
    expect(await outcome(step())).toMatch(/^walk_stopped:/);
  });

  it('refuses an order that waited while the place moved', async () => {
    const game = await begin();
    const visitor = await letIn(game);
    let release = (): void => undefined;
    const { game: service } = server.server.ctx;
    const held = service.locked(game.id, () => new Promise<void>((resolve) => (release = resolve)));
    // Both wait for the lock, and the order comes second.
    const back = ben.client.takePlaceBack(game.id);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const order = outcome(
      visitor.client.sendCommand(game.id, { command_type: 'enter_dungeon', dungeon_id: 'mill' } as never),
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    release();
    await Promise.all([held, back]);
    expect(await order).toMatch(NOT_IN);
    expect((await alice.client.getGame(game.id)).mode).toBe('town');
  });

  it('takes a ready-made character along', async () => {
    const game = await gather();
    const { roster } = await ben.client.rollParty(game.id, { count: 1, seed: 41 });
    const made = roster.at(-1)?.character_id ?? '';
    const owner = () =>
      server.server.ctx.db.get('SELECT owner_user_id FROM characters WHERE id = ?', made)?.owner_user_id;
    const visitor = await letIn(game);
    expect(owner()).toBe(visitor.id);
    expect(await playerOf(alice, game.id, made)).toBe(visitor.id);
    await alice.client.startGame(game.id, { adventure_id: MILL, seed: 5 });
    expect(await seatOf(alice, game.id, 'character-0003')).toBe(visitor.id);
    await visitor.client.leaveTable(game.id);
    await ben.client.takePlaceBack(game.id);
    expect(owner()).toBe(ben.id);
    expect(await seatOf(alice, game.id, 'character-0003')).toBe(ben.id);
  });
});
