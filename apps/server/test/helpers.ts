import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { SaveInfo } from '@bxvtt/shared/bxapi';
import { BxvttClient, TableConnection } from '@bxvtt/shared/client';
import type {
  CharacterChoices,
  CommandResult,
  GameEvent,
  GameState,
  ServerMessage,
  StoredCharacter,
} from '@bxvtt/shared/protocol';
import {
  PROTOCOL_HEADER,
  PROTOCOL_VERSION,
  RefereeTableDetail,
  memberTest,
  redactEvent,
} from '@bxvtt/shared/protocol';
import { expect, vi } from 'vitest';
import { createServer } from '../src/app';
import type { Server } from '../src/app';
import type { Config } from '../src/config';
import { loadConfig } from '../src/config';

/** The bxapi the tests use. Never the one on port 8640. */
export const BXAPI_URL = process.env.BXAPI_URL ?? 'http://127.0.0.1:8651';

/** Settings a test changes. Rate limits and quotas merge with the test defaults. */
export type ServerOverrides = Omit<Partial<Config>, 'rateLimits' | 'quotas'> & {
  rateLimits?: Partial<Config['rateLimits']>;
  quotas?: Partial<Config['quotas']>;
};

/** A server started for one test file, on a free port with its own data directory. */
export interface TestServer {
  server: Server;
  url: string;
  wsUrl: string;
  config: Config;
  /**
   * Stops the server. It first deletes what the server stored in bxapi, unless `keepInBxapi` is set for a test
   * that starts another server on the same data directory. It removes the data directory only when it made it.
   */
  close: (options?: { keepInBxapi?: boolean }) => Promise<void>;
}

/**
 * Starts a bxvtt server in-process on port 0, with a temporary data directory and an empty sample directory.
 *
 * @param overrides - Settings to change, such as a host key or rate limits.
 * @param samples - Sample adventure files to put in the sample directory, by file name.
 */
export async function startServer(
  overrides: ServerOverrides = {},
  samples: Record<string, string> = {},
): Promise<TestServer> {
  const keep = overrides.dataDir !== undefined;
  const dataDir = overrides.dataDir ?? (await mkdtemp(join(tmpdir(), 'bxvtt-test-')));
  const adventuresDir = join(dataDir, 'adventures');
  await mkdir(adventuresDir, { recursive: true });
  for (const [name, text] of Object.entries(samples)) await writeFile(join(adventuresDir, name), text);
  const base = loadConfig({
    BXAPI_URL,
    BXVTT_PORT: '0',
    BXVTT_DATA_DIR: dataDir,
    BXVTT_WEB_DIST: join(dataDir, 'web'),
  });
  const generous = { capacity: 10_000, windowMs: 60_000 };
  const config: Config = {
    ...base,
    adventuresDir,
    logLevel: process.env.BXVTT_TEST_LOG ?? 'silent',
    allowCharacterSeeds: true,
    allowGameSeeds: true,
    throwOnRefereeData: true,
    // A test gives a request the address of its choice with the headers of `cloudflared`.
    trustedProxy: 'cloudflare',
    ...overrides,
    rateLimits: {
      createUser: generous,
      join: generous,
      failedAuth: generous,
      failedHostKey: generous,
      userWrites: generous,
      userPosts: generous,
      rosterOffers: generous,
      characterChecks: generous,
      rejoin: generous,
      rejoinPolls: generous,
      returnLinks: generous,
      visitorReads: generous,
      ...overrides.rateLimits,
    },
    quotas: { ...base.quotas, ...overrides.quotas },
  };
  const server = await createServer(config);
  await server.app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = server.app.server.address() as AddressInfo;
  return {
    server,
    url: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
    config,
    close: async (options = {}) => {
      if (options.keepInBxapi !== true) await removeFromBxapi(server);
      await server.app.close();
      if (!keep) await rm(dataDir, { recursive: true, force: true });
    },
  };
}

/**
 * Deletes what a test server stored in the shared development bxapi: its tables' sessions, saves, and uploads,
 * its users' characters and adventures, and its sample uploads. Without this, test runs fill bxapi's per-client storage.
 *
 * @param server - The server.
 */
async function removeFromBxapi(server: Server): Promise<void> {
  const { ctx } = server;
  try {
    for (const row of ctx.db.all('SELECT id FROM tables')) await ctx.game.deleteTable(String(row.id));
    for (const row of ctx.db.all('SELECT id FROM characters'))
      await ctx.janitor.remove('character', String(row.id));
    for (const row of ctx.db.all('SELECT id FROM personal_adventures'))
      await ctx.janitor.remove('adventure', String(row.id));
    for (const row of ctx.db.all('SELECT adventure_id FROM samples')) {
      await ctx.janitor.remove('adventure', String(row.adventure_id));
    }
  } catch {
    // A test that stopped bxapi, or closed the database already, has nothing more to clean.
  }
}

/** A user with an SDK client whose HTTP response bodies are recorded. */
export interface TestUser {
  client: BxvttClient;
  id: string;
  name: string;
  token: string;
  /** Every HTTP response body the user received, as text. */
  received: string[];
  /** Each request that the server answered with a 2xx status, as `GET /api/tables`, without the query. */
  succeeded: string[];
}

/** The words of a table with a referee, which no sentence for a game with no referee has. */
export const TABLE_WORDS = /\b(referee|caller|seat|lobby|table)(s|ed)?\b/i;

/**
 * Fails for a refusal in a game with no referee that uses a word of a table with one, so that every test of such a game
 * checks each refusal that it gets.
 *
 * @param body - The body of an answer with an error status.
 */
function checkGameWords(body: string): void {
  let problem: { no_referee?: unknown; detail?: unknown };
  try {
    problem = JSON.parse(body) as typeof problem;
  } catch {
    return;
  }
  if (problem.no_referee !== true) return;
  // The rules for test seeds are for a developer, and name the real parts.
  if (String(problem.detail).includes('BXVTT_ALLOW_GAME_SEEDS')) return;
  // A refused file's problems are listed only at a table with a referee, so that sentence sends its reader there.
  const detail = String(problem.detail).replace(
    /To see (it|them), add the file at a table you referee\.$/,
    '',
  );
  if (TABLE_WORDS.test(detail))
    throw new Error(`A game with no referee got the words of a table: ${String(problem.detail)}`);
}

/**
 * A client that hears of every game at once, as a browser with the table open does over its WebSocket. Before each method
 * about a table, it learns the number of the table's game or lobby, so a test that isn't about that number never names it. A
 * test of a late request gives the number itself, with `orderIn` or in a plain `BxvttClient`.
 *
 * @param server - The server.
 * @param client - The client that sends the requests.
 */
export function hearing(server: TestServer, client: BxvttClient): BxvttClient {
  const { tables } = server.server.ctx;
  return new Proxy(client, {
    get(target, name) {
      const value: unknown = Reflect.get(target, name);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]): unknown => {
        const [table_id] = args;
        if (typeof table_id === 'string' && table_id.startsWith('tbl_'))
          target.noteGame({ table_id, game_number: tables.gameNumber(table_id) });
        return Reflect.apply(value, target, args);
      };
    },
  });
}

/** The header that every order needs, for a test that sends one with `fetch`. */
export const ORDER_HEADERS = { [PROTOCOL_HEADER]: String(PROTOCOL_VERSION) };

/**
 * The body of a command for the game that a table plays now, for a test that calls the server's own services.
 *
 * @param server - The server.
 * @param tableId - The table.
 * @param command - The command.
 */
export function commandFor<T>(server: TestServer, tableId: string, command: T) {
  return { command, game_number: server.server.ctx.tables.gameNumber(tableId) };
}

/**
 * Creates a user on the server.
 *
 * @param server - The server.
 * @param name - The display name.
 */
export async function createUser(server: TestServer, name: string): Promise<TestUser> {
  const received: string[] = [];
  const succeeded: string[] = [];
  const recordingFetch: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);
    const text = await response.clone().text();
    received.push(text);
    if (!response.ok) checkGameWords(text);
    if (response.ok) succeeded.push(`${init?.method ?? 'GET'} ${new URL(response.url).pathname}`);
    return response;
  };
  const client = hearing(server, new BxvttClient({ baseUrl: server.url, fetch: recordingFetch }));
  const created = await client.createUser(name);
  return { client, id: created.user.id, name, token: created.token, received, succeeded };
}

/** A WebSocket connection that records every message it receives. */
export interface TestConnection {
  connection: TableConnection;
  /** Every message, as the server sent it. */
  messages: ServerMessage[];
  close: () => void;
}

/**
 * Opens a table connection and waits for its first snapshot.
 *
 * @param server - The server.
 * @param user - The user.
 * @param tableId - The table.
 */
export async function connect(server: TestServer, user: TestUser, tableId: string): Promise<TestConnection> {
  const connection = new TableConnection({
    url: server.wsUrl,
    token: user.token,
    tableId,
    client: user.client,
    reconnectInitialMs: 50,
    reconnectMaxMs: 500,
  });
  const messages: ServerMessage[] = [];
  connection.onAny((message) => messages.push(message));
  const snapshot = connection.next('snapshot');
  connection.connect();
  await snapshot;
  return { connection, messages, close: () => connection.close() };
}

/**
 * Creates a fighter-like character with a fixed seed for a user, the way the wizard does: an ability roll at a
 * table, the hit points and the gold, then the character with its kit. bxapi derives every roll from the seed, so
 * the same seed gives the same character as before rolls belonged to tables.
 *
 * @param user - The owner.
 * @param name - The character's name.
 * @param classId - The class.
 * @param seed - The seed for the scores and rolls.
 * @param tableId - The table to roll at. Defaults to the user's newest table.
 */
export async function createCharacter(
  user: TestUser,
  name: string,
  classId = 'fighter',
  seed = 1,
  tableId?: string,
): Promise<StoredCharacter> {
  const kits: Record<string, string[]> = {
    fighter: ['leather', 'sword'],
    cleric: ['leather', 'mace'],
    thief: ['leather', 'dagger'],
  };
  const kit = kits[classId] ?? [];
  return createFromRoll(
    user,
    {
      name,
      class_id: classId,
      alignment: 'lawful',
      purchases: kit.map((item_id) => ({ item_id })),
      equip_item_ids: kit,
    },
    seed,
    tableId,
  );
}

/**
 * Creates a character from choices with a fixed seed: rolls ability scores at a table, rolls the hit points and
 * the gold for the class, and creates the character from the roll.
 *
 * @param user - The owner.
 * @param choices - The character's choices, without `ability_roll_id`.
 * @param seed - The seed for the scores and rolls.
 * @param tableId - The table to roll at. Defaults to the user's newest table.
 */
export async function createFromRoll(
  user: TestUser,
  choices: CharacterChoices,
  seed = 1,
  tableId?: string,
): Promise<StoredCharacter> {
  const table = tableId ?? (await user.client.listTables()).items[0]?.id;
  if (table === undefined) throw new Error(`${user.name} has no table to roll at. Create or join one first.`);
  const roll = await user.client.rollAbilities(table, { seed });
  const starting = {
    class_id: choices.class_id,
    ...(choices.starting_spell_ids === undefined ? {} : { starting_spell_ids: choices.starting_spell_ids }),
  };
  await user.client.rollHitPoints(roll.id, starting);
  await user.client.rollStartingGold(roll.id, starting);
  return user.client.createCharacter({ ...choices, ability_roll_id: roll.id });
}

/**
 * The rules of a battle without a map and by side initiative. A new game has neither, so a test asks for them. A test that
 * then sets only `combat_mode: 'tactical'` gets a grid with the party's turn in phases.
 */
export const WITHOUT_A_MAP = { combat_mode: 'abstract', individual_initiative: false } as const;

/**
 * Creates a game with no referee, which fights {@link WITHOUT_A_MAP}.
 *
 * @param starter - Who starts it.
 * @param adventure_id - The adventure.
 */
export async function createGame(starter: TestUser, adventure_id: string): Promise<RefereeTableDetail> {
  const { id } = await starter.client.createTable({ kind: 'no_referee', adventure_id });
  return RefereeTableDetail.parse(
    await starter.client.updateTable(id, { settings: { ruleset: WITHOUT_A_MAP } }),
  );
}

/**
 * Creates a table with a referee, which fights {@link WITHOUT_A_MAP}, and has each player join it.
 *
 * @param referee - The referee.
 * @param players - The players.
 * @param name - The table's name.
 */
export async function createTable(
  referee: TestUser,
  players: TestUser[],
  name = 'Test table',
): Promise<RefereeTableDetail> {
  const table = await referee.client.createTable({ name });
  await referee.client.updateTable(table.id, { settings: { ruleset: WITHOUT_A_MAP } });
  for (const player of players) await player.client.joinTable(table.invite_code);
  return RefereeTableDetail.parse(await referee.client.getTable(table.id));
}

/**
 * Has the server start its games as bxvtt 0.25.0 did, with `referee: "present"` in the ruleset of a game with no referee
 * too. Such a game keeps that ruleset for as long as it lasts.
 *
 * @param server - The server.
 * @returns Puts the server back.
 */
export function startGamesAsBefore(server: TestServer): () => void {
  const { bxapi } = server.server.ctx;
  const post = bxapi.post.bind(bxapi) as (
    path: string,
    body?: unknown,
    ...rest: unknown[]
  ) => Promise<unknown>;
  const spy = vi.spyOn(bxapi, 'post').mockImplementation(((
    path: string,
    body?: unknown,
    ...rest: unknown[]
  ) => {
    const { ruleset } = (body ?? {}) as { ruleset?: object };
    const older = path === '/v1/sessions' && ruleset !== undefined;
    return post(
      path,
      older ? { ...(body as object), ruleset: { ...ruleset, referee: 'present' } } : body,
      ...rest,
    );
  }) as typeof bxapi.post);
  return () => spy.mockRestore();
}

/**
 * Adds a new character to the party in the town of a game with no referee, as the person's own, with the two commands of
 * the game service.
 *
 * @param user - The person.
 * @param tableId - The game.
 * @param name - The character's name.
 * @param choices - Other fields of `enrol_recruit`. Without them, the character is a fighter, which any scores allow.
 * @returns The game's answer to the second command.
 */
export async function addNewCharacter(
  user: TestUser,
  tableId: string,
  name: string,
  choices: { class_id?: string; starting_spell_ids?: string[] } = {},
): Promise<CommandResult> {
  const rolled = await user.client.sendCommand(tableId, { command_type: 'roll_recruit' });
  expect(rolled.rejections).toEqual([]);
  const added = await user.client.sendCommand(tableId, {
    command_type: 'enrol_recruit',
    name,
    class_id: 'fighter',
    alignment: 'neutral',
    ...choices,
  });
  expect(added.rejections).toEqual([]);
  return added;
}

/**
 * Waits until a condition holds, checking every 5 ms.
 *
 * @param condition - The condition.
 * @param timeoutMs - How long to wait.
 */
export async function waitFor(condition: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('The condition did not hold in time.');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/**
 * The strings that must never appear in anything a player receives. Each one marks referee-only data: a referee
 * event or feed entry, a referee pin, the referee view's dynamic and static parts, or a secret roll.
 */
export const REFEREE_MARKERS = [
  '"visibility":"referee',
  '"secret":true',
  '"dungeon_state"',
  '"command_log"',
  '"event_log"',
  '"listener_state"',
  '"allocator"',
  '"ledger"',
  '"fired_triggers"',
  '"treasure_snapshot_cp"',
  '"defeated_monsters"',
  '"monster_ids"',
  '"feature_handles"',
  '"referee_notes"',
  '"journey":{',
  '"region":{',
  '"placement":{',
  'hoard_generated',
  'surprise_rolled',
  'reaction_rolled',
];

/**
 * The player-visibility events that carry a `monster_ids` list of their own: the creatures that split off (osrlib
 * 2.17.0), the members of a group that joins a battle (osrlib 2.18.0), and the encounter's creatures on its start,
 * a parley's answer, a change of stance, and its end (osrlib 2.29.0).
 */
const EVENTS_WITH_MONSTER_IDS = new Set([
  'monster_fled',
  'monsters_left_behind',
  'encounter_group_joined',
  'encounter_started',
  'parley_answered',
  'stance_changed',
  'encounter_ended',
]);

/**
 * Whether the text at an index sits inside one of the events that list `monster_ids`. The marker `"monster_ids"` finds
 * a referee view's encounter group, whose player view has `members`, so a player's own event with the same key isn't it.
 */
function inEventWithMonsterIds(text: string, index: number): boolean {
  const before = text.slice(0, index);
  const at = before.lastIndexOf('"event_type":"');
  if (at < 0) return false;
  const type = /^"event_type":"([^"]*)"/.exec(before.slice(at))?.[1];
  return type !== undefined && EVENTS_WITH_MONSTER_IDS.has(type);
}

/**
 * Finds referee-only data in what a player received.
 *
 * @param texts - The player's HTTP bodies and WebSocket messages, as text.
 * @param extraMarkers - More strings that must not appear, such as the text of the referee notes.
 * @returns Each marker found, with a little context.
 */
export function findRefereeData(texts: string[], extraMarkers: string[] = []): string[] {
  const found: string[] = [];
  for (const text of texts) {
    for (const marker of [...REFEREE_MARKERS, ...extraMarkers]) {
      let index = text.indexOf(marker);
      while (index >= 0 && marker === '"monster_ids"' && inEventWithMonsterIds(text, index)) {
        index = text.indexOf(marker, index + marker.length);
      }
      if (index >= 0) found.push(`${marker}: …${text.slice(Math.max(0, index - 80), index + 80)}…`);
    }
    if (/"referee":\{/.test(text)) found.push('"referee":{ (a referee state)');
  }
  return found;
}

/**
 * Finds monster and NPC IDs in what a player received that bxapi's player projection hadn't shown the player. A
 * player may receive a creature's ID only once the player view listed it in `encounter.groups[].members`, or a
 * player-visibility event named it, in that message or an earlier one. Every event a player receives must have
 * player visibility.
 *
 * Pass one stream at a time, in the order the player received it, such as the HTTP bodies or the WebSocket
 * messages, so an ID counts as shown only after the message that showed it.
 *
 * @param texts - The player's HTTP bodies or WebSocket messages, as text, in order.
 * @param creatureIds - The monster and NPC IDs of the session, from the referee state.
 * @returns Each ID found before the player could know it, and each event without player visibility, with a
 *   little context.
 */
export function findUnshownCreatureIds(texts: string[], creatureIds: string[]): string[] {
  const shown = new Set<string>();
  const found: string[] = [];
  const learn = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(learn);
      return;
    }
    if (typeof value !== 'object' || value === null) return;
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.members) && typeof record.label === 'string') {
      // An encounter group of the player view.
      for (const member of record.members as { id?: unknown }[]) {
        if (typeof member.id === 'string') shown.add(member.id);
      }
    }
    if (Array.isArray(record.events)) {
      for (const event of record.events as Record<string, unknown>[]) {
        if (event.visibility !== 'player') {
          found.push(
            `an event with ${String(event.visibility)} visibility: ${JSON.stringify(event).slice(0, 160)}`,
          );
          continue;
        }
        const text = JSON.stringify(event);
        for (const id of creatureIds) if (text.includes(`"${id}"`)) shown.add(id);
      }
    }
    Object.values(record).forEach(learn);
  };
  for (const text of texts) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      continue;
    }
    learn(parsed);
    for (const id of creatureIds) {
      const index = text.indexOf(`"${id}"`);
      if (index >= 0 && !shown.has(id)) {
        found.push(`${id}: …${text.slice(Math.max(0, index - 80), index + 80)}…`);
      }
    }
  }
  return found;
}

/**
 * Waits until a connection has received a message of one type that passes a test, including messages that
 * arrived before the call.
 *
 * @param ws - The connection.
 * @param type - The message type.
 * @param predicate - The test.
 * @param timeoutMs - How long to wait.
 * @returns The first matching message.
 */
export async function received<T extends ServerMessage['type']>(
  ws: TestConnection,
  type: T,
  predicate: (message: Extract<ServerMessage, { type: T }>) => boolean = () => true,
  timeoutMs = 5000,
): Promise<Extract<ServerMessage, { type: T }>> {
  const find = () =>
    ws.messages.find(
      (message): message is Extract<ServerMessage, { type: T }> =>
        message.type === type && predicate(message as Extract<ServerMessage, { type: T }>),
    );
  await waitFor(() => find() !== undefined, timeoutMs);
  const match = find();
  if (match === undefined) throw new Error(`No ${type} message arrived.`);
  return match;
}

/**
 * Reads where the party stands from a game's player view: the level, the entered area that covers the party's
 * cell, and the features the party can reach there. A feature on a cell is reachable from that cell, and an
 * area-wide feature from anywhere in its area.
 *
 * @param game - The game state.
 * @returns `null` in town.
 */
export function viewHere(game: GameState): {
  level: GameState['view']['explored'][number];
  area: GameState['view']['explored'][number]['areas'][number] | null;
  features: GameState['view']['explored'][number]['features'];
} | null {
  const location = game.view.location;
  if (location.kind !== 'dungeon' || location.position == null) return null;
  const [x, y] = location.position;
  const level = game.view.explored.find(
    (entry) => entry.dungeon_id === location.dungeon_id && entry.level_number === location.level_number,
  );
  if (level === undefined) return null;
  const area =
    level.areas.find((entry) => entry.cells.some((cell) => cell[0] === x && cell[1] === y)) ?? null;
  const features = level.features.filter((feature) =>
    feature.cell != null
      ? feature.cell[0] === x && feature.cell[1] === y
      : feature.area_id != null && feature.area_id === area?.id,
  );
  return { level, area, features };
}

/** One request the server sent bxapi. */
export interface BxapiCall {
  method: string;
  path: string;
  /** The JSON body as sent, from `body` or `rawBody`, or `undefined` for none. */
  body: string | undefined;
}

/**
 * Records every request the server sends bxapi, from now until `stop`. It wraps `BxapiClient.request`, which every
 * call goes through: `get` and `post` call it, and the command pipeline calls it directly with `rawBody`. A test
 * that wraps `post` alone never sees a command.
 *
 * @param server - The test server.
 * @returns The calls so far, a count of POSTs whose path ends with a suffix, and `stop` to unwrap.
 */
export function recordBxapi(server: TestServer): {
  calls: BxapiCall[];
  posts: (suffix: string) => BxapiCall[];
  stop: () => void;
} {
  const bxapi = server.server.ctx.bxapi;
  const original = bxapi.request;
  const calls: BxapiCall[] = [];
  bxapi.request = (async (method: string, path: string, options?: Parameters<typeof original>[2]) => {
    const body = options?.rawBody ?? (options?.body === undefined ? undefined : JSON.stringify(options.body));
    calls.push({ method, path, body });
    return original.call(bxapi, method, path, options);
  }) as typeof bxapi.request;
  return {
    calls,
    posts: (suffix) => calls.filter((call) => call.method === 'POST' && call.path.endsWith(suffix)),
    stop: () => {
      bxapi.request = original;
    },
  };
}

/** One field of an event, found where a player's copy from bxvtt and the engine's copy disagree with the referee's. */
export interface CopyProblem {
  /** The event type and the path of the field, such as `trap.trap_ref`. */
  path: string;
  /** What is wrong. */
  problem: 'gains' | 'loses';
  detail: string;
}

/** The event types for which bxvtt removes a number that the engine keeps, so a missing field there is no loss. */
const REMOVES_OWN_NUMBERS = new Set([
  'attack_rolled',
  'saving_throw_rolled',
  'level_drained',
  'damage_dealt',
]);

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Walks an event as the referee, the engine's player copy, and bxvtt's player copy hold it, and records where bxvtt's
 * copy keeps what the engine withholds (a "gain") and where it drops what the engine keeps (a "loss").
 */
function walkCopies(
  type: string,
  path: string,
  referee: unknown,
  engine: unknown,
  mine: unknown,
  out: CopyProblem[],
): void {
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  if (isRecord(referee) && isRecord(engine)) {
    for (const key of Object.keys(referee)) {
      const mineValue = isRecord(mine) ? mine[key] : undefined;
      const present = isRecord(mine) && key in mine;
      if (isRecord(referee[key]) || (Array.isArray(referee[key]) && referee[key].every(isRecord))) {
        walkCopies(type, `${path}.${key}`, referee[key], engine[key], present ? mineValue : undefined, out);
        continue;
      }
      if (!same(referee[key], engine[key])) {
        // The engine withheld or changed this field. bxvtt's copy may omit it, or hold the engine's value.
        if (present && !same(mineValue, engine[key]))
          out.push({
            path: `${path}.${key}`,
            problem: 'gains',
            detail: `bxvtt keeps ${JSON.stringify(mineValue)}, the engine's copy has ${JSON.stringify(engine[key])}`,
          });
      } else if (!present && !REMOVES_OWN_NUMBERS.has(type)) {
        out.push({
          path: `${path}.${key}`,
          problem: 'loses',
          detail: `the engine keeps ${JSON.stringify(engine[key])}`,
        });
      }
    }
    return;
  }
  if (Array.isArray(referee) && Array.isArray(engine)) {
    referee.forEach((entry, index) =>
      walkCopies(
        type,
        `${path}[${index}]`,
        entry,
        engine[index],
        Array.isArray(mine) ? mine[index] : undefined,
        out,
      ),
    );
  }
}

/**
 * The engine's copy of an event without the initiative numbers of the companions in `hidden`, which bxvtt leaves out and
 * the engine still keeps (mmacy/osrlib-python#935).
 */
function withoutHiddenInitiative(
  event: Record<string, unknown> | undefined,
  hidden: readonly string[],
): Record<string, unknown> | undefined {
  if (event?.event_type !== 'initiative_rolled' && event?.event_type !== 'tactical_initiative_rolled')
    return event;
  const entries = event.entries as Array<{ key: string }>;
  return {
    ...event,
    entries: entries.map((entry) => (hidden.includes(entry.key) ? { key: entry.key } : entry)),
  };
}

/**
 * Compares a game's player events as bxvtt makes them with the copies the engine makes of the same events. It reads
 * the session's events from bxapi at referee visibility and at player visibility, makes bxvtt's copy of each
 * player-visible event with `redactEvent`, and reports every field where bxvtt's copy keeps what the engine's copy
 * blanks, and every field the engine's copy keeps that bxvtt's copy lacks, apart from the numbers bxvtt removes
 * itself (a monster's attack, saving throw, and damage).
 *
 * @param server - The test server.
 * @param sessionId - The game's bxapi session ID.
 * @param members - The IDs of the party's members.
 * @param hidden - The IDs of the companions whose sheets the players never saw.
 * @returns The number of events checked, their types, and the problems found.
 */
export async function comparePlayerCopies(
  server: TestServer,
  sessionId: string,
  members: readonly string[],
  hidden: readonly string[] = [],
): Promise<{ checked: number; types: string[]; problems: CopyProblem[] }> {
  const bxapi = server.server.ctx.bxapi;
  const page = (visibility: 'player' | 'referee') =>
    bxapi.get<{ events: Array<Record<string, unknown>> }>(
      `/v1/sessions/${encodeURIComponent(sessionId)}/events`,
      { visibility, limit: 500, after: 0 },
    );
  const referee = (await page('referee')).events.filter((event) => event.visibility === 'player');
  const engine = (await page('player')).events;
  if (engine.length !== referee.length)
    throw new Error(
      `The engine's player events (${engine.length}) differ in number from the referee's player events (${referee.length}).`,
    );
  const isMember = memberTest(members);
  const problems: CopyProblem[] = [];
  const types = new Set<string>();
  referee.forEach((event, index) => {
    const type = String(event.event_type);
    types.add(type);
    const mine = redactEvent(event as unknown as GameEvent, isMember, (id) => hidden.includes(id));
    walkCopies(type, type, event, withoutHiddenInitiative(engine[index], hidden), mine, problems);
  });
  return { checked: referee.length, types: [...types].sort(), problems };
}

/**
 * Stores a save document in bxapi and records it for a table, as the server records a save it makes. bxvtt has no route
 * that imports a save (mmacy/bxvtt#122).
 *
 * @returns The save's ID.
 */
export async function importSave(
  server: TestServer,
  user: TestUser,
  tableId: string,
  document: string,
): Promise<string> {
  const response = await fetch(`${BXAPI_URL}/v1/saves/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: document,
  });
  expect(response.status).toBe(201);
  const info = (await response.json()) as SaveInfo;
  server.server.ctx.db.run(
    `INSERT INTO saves (id, table_id, session_id, label, autosave, mode, clock_json, adventure_name, created_by,
     created_at, seq) VALUES (?, ?, 'ses_elsewhere', 'An imported save', 0, ?, ?, ?, ?, ?, 1)`,
    info.id,
    tableId,
    info.mode,
    JSON.stringify(info.clock),
    info.adventure_name,
    user.id,
    info.created_at,
  );
  return info.id;
}
