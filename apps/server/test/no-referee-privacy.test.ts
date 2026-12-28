import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { isProblem } from '@bxvtt/shared/client';
import type { GameState, ServerMessage, User } from '@bxvtt/shared/protocol';
import { BxapiProblem } from '../src/bxapi';
import type { TestConnection, TestServer, TestUser } from './helpers';
import {
  addNewCharacter,
  BXAPI_URL,
  connect,
  createCharacter,
  createGame,
  createUser,
  findRefereeData,
  startGamesAsBefore,
  startServer,
  viewHere,
  waitFor,
  commandFor,
  ORDER_HEADERS,
} from './helpers';
import {
  fieldsIn,
  FOR_THE_REFEREE,
  markedAdventure,
  MARKER,
  NOT_FOR_THE_REFEREE,
  OF_A_MAP,
  textFieldsOfAdventures,
} from './no-referee-adventure';
import { stockingLeaks } from './stocking-markers';

const ADVENTURE_ID = 'sample:mill';
/** The seed of each session. No other number at the table is like it, so the scan can look for it as text. */
const SEED = 715_202_612_239;

/**
 * Who may use each route of one table in a game with no referee: any member, the member who started the game alone, or
 * nobody, because the route is a referee's. A new route fails the test until someone adds it here. A route that opens to
 * the members moves out of `referee`. The play below must get an answer from every route that isn't a referee's, so a
 * mistake in what the route sends reaches the scan.
 */
const ROUTES: Record<string, 'member' | 'starter' | 'referee'> = {
  'GET /api/tables/:tableId': 'member',
  'PATCH /api/tables/:tableId': 'member',
  'DELETE /api/tables/:tableId': 'starter',
  'POST /api/tables/:tableId/invite-code': 'member',
  'POST /api/tables/:tableId/again': 'member',
  'POST /api/tables/:tableId/leave': 'member',
  'PUT /api/tables/:tableId/away': 'member',
  'PATCH /api/tables/:tableId/members/:userId': 'referee',
  'DELETE /api/tables/:tableId/members/:userId': 'starter',
  'POST /api/tables/:tableId/roster': 'member',
  'PUT /api/tables/:tableId/roster': 'member',
  'DELETE /api/tables/:tableId/roster/:entryId': 'member',
  'PUT /api/tables/:tableId/roster/:entryId/player': 'member',
  'PUT /api/tables/:tableId/roster/:entryId/name': 'member',
  'POST /api/tables/:tableId/roster/roll': 'member',
  'POST /api/tables/:tableId/roster/roll-again': 'member',
  'POST /api/tables/:tableId/ability-rolls': 'member',
  'GET /api/tables/:tableId/ability-rolls/current': 'member',
  'POST /api/tables/:tableId/generate/:kind': 'referee',
  'GET /api/tables/:tableId/adventures': 'member',
  'POST /api/tables/:tableId/adventures': 'referee',
  'POST /api/tables/:tableId/adventures/validate': 'referee',
  'POST /api/tables/:tableId/adventures/roll': 'referee',
  'POST /api/tables/:tableId/adventures/rolled': 'referee',
  'DELETE /api/tables/:tableId/adventures/:adventureId': 'referee',
  'GET /api/tables/:tableId/adventures/:adventureId/document': 'referee',
  'GET /api/tables/:tableId/adventures/:adventureId/stocking': 'referee',
  'POST /api/tables/:tableId/adventures/:adventureId/read': 'referee',
  'GET /api/tables/:tableId/game': 'member',
  'POST /api/tables/:tableId/game': 'member',
  'DELETE /api/tables/:tableId/game': 'referee',
  'POST /api/tables/:tableId/game/commands': 'member',
  'POST /api/tables/:tableId/game/members': 'referee',
  'POST /api/tables/:tableId/game/members/:memberId/remove': 'referee',
  'GET /api/tables/:tableId/game/events': 'member',
  'GET /api/tables/:tableId/game/referee': 'referee',
  'GET /api/tables/:tableId/game/adventure': 'referee',
  'GET /api/tables/:tableId/game/stocking': 'referee',
  'GET /api/tables/:tableId/game/rules/spells/:spellId': 'member',
  'PUT /api/tables/:tableId/game/seats/:memberId': 'member',
  'GET /api/tables/:tableId/game/battle-end': 'member',
  'GET /api/tables/:tableId/game/declarations': 'member',
  'PUT /api/tables/:tableId/game/declarations/:memberId': 'member',
  'DELETE /api/tables/:tableId/game/declarations/:memberId': 'member',
  'POST /api/tables/:tableId/game/declarations/preview': 'member',
  'POST /api/tables/:tableId/game/declarations/check': 'member',
  'POST /api/tables/:tableId/game/declarations/resolve': 'member',
  'POST /api/tables/:tableId/game/declarations/hold-for-away': 'member',
  'GET /api/tables/:tableId/game/tactical': 'member',
  'PUT /api/tables/:tableId/game/tactical/declarations/:memberId': 'member',
  'DELETE /api/tables/:tableId/game/tactical/declarations/:memberId': 'member',
  'PUT /api/tables/:tableId/game/tactical/guards/:memberId': 'member',
  'POST /api/tables/:tableId/game/tactical/round': 'member',
  'POST /api/tables/:tableId/game/tactical/area-preview': 'member',
  'GET /api/tables/:tableId/saves': 'member',
  'POST /api/tables/:tableId/saves': 'member',
  'PATCH /api/tables/:tableId/saves/:saveId': 'member',
  'DELETE /api/tables/:tableId/saves/:saveId': 'member',
  'POST /api/tables/:tableId/saves/:saveId/restore': 'member',
  'POST /api/tables/:tableId/restore-question/:questionId/answer': 'member',
  'POST /api/tables/:tableId/order-questions': 'member',
  'POST /api/tables/:tableId/order-questions/:questionId/answer': 'member',
  'GET /api/tables/:tableId/saves/:saveId/document': 'referee',
  'GET /api/tables/:tableId/feed': 'member',
  'POST /api/tables/:tableId/feed': 'member',
  'GET /api/tables/:tableId/annotations': 'member',
  'POST /api/tables/:tableId/annotations': 'member',
  'DELETE /api/tables/:tableId/annotations/:annotationId': 'member',
  'POST /api/tables/:tableId/annotations/clear': 'referee',
  'GET /api/tables/:tableId/notes/:kind': 'member',
  'PUT /api/tables/:tableId/notes/:kind': 'member',
  'GET /api/tables/:tableId/rejoin-requests': 'member',
  'POST /api/tables/:tableId/rejoin-requests/:requestId/approve': 'member',
  'POST /api/tables/:tableId/rejoin-requests/:requestId/decline': 'member',
  // These two answer someone who was a member until their place moved.
  'POST /api/tables/:tableId/moved-place/take-back': 'member',
  'POST /api/tables/:tableId/moved-place/accept': 'member',
};

/**
 * Every other route, and whether it has an answer for a member of a game with no referee. The outgoing check covers
 * only `/api/adventures` of them, because no other is about an adventure or one table, so the play below asks each one while a game runs. A new route fails
 * the test until someone adds it here.
 */
const OTHER_ROUTES: Record<string, 'answers' | 'frames'> = {
  'GET /api/health': 'answers',
  'POST /api/users': 'answers',
  'GET /api/users/me': 'answers',
  'PATCH /api/users/me': 'answers',
  'DELETE /api/users/me': 'answers',
  'GET /api/users/me/table-defaults': 'answers',
  'PUT /api/users/me/table-defaults': 'answers',
  'DELETE /api/users/me/table-defaults': 'answers',
  'POST /api/users/me/sign-out': 'answers',
  'POST /api/users/me/sign-out-others': 'answers',
  'POST /api/users/me/return-links': 'answers',
  'DELETE /api/users/me/return-links': 'answers',
  'POST /api/users/me/return-links/revoke': 'answers',
  'POST /api/return-links/lookup': 'answers',
  'POST /api/return-links/sign-in': 'answers',
  'GET /api/tables': 'answers',
  'POST /api/tables': 'answers',
  'POST /api/join': 'answers',
  'GET /api/ability-rolls/:rollId': 'answers',
  'POST /api/characters/preview': 'answers',
  'GET /api/ability-rolls/:rollId/starting-rolls': 'answers',
  'GET /api/ability-rolls/:rollId/adjustment-limits': 'answers',
  'POST /api/ability-rolls/:rollId/hit-points': 'answers',
  'POST /api/ability-rolls/:rollId/gold': 'answers',
  'POST /api/characters/check': 'answers',
  'POST /api/characters': 'answers',
  'GET /api/characters': 'answers',
  'GET /api/characters/:characterId': 'answers',
  'DELETE /api/characters/:characterId': 'answers',
  'GET /api/rules/license': 'answers',
  'GET /api/rules/tables/dungeon-design': 'answers',
  'GET /api/rules/*': 'answers',
  'POST /api/dice/roll': 'answers',
  'GET /api/rulesets': 'answers',
  'GET /api/adventures': 'answers',
  'GET /api/adventures/:adventureId': 'answers',
  'POST /api/adventures': 'answers',
  'POST /api/adventures/roll': 'answers',
  'DELETE /api/adventures/:adventureId': 'answers',
  'GET /api/catalogs/:catalog': 'answers',
  'POST /api/rejoin/lookup': 'answers',
  'POST /api/rejoin': 'answers',
  'POST /api/rejoin/:requestId/status': 'answers',
  // The frames of `FRAMES`.
  'GET /ws': 'frames',
  'POST /api/rejoin/:requestId/cancel': 'answers',
};

/** Whether each kind of frame must reach a member during the play below. A new kind doesn't compile until it's here. */
const FRAMES: Record<ServerMessage['type'], boolean> = {
  snapshot: true,
  presence: true,
  table: true,
  game: true,
  feed: true,
  declarations: true,
  tactical: true,
  annotations: true,
  ping: true,
  notes: true,
  notice: true,
  heartbeat: true,
  // Only a person's own pages receive it, and the play never waits so long.
  idle_check: false,
  error: true,
  removed: true,
  rejoin_requests: true,
  activities: true,
  walk_stopped: true,
  restore_question: true,
  order_questions: true,
};

/** The parts of a marked adventure file that the test breaks. */
interface MarkedFile {
  payload: {
    dungeons: { levels: { areas: Record<string, unknown>[] }[] }[];
    triggers: Record<string, unknown>[];
    monsters: unknown[];
  };
}

/** The parts of a rolled dungeon that the test marks. */
interface RolledAnswer {
  hidden_room_ids: unknown;
  lair_room_ids: unknown;
  levels: unknown;
  document: {
    payload: {
      town: Record<string, unknown>;
      referee_sections: unknown;
      dungeons: (Record<string, unknown> & { levels: { areas: object[] }[] })[];
    };
  };
}

/**
 * Two people play a marked adventure with no referee, once with battles in rounds and once with a battle on a grid. The
 * test records every HTTP body and every frame that either of them receives.
 */
describe.each([
  ['a game with no referee', 'absent'],
  ['a game with no referee that began on an older release', 'present'],
] as const)('what the members of %s receive', (_kind, referee) => {
  let server: TestServer;
  let alice: TestUser;
  let bob: TestUser;
  let aliceUser: User;
  /** The marked adventure, as a file. */
  let file: string;
  /** The games that the members played. */
  const games: string[] = [];
  /** Every frame that either member received, as text. */
  const frames: string[] = [];
  const connections: TestConnection[] = [];
  /** The type of every command that the server sent to bxapi, and `members` if it added a stored character. */
  const posted = new Set<string>();

  /** The body of one request, as the server sent it, added to what Alice or Bob received. */
  const request = async (user: TestUser, method: string, path: string, body?: unknown) => {
    const response = await fetch(`${server.url}${path}`, {
      method,
      headers: {
        ...ORDER_HEADERS,
        authorization: `Bearer ${user.token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    user.received.push(text);
    if (response.ok) user.succeeded.push(`${method} ${new URL(response.url).pathname}`);
    return { status: response.status, text };
  };

  /**
   * Does something that a later change opens to the members. While the route refuses them, the test calls the service
   * that the route calls, and scans the answer that the route would send. When the route opens, the first call works,
   * and its body is scanned like any other.
   */
  const throughRouteOrService = async <T>(route: () => Promise<T>, service: () => Promise<T>): Promise<T> => {
    try {
      return await route();
    } catch (error) {
      if (!isProblem(error, 'referee_required')) throw error;
      const answer = await service();
      alice.received.push(JSON.stringify(answer ?? null));
      return answer;
    }
  };

  const start = (tableId: string, adventure_id = ADVENTURE_ID) =>
    alice.client.startGame(tableId, { adventure_id, seed: SEED });

  /**
   * Creates the game, brings Bob in, and gives each of them a fighter. Then they do everything that members do before the
   * start, and leave the party as it was.
   *
   * @param byDefaults - Whether the game plays by Alice's default settings.
   */
  const gather = async (adventure_id = ADVENTURE_ID, byDefaults = false): Promise<string> => {
    const table = byDefaults
      ? await alice.client.createTable({ kind: 'no_referee', adventure_id })
      : await createGame(alice, adventure_id);
    games.push(table.id);
    await bob.client.joinTable(table.invite_code);
    for (const [user, name, seed] of [
      [alice, 'Wren', 21],
      [bob, 'Odo', 24],
    ] as const) {
      const character = await createCharacter(user, name, 'fighter', seed, table.id);
      await user.client.addToRoster(table.id, character.id);
      connections.push(await connect(server, user, table.id));
    }
    const { roster } = await bob.client.getTable(table.id);
    const [wren, odo] = roster.map((entry) => entry.id);
    if (wren === undefined || odo === undefined) throw new Error('A character is missing from the roster.');
    // Each reads the sheet of the other's character.
    expect((await bob.client.getCharacter(roster[0]?.character_id ?? '')).name).toBe('Wren');
    await bob.client.reorderRoster(table.id, [odo, wren]);
    await bob.client.reorderRoster(table.id, [wren, odo]);
    await alice.client.setRosterPlayer(table.id, wren, bob.id);
    await bob.client.setRosterPlayer(table.id, wren, alice.id);
    const rolled = (await bob.client.rollParty(table.id, { count: 1, seed: 41 })).roster[2]?.id ?? '';
    await bob.client.rollPartyAgain(table.id, { entry_id: rolled, seed: 42 });
    await bob.client.renameRosterEntry(table.id, rolled, 'Maud');
    await bob.client.removeFromRoster(table.id, rolled);
    await bob.client.updateTable(table.id, { settings: { sub_par_restart: true } });
    await bob.client.regenerateInviteCode(table.id);
    return table.id;
  };

  /** Sends a command that has to be accepted. */
  const must = async (
    user: TestUser,
    tableId: string,
    command: Record<string, unknown>,
  ): Promise<GameState> => {
    const result = await user.client.sendCommand(tableId, command as never);
    expect(result.rejections, JSON.stringify(command)).toEqual([]);
    return result.game;
  };

  /** Takes the party from the town to the goblin in the store, past both traps and the lever. */
  const walkToTheStore = async (tableId: string): Promise<GameState> => {
    await askTheMiller(tableId);
    await tellEachOther(tableId);
    await must(alice, tableId, { command_type: 'move_party', direction: 'east' });
    await must(bob, tableId, { command_type: 'move_party', direction: 'east' });
    const beside = await partFromTheKeeper(tableId);
    const pulled = await must(bob, tableId, {
      command_type: 'use_feature',
      feature_id: viewHere(beside)?.features[0]?.id,
    });
    expect(pulled.view.journal.map((entry) => entry.text)).toContain('The sluice gate grinds open.');
    // The act's ID and the curse's are the referee's. The players get a handle for each, and the curse's label.
    const stone = viewHere(pulled)?.features[1];
    // The fourth use waits for a flag, so nobody reads its label, and the party can't pay for the third.
    expect(stone?.uses.map((use) => use.label)).toEqual([
      'Turn the stone',
      'Read the marks',
      'Gild the stone',
    ]);
    const gild = { command_type: 'use_feature', feature_id: stone?.id, use_id: stone?.uses[2]?.id };
    const { rejections } = await alice.client.sendCommand(tableId, gild as never);
    expect(rejections).toMatchObject([
      { code: 'exploration.feature.cannot_pay', params: { refusal: 'The party has no such gold.' } },
    ]);
    const cursed = await must(bob, tableId, {
      command_type: 'use_feature',
      feature_id: stone?.id,
      use_id: stone?.uses[1]?.id,
    });
    expect(new Set(cursed.view.effects.map((effect) => effect.label))).toContain('The miller’s curse');
    return must(alice, tableId, { command_type: 'move_party', direction: 'east' });
  };

  /** Meets the calm keeper beside the lever, parts from them, goes up to them, and parts again. */
  const partFromTheKeeper = async (tableId: string): Promise<GameState> => {
    const words = {
      description: 'A keeper oils the axle.',
      stance: 'friendly',
      groups: [{ label: 'weir-keeper', intro: 'A keeper with oil on both sleeves.' }],
    };
    expect((await alice.client.getGame(tableId)).view.encounter).toMatchObject(words);
    const parted = await must(bob, tableId, { command_type: 'part_ways' });
    // Everyone reads the group and its line in the room, and nobody the group behind the stuck door.
    expect(
      parted.view.explored.flatMap((level) => level.areas).filter((area) => area.groups.length > 0),
    ).toMatchObject([{ name: 'Wheel room', groups: words.groups, groups_description: words.description }]);
    expect((await must(alice, tableId, { command_type: 'approach' })).view.encounter).toMatchObject(words);
    return must(alice, tableId, { command_type: 'part_ways' });
  };

  /** Reads about someone in the town, asks them something, and tries an act that the party can't pay for. */
  const askTheMiller = async (tableId: string): Promise<void> => {
    const { town_features: people, town_offered_services: places } = (await alice.client.getGame(tableId))
      .view;
    const [miller] = people;
    // The second place in the town waits for a flag, so nobody hears of it.
    expect(people.map((person) => person.description)).toEqual(['The miller sits on a sack.']);
    expect(places.map((place) => place.name)).toEqual(['The chandler', 'The green']);
    // The third act waits for a flag, so nobody hears of it.
    expect(miller?.uses.map((use) => use.label)).toEqual(['Ask about the mill', 'Buy the mill']);
    const use = (index: number) => ({
      command_type: 'use_feature' as const,
      feature_id: miller?.id ?? '',
      use_id: miller?.uses[index]?.id ?? '',
    });
    await must(alice, tableId, use(0));
    const { rejections } = await bob.client.sendCommand(tableId, use(1));
    expect(rejections.map((rejection) => rejection.code)).toEqual(['exploration.feature.cannot_pay']);
  };

  /**
   * Takes the party from the town into the mill while the two see what the other is doing: Bob opens a place in town,
   * Alice sets out on a walk that Bob stops, and Alice tries something that the game refuses. Then she sends a step of
   * the stopped walk, and an action that comes after one of Bob's.
   */
  const tellEachOther = async (tableId: string): Promise<void> => {
    const [alices, bobs] = connections.slice(-2);
    const count = (type: ServerMessage['type']) =>
      alices?.messages.filter((message) => message.type === type).length ?? 0;
    bobs?.connection.sendActivity({ kind: 'town_place', place: 'temple', service: null });
    await waitFor(() => count('activities') > 0);
    await must(alice, tableId, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
    // Everyone hears of the door that Alice can't open, and nobody of the one that nobody has tried.
    const south = { command_type: 'open_door', direction: 'south' } as const;
    const { accepted, game } = await alice.client.sendCommand(tableId, south);
    const marks = [{ dungeon_id: 'mill', level_number: 1, edge: '0,1:north', mark: 'stuck' }];
    expect([accepted, game.door_marks]).toEqual([false, marks]);
    const lastGame = () => bobs?.messages.findLast((message) => message.type === 'game')?.game;
    await waitFor(() => lastGame()?.door_marks?.length === 1);
    expect(lastGame()?.door_marks).toEqual(marks);
    const walk = {
      id: randomUUID(),
      dungeon_id: 'mill',
      level_number: 1,
      to: { kind: 'way_out' },
    } as const;
    const wall = { command_type: 'move_party', direction: 'north' } as const;
    await alice.client.sendCommand(tableId, wall, undefined, walk);
    await alice.client.sendCommand(tableId, { command_type: 'set_party_columns', columns: 9 });
    const next = { ...walk, id: randomUUID() };
    const east = { command_type: 'move_party', direction: 'east' } as const;
    const { revision } = await alice.client.sendCommand(tableId, east, undefined, next);
    bobs?.connection.stopWalk(alice.id, next.id);
    await waitFor(() => count('walk_stopped') > 0);
    const late = alice.client.sendCommand(tableId, east, revision, next);
    await expect(late).rejects.toMatchObject({ problem: { code: 'walk_stopped', stopped_by: bob.id } });
    await must(bob, tableId, { command_type: 'move_party', direction: 'west' });
    const crossed = alice.client.sendCommand(tableId, east, revision);
    await expect(crossed).rejects.toMatchObject({
      problem: { code: 'revision_conflict', acted_first: { user_id: bob.id } },
    });
    const { entries } = await bob.client.getFeed(tableId, { limit: 20 });
    expect(entries.some((entry) => entry.kind === 'system' && entry.code === 'action_refused')).toBe(true);
  };

  /** What bxapi recorded for a referee in a session, as text. */
  const refereeEvents = async (sessionId: string): Promise<string> =>
    JSON.stringify(
      await server.server.ctx.bxapi.get(`/v1/sessions/${sessionId}/events`, {
        visibility: 'referee',
        limit: 500,
      }),
    );

  beforeAll(async () => {
    const goblin = (await (await fetch(`${BXAPI_URL}/v1/rules/monsters/goblin`)).json()) as Record<
      string,
      unknown
    >;
    file = markedAdventure(goblin, { calmKeeper: true });
    server = await startServer({}, { 'mill.json': file });
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
    aliceUser = await alice.client.me();
    // By hand and not as a mock, because the play restores every mock.
    const { bxapi } = server.server.ctx;
    const send = bxapi.request.bind(bxapi);
    bxapi.request = (method, path, options) => {
      const route =
        method === 'POST' ? /^\/v1\/sessions\/[^/]+\/(commands|members)$/.exec(path)?.[1] : undefined;
      if (route === 'members') posted.add(route);
      if (route === 'commands')
        posted.add((JSON.parse(options?.rawBody ?? '{}') as { command_type: string }).command_type);
      return send(method, path, options);
    };
    if (referee === 'present') startGamesAsBefore(server);
  });

  afterAll(async () => {
    for (const connection of connections) connection.close();
    await server.close();
  });

  it('plays an adventure with a marker in every field for the referee', async () => {
    const known = [FOR_THE_REFEREE, NOT_FOR_THE_REFEREE, OF_A_MAP].flatMap(fieldsIn);
    // A field that bxapi added is in none of the lists. Decide who reads it, and give a referee's field a marker.
    expect(textFieldsOfAdventures().sort()).toEqual(known.sort());
    // A referee does receive the markers, so the scans below look for something real.
    const table = await alice.client.createTable({ name: 'With a referee' });
    const { text } = await request(
      alice,
      'GET',
      `/api/tables/${table.id}/adventures/${encodeURIComponent(ADVENTURE_ID)}/document`,
    );
    for (const field of fieldsIn(FOR_THE_REFEREE)) {
      expect(text).toContain(`${MARKER}${field.replace('.', '-')}-`);
    }
    // Alice was that table's referee, so what she received there isn't part of the game.
    alice.received.length = 0;
  });

  it('plays with battles in rounds, a save, a restore, and the end', async () => {
    const tableId = await gather();
    const started = await start(tableId);
    expect(started).toMatchObject({ referee: null });
    expect(started).not.toHaveProperty('started_unread');

    // A stored character no longer joins a game in progress, and a new one does and stays in town again.
    const rolled = await must(bob, tableId, { command_type: 'roll_recruit' });
    expect(rolled.view.town_recruit?.classes.length).toBeGreaterThan(0);
    const { game: joined } = await addNewCharacter(bob, tableId, 'Mira', {
      class_id: 'magic_user',
      starting_spell_ids: ['sleep'],
    });
    expect(joined.seats.at(-1)).toEqual({ member_id: 'character-0003', name: 'Mira', user_id: bob.id });
    await bob.client.getSessionSpell(tableId, 'sleep');
    await must(bob, tableId, { command_type: 'leave_behind', character_id: 'character-0003' });
    await alice.client.setSeat(tableId, 'character-0001', bob.id);
    await bob.client.setSeat(tableId, 'character-0001', alice.id);

    // Hire a retainer in town.
    const { view } = await must(alice, tableId, { command_type: 'seek_retainers' });
    let party = view.party.length;
    for (const applicant of view.town_applicants) {
      if (party > view.party.length) break;
      const offer = await alice.client.sendCommand(tableId, {
        command_type: 'offer_retainer',
        character_id: 'character-0001',
        applicant_id: applicant.id,
        wage_cp_per_day: 100,
        treasure_share_pct: 50,
      });
      party = offer.game.view.party.length;
    }
    expect(party).toBe(view.party.length + 1);
    expect((await walkToTheStore(tableId)).mode).toBe('encounter');
    // The author's words for a trap, a hazard, and a lasting effect reach the players, without the ID of any.
    const { entries } = await bob.client.getFeed(tableId, { limit: 100 });
    const told = entries.flatMap((entry) => (entry.kind === 'game' ? entry.events : []));
    const sprung = told.find((event) => event.code === 'exploration.trap.sprung');
    expect(sprung).toMatchObject({ narrative: 'The stones slide from under you.' });
    expect(sprung).not.toHaveProperty('trap_ref');
    expect(told.find((event) => event.event_type === 'hazard_applied')).toMatchObject({
      narrative: 'The stone grows cold.',
    });
    const laid = told.filter((event) => event.event_type === 'lasting_modifier');
    expect(new Set(laid.map((event) => `${event.code} ${event.label}`))).toEqual(
      new Set([
        'party.modifier.laid The miller’s curse',
        'party.modifier.laid The river’s curse',
        'party.modifier.lifted The river’s curse',
      ]),
    );
    expect(laid.every((event) => event.modifier_id === '' && event.modifier_handle !== '')).toBe(true);
    const save = await bob.client.createSave(tableId, 'Before the fight');
    let game = await must(alice, tableId, { command_type: 'engage_battle' });
    expect(game.mode).toBe('battle');
    for (let round = 0; round < 20 && game.mode === 'battle'; round += 1) {
      const goblin = game.view.encounter?.groups[0];
      const target_group_id = goblin?.id ?? '';
      if (round === 0) {
        const close = { action: 'move', move: 'close', target_group_id } as const;
        await alice.client.declare(tableId, 'character-0001', close);
        await alice.client.clearDeclaration(tableId, 'character-0001');
        await alice.client.checkDeclaration(tableId, 'character-0001', close);
        await alice.client.previewCandidates(tableId, [
          {
            member_id: 'character-0001',
            declaration: { action: 'attack' },
            target_field: 'target_group_id',
            target_ids: [target_group_id],
          },
        ]);
        await alice.client.getDeclarations(tableId);
        await bob.client.setAway(tableId, true);
        await alice.client.holdForAway(tableId, 0);
        await bob.client.setAway(tableId, false);
        // The round doesn't resolve by itself this time, so a member resolves it.
        vi.spyOn(server.server.ctx.game, 'executeLocked').mockRejectedValueOnce(new Error('No answer.'));
      }
      // The first round closes with the goblin, and then the front rank strikes at it. The round resolves with the
      // last member's action.
      for (const member of game.view.encounter?.declarers ?? []) {
        await (member === 'character-0002' ? bob : alice).client.declare(
          tableId,
          member,
          round === 0
            ? { action: 'move', move: 'close', target_group_id }
            : goblin?.front_rank.includes(member) === true
              ? { action: 'attack', target_group_id, weapon_id: 'sword' }
              : { action: 'hold' },
        );
      }
      if (round === 0) {
        vi.restoreAllMocks();
        const resolved = await bob.client.resolveRound(tableId);
        expect(resolved).toMatchObject({ accepted: true, game: { referee: null } });
      }
      game = await alice.client.getGame(tableId);
    }
    expect(game.mode).toBe('exploring');
    await bob.client.getBattleEnd(tableId);
    await bob.client.listEvents(tableId, { limit: 500 });
    await bob.client.getFeed(tableId, { limit: 100 });

    // What the engine told a referee about the walk really holds the markers.
    const forReferee = await refereeEvents(started.session_id);
    for (const field of ['TriggerSpec-id', 'NarrativeBlock-fired', 'SetFlag-key', 'IncrementFlag-key']) {
      expect(forReferee).toContain(MARKER + field);
    }

    // Bob refuses the first question and agrees to the second.
    const first = await alice.client.askToRestore(tableId, save.id);
    await bob.client.answerRestore(tableId, first.question?.id ?? '', 'refuse');
    const second = await alice.client.askToRestore(tableId, save.id);
    await bob.client.answerRestore(tableId, second.question?.id ?? '', 'agree');
    expect((await alice.client.getGame(tableId)).mode).toBe('encounter');
    // With Bob away, Alice restores at once, and the answer is the game.
    await bob.client.setAway(tableId, true);
    const { game: restored } = await alice.client.askToRestore(tableId, save.id);
    await bob.client.setAway(tableId, false);
    expect(restored).toMatchObject({ mode: 'encounter', referee: null });
    expect(restored).not.toHaveProperty('started_unread');
    // Every state has the number of its game, and an order for the game before the restores is refused.
    expect([started.game_number, restored?.game_number]).toEqual([1, 3]);
    const late = await request(alice, 'POST', `/api/tables/${tableId}/game/commands`, {
      command: { command_type: 'engage_battle' },
      game_number: started.game_number,
    });
    expect(late.text).toContain('"revision_conflict"');

    await readWhileUnreadable(tableId);

    // Bob asks for a word with the goblin from Alice's character, who says no and then has it.
    const talk = { command_type: 'parley', character_id: 'character-0001' } as const;
    const no = await bob.client.askOrder(tableId, talk);
    await alice.client.answerOrder(tableId, no.question.id, 'refuse');
    const yes = await bob.client.askOrder(tableId, talk);
    const { result } = await alice.client.answerOrder(tableId, yes.question.id, 'agree');
    expect(result).toMatchObject({ accepted: true, game: { referee: null } });

    // Everything else that sends a frame.
    const level = { dungeon_id: 'mill', level_number: 1 };
    await alice.client.postFeed(tableId, { text: 'The gate is open.' });
    await bob.client.postFeed(tableId, { text: '/roll 1d6 for luck' });
    const pin = await bob.client.createAnnotation(tableId, {
      ...level,
      kind: 'pin',
      x: 1.5,
      y: 0.5,
      text: 'A trap',
      visibility: 'everyone',
    });
    await alice.client.getAnnotations(tableId, level);
    await bob.client.deleteAnnotation(tableId, pin.id);
    await bob.client.renameSave(tableId, save.id, 'Before the goblin');
    await alice.client.listSaves(tableId);
    await bob.client.deleteSave(tableId, save.id);
    await alice.client.getNotes(tableId, 'party');
    await alice.client.updateNotes(tableId, 'party', 'The gate is open.', 0);
    connections.at(-1)?.connection.sendPing({ ...level, x: 1.5, y: 0.5 });
    await rawFrames(tableId);

    await throughRouteOrService(
      () => alice.client.endGame(tableId),
      () => server.server.ctx.game.end(tableId, aliceUser, server.server.ctx.tables.gameNumber(tableId)),
    );
    await waitFor(() =>
      connections.every((each) =>
        each.messages.some((message) => message.type === 'game' && message.game === null),
      ),
    );
    expect((await alice.client.getTable(tableId)).phase).toBe('lobby');
  });

  /**
   * Reads the game while bxapi can't, with a marker in bxapi's answer. The members receive the mark of an unreadable game,
   * the refusal, and a snapshot with no game.
   */
  const readWhileUnreadable = async (tableId: string): Promise<void> => {
    const { bxapi, game } = server.server.ctx;
    const answer = { code: 'session_unreadable', detail: `${MARKER}session` };
    vi.spyOn(bxapi, 'get').mockRejectedValue(new BxapiProblem(500, answer as never, null));
    game['live'].delete(tableId);
    const refused = await request(alice, 'GET', `/api/tables/${tableId}/game`);
    expect(refused.text).toContain('"game_unreadable"');
    expect((await request(bob, 'GET', `/api/tables/${tableId}`)).text).toContain('"unreadable":true');
    const late = await connect(server, bob, tableId);
    expect(late.messages[0]).toMatchObject({ game: null, table: { game: { unreadable: true } } });
    connections.unshift(late);
    vi.restoreAllMocks();
    expect((await alice.client.getGame(tableId)).referee).toBeNull();
  };

  /** Opens a plain socket, to receive the answers that go to one connection: a heartbeat and an error. */
  const rawFrames = async (tableId: string): Promise<void> => {
    const socket = new WebSocket(server.wsUrl);
    const received: string[] = [];
    socket.addEventListener('message', (event) => received.push(String(event.data)));
    await new Promise((resolve) => socket.addEventListener('open', resolve));
    const auth = JSON.stringify({ type: 'auth', token: bob.token, table_id: tableId });
    socket.send(auth);
    await waitFor(() => received.length > 0);
    socket.send(JSON.stringify({ type: 'heartbeat' }));
    socket.send(auth);
    await waitFor(() => received.some((text) => text.includes('"type":"error"')));
    socket.close();
    frames.push(...received);
  };

  it('plays an added file with a battle on a grid, and refuses every route for a referee', async () => {
    await alice.client.setTableDefaults(await tacticalDefaults(alice));
    const { adventure } = await alice.client.addPlayableAdventure(JSON.parse(file));
    const tableId = await gather(adventure.id, true);
    await start(tableId, adventure.id);
    await walkToTheStore(tableId);
    let game = await must(alice, tableId, { command_type: 'engage_battle' });
    expect(game.mode).toBe('tactical');
    await bob.client.declareTactical(tableId, 'character-0002', {});
    await bob.client.getTactical(tableId);
    await bob.client.clearTacticalDeclaration(tableId, 'character-0002');
    game = (await alice.client.openTacticalRound(tableId)).game;
    await bob.client.chooseGuard(tableId, 'character-0002', null, {
      revision: game.revision,
      round: game.view.encounter?.tactical?.round ?? null,
    });
    for (let turn = 0; turn < 4 && game.mode === 'tactical'; turn += 1) {
      if ((game.view.encounter?.tactical?.acting.length ?? 0) === 0) break;
      const acting = game.view.encounter?.tactical?.acting[0];
      const user = acting === 'character-0002' ? bob : alice;
      if (turn === 0 && acting !== undefined) {
        await user.client.previewTacticalArea(tableId, { character_id: acting, action: 'attack' });
      }
      game = await must(user, tableId, { command_type: 'end_tactical_turn' });
    }

    await useEveryOtherRoute(tableId);
    await startAgain();

    expect([...server.server.routes].sort()).toEqual(
      [...Object.keys(ROUTES), ...Object.keys(OTHER_ROUTES)].sort(),
    );
    const path = (route: string) =>
      (route.split(' ')[1] ?? '')
        .replace(':tableId', tableId)
        .replace(':userId', alice.id)
        .replace(':memberId', 'character-0002')
        .replace('generate/:kind', 'generate/monsters')
        .replace(':kind', 'party')
        .replace(':adventureId', encodeURIComponent(ADVENTURE_ID))
        .replace(':spellId', 'sleep')
        .replace(/:\w+/, 'missing');
    const answers: Record<string, 'member' | 'starter' | 'referee'> = {};
    const leave = 'POST /api/tables/:tableId/leave';
    // Leaving comes last, because it takes Bob out of the game.
    for (const route of [...Object.keys(ROUTES).filter((each) => each !== leave), leave]) {
      const method = route.split(' ')[0] ?? '';
      const body = method === 'GET' || method === 'DELETE' ? undefined : {};
      const answer = await request(bob, method, path(route), body);
      expect(answer.status, route).toBeLessThan(500);
      answers[route] = answer.text.includes('"referee_required"')
        ? 'referee'
        : answer.text.includes('Only Alice can ')
          ? 'starter'
          : 'member';
    }
    expect(answers).toEqual(ROUTES);
    // The routes that a member may use refuse what they hold for a referee.
    for (const hidden of ['notes/referee', 'game/events?visibility=referee']) {
      const answer = await request(alice, 'GET', `/api/tables/${tableId}/${hidden}`);
      expect(answer.text, hidden).toContain('"referee_required"');
    }
    const bobs = connections.at(-1);
    await waitFor(() => bobs?.messages.some((message) => message.type === 'removed') === true);
    // As the starter, Alice takes Cass out of it and deletes it.
    const cass = (await alice.client.getTable(tableId)).members.find((each) => each.user_id !== alice.id);
    await alice.client.removeMember(tableId, cass?.user_id ?? '');
    await alice.client.deleteTable(tableId);
  });

  /** Loses another game of the same adventure, and starts again. */
  const startAgain = async (): Promise<void> => {
    const { id } = await createGame(alice, ADVENTURE_ID);
    games.push(id);
    const character = await createCharacter(alice, 'Una', 'fighter', 21, id);
    await alice.client.addToRoster(id, character.id);
    await start(id);
    const command = { command_type: 'damage_member', character_id: 'character-0001', amount: 1000 };
    await server.server.ctx.game.command(
      id,
      aliceUser,
      'referee',
      commandFor(server, id, command),
      'req_lose',
    );
    expect((await alice.client.getGame(id)).last_standing).toBeNull();
    const again = await alice.client.startAgain(id);
    expect((await alice.client.getTable(id)).next_game?.table_id).toBe(again.id);
    await alice.client.listTables();
  };

  /** The routes that answered a member with a 2xx status, out of some routes, as those routes are written. */
  const answeredOf = (routes: string[], succeeded: string[]): string[] => {
    // One path can match two patterns, as `characters/check` does, so the more specific pattern has it.
    const patterns = [...routes]
      .sort((one, other) => one.split(':').length - other.split(':').length)
      .map(
        (route) => [route, new RegExp(`^${route.replace(/:\w+/g, '[^/]+').replace('*', '.+')}$`)] as const,
      );
    const found = succeeded.map((each) => patterns.find(([, pattern]) => pattern.test(each))?.[0]);
    return routes.filter((route) => found.includes(route)).sort();
  };

  /** Moves the place of a member who isn't here to a visitor's profile and back, with every route for it. */
  const comeBack = async (tableId: string, invite: string, visitor: TestUser): Promise<void> => {
    const eve = await createUser(server, 'Eve');
    await eve.client.joinTable(invite);
    const ask = async () => {
      const ticket = await visitor.client.requestRejoin(invite, eve.id);
      expect((await bob.client.listRejoinRequests(tableId)).items).toHaveLength(1);
      return ticket;
    };
    const withdrawn = await ask();
    await visitor.client.cancelRejoin(withdrawn.request_id, withdrawn.secret);
    await alice.client.declineRejoin(tableId, (await ask()).request_id);
    const { request_id, secret } = await ask();
    await bob.client.approveRejoin(tableId, request_id);
    expect((await visitor.client.rejoinStatus(request_id, secret)).status).toBe('approved');
    connections.push(await connect(server, visitor, tableId));
    await visitor.client.getTable(tableId);
    await visitor.client.getGame(tableId);
    await visitor.client.getFeed(tableId);
    expect((await eve.client.listTables()).moved).toHaveLength(1);
    await eve.client.acceptMovedPlace(tableId);
    await eve.client.takePlaceBack(tableId);
    await eve.client.leaveTable(tableId);
    // The visitor has seen the map now, which the check of a rolled dungeon's answers would take for a leak.
    alice.received.push(...eve.received, ...visitor.received.splice(0));
    alice.succeeded.push(...eve.succeeded);
  };

  /** Asks every route that isn't about one table, as Cass, who joins the game while the party fights. */
  const useEveryOtherRoute = async (tableId: string): Promise<void> => {
    const cass = await createUser(server, 'Cass');
    const ask = (method: string, path: string, body?: unknown) => request(cass, method, path, body);
    const { invite_code } = await bob.client.getTable(tableId);
    await ask('POST', '/api/users', { name: 'Dot' });
    await comeBack(tableId, invite_code ?? '', cass);
    await cass.client.joinTable(invite_code ?? '');
    const character = await createCharacter(cass, 'Ines', 'fighter', 33, tableId);
    const roll = await cass.client.rollAbilities(tableId, { seed: 34 });
    const choices = {
      name: 'Tam',
      class_id: 'fighter',
      alignment: 'lawful',
      ability_roll_id: roll.id,
    } as const;
    await cass.client.previewCharacter(choices);
    await cass.client.checkCharacter(choices);
    const defaults = await tacticalDefaults(cass);
    for (const [method, path, body] of [
      ['GET', `/api/ability-rolls/${roll.id}`],
      ['GET', `/api/ability-rolls/${roll.id}/starting-rolls`],
      ['GET', `/api/ability-rolls/${roll.id}/adjustment-limits?class_id=fighter`],
      ['GET', '/api/characters'],
      ['GET', `/api/characters/${character.id}`],
      ['DELETE', `/api/characters/${character.id}`],
      ['GET', '/api/health'],
      ['GET', '/api/users/me'],
      ['PATCH', '/api/users/me', { name: 'Cassia' }],
      ['PUT', '/api/users/me/table-defaults', defaults],
      ['GET', '/api/users/me/table-defaults'],
      ['DELETE', '/api/users/me/table-defaults'],
      ['GET', '/api/tables'],
      ['GET', '/api/rulesets'],
      ['GET', '/api/rules/license'],
      ['GET', '/api/rules/tables/dungeon-design'],
      ['GET', '/api/rules/monsters/goblin'],
      ['GET', '/api/catalogs/monsters'],
      ['POST', '/api/dice/roll', { expression: '1d6' }],
      ['POST', '/api/rejoin/lookup', { invite_code }],
    ] as const) {
      expect((await ask(method, path, body)).status, `${method} ${path}`).toBeLessThan(500);
    }
    const { secret } = await cass.client.createReturnLink();
    await ask('POST', '/api/return-links/lookup', { secret });
    await ask('POST', '/api/return-links/sign-in', { secret });
    await ask('DELETE', '/api/users/me/return-links');
    await ask('POST', '/api/users/me/return-links/revoke');
    await ask('POST', '/api/users/me/sign-out-others');
    await useOwnAdventures(cass);
    await ask('POST', '/api/users/me/sign-out', {});
    const dan = await createUser(server, 'Dan');
    await dan.client.joinTable(invite_code ?? '');
    await request(dan, 'DELETE', '/api/users/me');

    const routes = Object.keys(OTHER_ROUTES);
    const answers = routes.filter((route) => OTHER_ROUTES[route] === 'answers').sort();
    expect(answeredOf(routes, [...cass.succeeded, ...dan.succeeded])).toEqual(answers);
    // The scan at the end covers what they received.
    alice.received.push(...cass.received, ...dan.received);
  };

  /**
   * Uses every route of a person's own adventures, with a marker in each field for the referee: a file that the game
   * service accepts, two that it refuses, and a rolled dungeon.
   */
  const useOwnAdventures = async (user: TestUser): Promise<void> => {
    const ask = (method: string, path: string, body?: unknown) => request(user, method, path, body);
    const idOf = (text: string) => (JSON.parse(text) as { id: string }).id;
    const added = await ask('POST', '/api/adventures', JSON.parse(file));
    expect(added.status).toBe(201);
    const { adventure } = JSON.parse(added.text) as { adventure: { id: string; check: unknown } };
    // The game service's review of the file names things that nobody may read. A verdict and one number arrive.
    const { ctx } = server.server;
    const path = `/v1/adventures/${adventure.id}/review`;
    const review = await ctx.bxapi.get<{ findings: unknown[] }>(path, {
      ...ctx.adventureChecks.query(user.id),
    });
    expect(review.findings.length).toBeGreaterThan(0);
    expect(adventure.check).toEqual({ verdict: 'some_gaps', needs_referee: expect.any(Number) });
    expect((await ask('POST', '/api/adventures', JSON.parse(file))).status).toBe(200);
    await ask('GET', `/api/adventures/${adventure.id}`);

    // One file has a value of the wrong type beside each marker, and one names a creature that no catalog has. The
    // game service's own answer to each holds markers, so there is something to keep back.
    const { bxapi } = server.server.ctx;
    const wrongType = JSON.parse(file) as MarkedFile;
    for (const area of wrongType.payload.dungeons[0]?.levels[0]?.areas ?? []) {
      area.trap = area.referee_notes;
      area[String(area.referee_notes)] = 1;
    }
    for (const trigger of wrongType.payload.triggers) trigger.when = { [String(trigger.name)]: trigger.name };
    const unknownCreature = JSON.parse(file) as MarkedFile;
    unknownCreature.payload.monsters = [];
    for (const broken of [wrongType, unknownCreature]) {
      const verdict = await bxapi.post('/v1/adventures/validate', broken);
      expect(JSON.stringify(verdict)).toContain(MARKER);
      const answer = await ask('POST', '/api/adventures', broken);
      expect(answer.status).toBe(422);
      expect(answer.text).toContain('"problem_count"');
    }

    // The generator writes no text for a referee, so the test puts a marker in every part that only a referee reads.
    const post = bxapi.post.bind(bxapi);
    let marked = '';
    vi.spyOn(bxapi, 'post').mockImplementation(async (path, body, options) => {
      const answer = await post(path, body, options);
      if (path !== '/v1/generate/adventure') return answer as never;
      const dungeon = answer as RolledAnswer;
      dungeon.hidden_room_ids = [[`${MARKER}hidden`]];
      dungeon.lair_room_ids = [`${MARKER}lair`];
      dungeon.levels = [
        { rooms: [{ area_id: `${MARKER}room`, stocked: { contents: `${MARKER}contents` } }] },
      ];
      const { payload } = dungeon.document;
      payload.town.referee_notes = `${MARKER}town`;
      payload.referee_sections = [{ kind: 'background', title: `${MARKER}title`, text: `${MARKER}text` }];
      for (const place of payload.dungeons) {
        place.referee_notes = `${MARKER}dungeon`;
        for (const level of place.levels) {
          Object.assign(level, { referee_notes: `${MARKER}level`, guidance: `${MARKER}guidance` });
          for (const area of level.areas)
            Object.assign(area, { name: `${MARKER}area`, referee_notes: `${MARKER}notes` });
        }
      }
      marked = JSON.stringify(dungeon);
      return answer as never;
    });
    const rolled = await ask('POST', '/api/adventures/roll', { town: 'Hollin' });
    vi.restoreAllMocks();
    expect(rolled.status).toBe(201);
    expect(marked).toContain(`${MARKER}contents`);
    // The dungeon that the server stored is the marked one, and the server kept no stocking.
    const document = await bxapi.get(`/v1/adventures/${idOf(rolled.text)}/document`);
    expect(JSON.stringify(document)).toContain(`${MARKER}notes`);
    const { db } = server.server.ctx;
    expect(JSON.stringify(db.all('SELECT * FROM personal_adventures'))).not.toContain(MARKER);

    await ask('GET', `/api/adventures/${idOf(rolled.text)}`);
    await ask('GET', '/api/adventures');
    await ask('DELETE', `/api/adventures/${adventure.id}`);
    // The scan at the end looks for the markers. A rolled dungeon's rooms have names such as "12" that it can't.
    expect(stockingLeaks(user.received, 'player')).toEqual([]);
  };

  /** A person's default settings, with battles on a grid. */
  const tacticalDefaults = async (user: TestUser) => {
    const { settingsFileOf } = await import('@bxvtt/shared/protocol');
    const table = await createGame(user, ADVENTURE_ID);
    const settings = { ...table.settings, ruleset: { ...table.settings.ruleset } };
    settings.ruleset.combat_mode = 'tactical';
    return settingsFileOf(settings);
  };

  it('sent bxapi no referee command, on any route', async () => {
    const page = (await (await fetch(`${BXAPI_URL}/v1/rules/commands?limit=200`)).json()) as {
      items: Array<{ command_type: string; kind: string }>;
    };
    const play = page.items.filter((entry) => entry.kind !== 'referee').map((entry) => entry.command_type);
    expect([...posted]).toEqual(expect.arrayContaining(['roll_recruit', 'enrol_recruit', 'leave_behind']));
    // The test itself sent this one, to lose a game.
    expect([...posted].filter((type) => !play.includes(type))).toEqual(['damage_member']);
  });

  it('sends every kind of frame, and no referee data in any frame or body', () => {
    for (const connection of connections) {
      frames.push(...connection.messages.map((message) => JSON.stringify(message)));
    }
    const arrived = new Set(frames.map((text) => (JSON.parse(text) as ServerMessage).type));
    expect(Object.fromEntries(Object.keys(FRAMES).map((type) => [type, arrived.has(type as never)]))).toEqual(
      FRAMES,
    );
    // Every route that isn't a referee's answered one of them during a game.
    const routes = Object.keys(ROUTES);
    const inGames = [...alice.succeeded, ...bob.succeeded].filter((each) =>
      games.some((id) => each.includes(id)),
    );
    expect(answeredOf(routes, inGames)).toEqual(routes.filter((route) => ROUTES[route] !== 'referee').sort());
    const everything = [...alice.received, ...bob.received, ...frames];
    // The recording covers a whole game.
    expect(everything.length).toBeGreaterThan(200);
    expect(
      findRefereeData(everything, [
        MARKER,
        String(SEED),
        '"started_unread"',
        '"engine_detail"',
        '"findings"',
        '"never_happens"',
      ]),
    ).toEqual([]);
    // No answer about a game has any of the check, not even the verdict.
    expect(everything.filter((text) => text.includes('"verdict"') && /"table_id"|"game"/.test(text))).toEqual(
      [],
    );
  });
});

it.each(['opening_digest', 'opened', 'published', 'placed'])(
  '24. refuses %s in a campaign frame and route answer',
  async (field) => {
    const { assertNoRefereeData, RefereeDataError } = await import('../src/referee-data');
    const campaign = { adventures: [{ [field]: field === 'opening_digest' ? 'digest' : false }] };
    for (const value of [{ campaign }, { type: 'campaign', campaign }])
      expect(() => assertNoRefereeData(value)).toThrow(RefereeDataError);
  },
);

it('Stage 2.30. exposes the campaign routes only with the switch on', async () => {
  const flags = await import('../src/campaigns/switch');
  const flag = vi.spyOn(flags, 'CAMPAIGNS_ENABLED', 'get').mockReturnValue(true);
  const enabled = await startServer();
  try {
    const extra = enabled.server.routes.filter((r) => !(r in ROUTES) && !(r in OTHER_ROUTES));
    const member = await createUser(enabled, 'Cy');
    const table = await member.client.createTable({ kind: 'no_referee', adventure_id: 'builtin-barrow' });
    for (const path of ['campaign/go-on', 'questions/q/answers', 'acts/a/retry']) {
      const response = await enabled.server.app.inject({
        method: 'POST',
        url: '/api/tables/' + table.id + '/' + path,
        headers: { authorization: 'Bearer ' + member.token },
        payload: {},
      });
      expect(response.json()).toMatchObject({
        code: 'bad_request',
        detail: expect.stringContaining('protocol version'),
      });
    }
    const permissions = {
      'DELETE /api/tables/:tableId/campaign': 'referee',
      'GET /api/tables/:tableId/campaign/adventures/:adventure/journal': 'member',
      'GET /api/tables/:tableId/campaign/carry-on': 'member',
      'POST /api/tables/:tableId/campaign/carry-on': 'agreement',
      'POST /api/tables/:tableId/campaign/carry-on/preview': 'member',
      'POST /api/tables/:tableId/campaign/visits': 'agreement',
      'POST /api/tables/:tableId/campaign/undo': 'agreement',
      'POST /api/tables/:tableId/saves/:saveId/new-game': 'member',
      'PUT /api/tables/:tableId/campaign/adventures/:adventure': 'referee',
      'PUT /api/tables/:tableId/campaign/seats/:memberId': 'member',
    };
    for (const route of Object.keys(permissions)) {
      const [method, path] = route.split(' ');
      if (method === 'GET' || !path) continue;
      const response = await enabled.server.app.inject({
        method: method as 'POST' | 'PUT' | 'DELETE',
        url: path.replace(':tableId', table.id),
        headers: { authorization: 'Bearer ' + member.token },
        payload: {},
      });
      expect(response.json(), route).toMatchObject({
        code: 'bad_request',
        detail: expect.stringContaining('protocol version'),
      });
    }
    expect(extra.sort()).toEqual(
      [
        ...Object.keys(permissions),
        'POST /api/tables/:tableId/acts/:actId/retry',
        'POST /api/tables/:tableId/campaign/go-on',
        'POST /api/tables/:tableId/questions/:questionId/answers',
      ].sort(),
    );
  } finally {
    await enabled.close();
    flag.mockRestore();
  }
});
