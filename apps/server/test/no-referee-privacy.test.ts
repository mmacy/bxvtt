import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isProblem } from '@bxvtt/shared/client';
import type { GameState, ServerMessage, User } from '@bxvtt/shared/protocol';
import type { TestConnection, TestServer, TestUser } from './helpers';
import {
  BXAPI_URL,
  connect,
  createCharacter,
  createUser,
  findRefereeData,
  startServer,
  viewHere,
  waitFor,
} from './helpers';
import {
  fieldsIn,
  FOR_THE_REFEREE,
  markedAdventure,
  MARKER,
  NOT_FOR_THE_REFEREE,
  textFieldsOfAdventures,
} from './no-referee-adventure';

const ADVENTURE_ID = 'sample:mill';
/** The seed of each session. No other number at the table is like it, so the scan can look for it as text. */
const SEED = 715_202_612_239;

/**
 * Who may use each route of one table in a game with no referee. The server refuses a `referee` route to every member.
 * A new route fails the test until someone adds it here. A route that opens to the members moves to `member`, and the
 * play below must then use it.
 */
const ROUTES: Record<string, 'member' | 'referee'> = {
  'GET /api/tables/:tableId': 'member',
  'PATCH /api/tables/:tableId': 'referee',
  'DELETE /api/tables/:tableId': 'referee',
  'POST /api/tables/:tableId/invite-code': 'referee',
  'POST /api/tables/:tableId/leave': 'member',
  'PATCH /api/tables/:tableId/members/:userId': 'referee',
  'DELETE /api/tables/:tableId/members/:userId': 'referee',
  'POST /api/tables/:tableId/roster': 'member',
  'PUT /api/tables/:tableId/roster': 'referee',
  'DELETE /api/tables/:tableId/roster/:entryId': 'member',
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
  'POST /api/tables/:tableId/game': 'referee',
  'DELETE /api/tables/:tableId/game': 'referee',
  'POST /api/tables/:tableId/game/commands': 'member',
  'POST /api/tables/:tableId/game/members': 'member',
  'POST /api/tables/:tableId/game/members/:memberId/remove': 'member',
  'GET /api/tables/:tableId/game/events': 'member',
  'GET /api/tables/:tableId/game/referee': 'referee',
  'GET /api/tables/:tableId/game/adventure': 'referee',
  'GET /api/tables/:tableId/game/stocking': 'referee',
  'GET /api/tables/:tableId/game/rules/spells/:spellId': 'member',
  'PUT /api/tables/:tableId/game/seats/:memberId': 'referee',
  'GET /api/tables/:tableId/game/battle-end': 'member',
  'GET /api/tables/:tableId/game/declarations': 'member',
  'PUT /api/tables/:tableId/game/declarations/:memberId': 'member',
  'DELETE /api/tables/:tableId/game/declarations/:memberId': 'member',
  'POST /api/tables/:tableId/game/declarations/preview': 'member',
  'POST /api/tables/:tableId/game/declarations/check': 'member',
  'POST /api/tables/:tableId/game/declarations/resolve': 'member',
  'GET /api/tables/:tableId/game/tactical': 'member',
  'PUT /api/tables/:tableId/game/tactical/declarations/:memberId': 'member',
  'DELETE /api/tables/:tableId/game/tactical/declarations/:memberId': 'member',
  'POST /api/tables/:tableId/game/tactical/round': 'member',
  'POST /api/tables/:tableId/game/tactical/area-preview': 'member',
  'GET /api/tables/:tableId/saves': 'member',
  'POST /api/tables/:tableId/saves': 'member',
  'PATCH /api/tables/:tableId/saves/:saveId': 'member',
  'DELETE /api/tables/:tableId/saves/:saveId': 'member',
  'POST /api/tables/:tableId/saves/:saveId/restore': 'referee',
  'GET /api/tables/:tableId/saves/:saveId/document': 'referee',
  'GET /api/tables/:tableId/feed': 'member',
  'POST /api/tables/:tableId/feed': 'member',
  'GET /api/tables/:tableId/annotations': 'member',
  'POST /api/tables/:tableId/annotations': 'member',
  'DELETE /api/tables/:tableId/annotations/:annotationId': 'member',
  'POST /api/tables/:tableId/annotations/clear': 'referee',
  'GET /api/tables/:tableId/notes/:kind': 'member',
  'PUT /api/tables/:tableId/notes/:kind': 'member',
  'GET /api/tables/:tableId/rejoin-requests': 'referee',
  'POST /api/tables/:tableId/rejoin-requests/:requestId/approve': 'referee',
  'POST /api/tables/:tableId/rejoin-requests/:requestId/decline': 'referee',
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
  error: true,
  removed: true,
  // Nobody in a game with no referee answers a request to come back yet, so nobody receives them.
  rejoin_requests: false,
};

/**
 * Two people play a marked adventure with no referee, once with battles in rounds and once with a battle on a grid. The
 * test records every HTTP body and every frame that either of them receives.
 */
describe('what the members of a game with no referee receive', () => {
  let server: TestServer;
  let alice: TestUser;
  let bob: TestUser;
  let aliceUser: User;
  /** Every frame that either member received, as text. */
  const frames: string[] = [];
  const connections: TestConnection[] = [];

  /** The body of one request, as the server sent it, added to what Alice or Bob received. */
  const request = async (user: TestUser, method: string, path: string, body?: unknown) => {
    const response = await fetch(`${server.url}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${user.token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    user.received.push(text);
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

  const start = (tableId: string) =>
    throughRouteOrService(
      () => alice.client.startGame(tableId, { adventure_id: ADVENTURE_ID, seed: SEED }),
      () => server.server.ctx.game.start(tableId, aliceUser, { adventure_id: ADVENTURE_ID, seed: SEED }),
    );

  /** Creates the game, brings Bob in, and gives each of them a fighter. */
  const gather = async (): Promise<string> => {
    const table = await alice.client.createTable({ kind: 'no_referee', adventure_id: ADVENTURE_ID });
    await bob.client.joinTable(table.invite_code);
    for (const [user, name, seed] of [
      [alice, 'Wren', 21],
      [bob, 'Odo', 24],
    ] as const) {
      const character = await createCharacter(user, name, 'fighter', seed, table.id);
      await user.client.addToRoster(table.id, character.id);
      connections.push(await connect(server, user, table.id));
    }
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
    await must(alice, tableId, { command_type: 'enter_dungeon', dungeon_id: 'mill' });
    await must(alice, tableId, { command_type: 'move_party', direction: 'east' });
    const beside = await must(bob, tableId, { command_type: 'move_party', direction: 'east' });
    const pulled = await must(bob, tableId, {
      command_type: 'use_feature',
      feature_id: viewHere(beside)?.features[0]?.id,
    });
    expect(pulled.view.journal.map((entry) => entry.text)).toContain('The sluice gate grinds open.');
    return must(alice, tableId, { command_type: 'move_party', direction: 'east' });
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
    server = await startServer({}, { 'mill.json': markedAdventure(goblin) });
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
    aliceUser = await alice.client.me();
  });

  afterAll(async () => {
    for (const connection of connections) connection.close();
    await server.close();
  });

  it('plays an adventure with a marker in every field for the referee', async () => {
    const known = [...fieldsIn(FOR_THE_REFEREE), ...fieldsIn(NOT_FOR_THE_REFEREE)];
    // A field that bxapi added is in neither list. Decide who reads it, and give a referee's field a marker.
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
    const save = await bob.client.createSave(tableId, 'Before the fight');
    let game = await must(alice, tableId, { command_type: 'engage_battle' });
    expect(game.mode).toBe('battle');
    for (let round = 0; round < 20 && game.mode === 'battle'; round += 1) {
      const goblin = game.view.encounter?.groups[0];
      const target_group_id = goblin?.id;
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
      game = await alice.client.getGame(tableId);
    }
    expect(game.mode).toBe('exploring');
    await bob.client.getBattleEnd(tableId);

    // What the engine told a referee about the walk really holds the markers.
    const forReferee = await refereeEvents(started.session_id);
    for (const field of ['TriggerSpec-id', 'NarrativeBlock-fired', 'SetFlag-key', 'IncrementFlag-key']) {
      expect(forReferee).toContain(MARKER + field);
    }

    const restored = await throughRouteOrService(
      () => alice.client.restoreSave(tableId, save.id),
      () => server.server.ctx.game.saves.restore(tableId, aliceUser, save.id),
    );
    expect(restored).toMatchObject({ mode: 'encounter', referee: null });
    expect(restored).not.toHaveProperty('started_unread');

    // Everything else that sends a frame.
    const level = { dungeon_id: 'mill', level_number: 1 };
    await alice.client.postFeed(tableId, { text: 'The gate is open.' });
    await bob.client.postFeed(tableId, { text: '/roll 1d6 for luck' });
    await bob.client.createAnnotation(tableId, {
      ...level,
      kind: 'pin',
      x: 1.5,
      y: 0.5,
      text: 'A trap',
      visibility: 'everyone',
    });
    await alice.client.updateNotes(tableId, 'party', 'The gate is open.', 0);
    connections.at(-1)?.connection.sendPing({ ...level, x: 1.5, y: 0.5 });
    await rawFrames(tableId);

    await throughRouteOrService(
      () => alice.client.endGame(tableId),
      () => server.server.ctx.game.end(tableId, aliceUser),
    );
    await waitFor(() =>
      connections.every((each) =>
        each.messages.some((message) => message.type === 'game' && message.game === null),
      ),
    );
    expect((await alice.client.getTable(tableId)).phase).toBe('lobby');
  });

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

  it('plays with a battle on a grid, and refuses every route for a referee', async () => {
    await alice.client.setTableDefaults(await tacticalDefaults());
    const tableId = await gather();
    await start(tableId);
    await walkToTheStore(tableId);
    let game = await must(alice, tableId, { command_type: 'engage_battle' });
    expect(game.mode).toBe('tactical');
    await bob.client.declareTactical(tableId, 'character-0002', {});
    await bob.client.getTactical(tableId);
    game = (await alice.client.openTacticalRound(tableId)).game;
    for (let turn = 0; turn < 4 && game.mode === 'tactical'; turn += 1) {
      if ((game.view.encounter?.tactical?.acting.length ?? 0) === 0) break;
      const acting = game.view.encounter?.tactical?.acting[0];
      const user = acting === 'character-0002' ? bob : alice;
      game = await must(user, tableId, { command_type: 'end_tactical_turn' });
    }

    const registered = server.server.routes.filter((route) => route.includes(' /api/tables/:tableId'));
    expect(registered.sort()).toEqual(Object.keys(ROUTES).sort());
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
    const answers: Record<string, 'member' | 'referee'> = {};
    const leave = 'POST /api/tables/:tableId/leave';
    // Leaving comes last, because it takes Bob out of the game.
    for (const route of [...Object.keys(ROUTES).filter((each) => each !== leave), leave]) {
      const method = route.split(' ')[0] ?? '';
      const body = method === 'GET' || method === 'DELETE' ? undefined : {};
      const answer = await request(bob, method, path(route), body);
      expect(answer.status, route).toBeLessThan(500);
      answers[route] = answer.text.includes('"referee_required"') ? 'referee' : 'member';
    }
    expect(answers).toEqual(ROUTES);
    // The routes that a member may use refuse what they hold for a referee.
    for (const hidden of ['notes/referee', 'game/events?visibility=referee']) {
      const answer = await request(alice, 'GET', `/api/tables/${tableId}/${hidden}`);
      expect(answer.text, hidden).toContain('"referee_required"');
    }
    const bobs = connections.at(-1);
    await waitFor(() => bobs?.messages.some((message) => message.type === 'removed') === true);
  });

  /** Alice's default settings, with battles on a grid. */
  const tacticalDefaults = async () => {
    const { settingsFileOf } = await import('@bxvtt/shared/protocol');
    const table = await alice.client.createTable({ kind: 'no_referee', adventure_id: ADVENTURE_ID });
    const settings = { ...table.settings, ruleset: { ...table.settings.ruleset } };
    settings.ruleset.combat_mode = 'tactical';
    return settingsFileOf(settings);
  };

  it('sends every kind of frame, and no referee data in any frame or body', () => {
    for (const connection of connections) {
      frames.push(...connection.messages.map((message) => JSON.stringify(message)));
    }
    const arrived = new Set(frames.map((text) => (JSON.parse(text) as ServerMessage).type));
    expect(Object.fromEntries(Object.keys(FRAMES).map((type) => [type, arrived.has(type as never)]))).toEqual(
      FRAMES,
    );
    const everything = [...alice.received, ...bob.received, ...frames];
    // The recording covers a whole game.
    expect(everything.length).toBeGreaterThan(200);
    expect(
      findRefereeData(everything, [MARKER, String(SEED), '"started_unread"', '"engine_detail"']),
    ).toEqual([]);
  });
});
