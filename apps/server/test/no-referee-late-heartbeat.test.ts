/**
 * A heartbeat that takes seconds to arrive, from the real connection of a page to a server on the computer's clock. The
 * test skips only the minute in which a player does nothing.
 */
import { TableConnection } from '@bxvtt/shared/client';
import type { PersonActivity, Presence } from '@bxvtt/shared/protocol';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { TestServer, TestUser } from './helpers';
import { BXAPI_URL, createCharacter, createUser, startServer, waitFor } from './helpers';
import { markedAdventure, toBattle } from './no-referee-adventure';

const ADVENTURE_ID = 'sample:mill';
const SEED = 715_202_612_239;
const HEARTBEAT_MS = 200;
const LATE_MS = 3500;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** How long a frame of a {@link SlowSocket} takes to arrive. */
let delay = 0;

/** A socket on a network that can become slow. It keeps the order of its frames. */
class SlowSocket extends WebSocket {
  override send(data: string): void {
    if (delay === 0) super.send(data);
    else setTimeout(() => super.send(data), delay);
  }
}

/** A person's open page. */
class Page {
  presence: Presence | undefined;
  activities: PersonActivity[] = [];
  answers = 0;
  readonly connection: TableConnection;

  constructor(user: TestUser, tableId: string, socket: typeof WebSocket = WebSocket) {
    this.connection = new TableConnection({
      url: server.wsUrl,
      token: user.token,
      tableId,
      WebSocket: socket,
      heartbeatMs: HEARTBEAT_MS,
    });
    this.connection.onAny((message) => {
      if ('presence' in message) this.presence = message.presence;
      if ('activities' in message && message.activities !== undefined) this.activities = message.activities;
      if (message.type === 'heartbeat') this.answers += 1;
    });
    this.connection.trackInput();
    this.connection.connect();
  }

  get away(): string[] {
    return (this.presence?.away ?? []).map((person) => person.user_id);
  }
}

let server: TestServer;
const pages: Page[] = [];

beforeAll(async () => {
  const goblin = (await (await fetch(`${BXAPI_URL}/v1/rules/monsters/goblin`)).json()) as Record<
    string,
    unknown
  >;
  server = await startServer({}, { 'mill.json': markedAdventure(goblin) });
}, 60_000);

afterAll(async () => {
  for (const page of pages) page.connection.close();
  vi.restoreAllMocks();
  await server.close();
}, 60_000);

it('leaves an idle player away when a heartbeat arrives late, and brings them back with their input', async () => {
  const [ana, ben, cass] = [
    await createUser(server, 'Ana'),
    await createUser(server, 'Ben'),
    await createUser(server, 'Cass'),
  ];
  const table = await ana.client.createTable({ kind: 'no_referee', adventure_id: ADVENTURE_ID });
  const { id } = table;
  for (const user of [ben, cass]) await user.client.joinTable(table.invite_code);
  for (const [user, name, seed] of [
    [ana, 'Wren', 21],
    [ben, 'Odo', 24],
  ] as const) {
    const character = await createCharacter(user, name, 'fighter', seed, id);
    await user.client.addToRoster(id, character.id);
  }
  await ana.client.updateTable(id, {
    settings: { ruleset: { combat_mode: 'tactical', individual_initiative: true } },
  });
  await ana.client.startGame(id, { adventure_id: ADVENTURE_ID, seed: SEED });
  await toBattle(ana, id);
  await ana.client.openTacticalRound(id);
  const game = await ana.client.getGame(id);
  const odo = game.view.party.find((member) => member.name === 'Odo')?.id ?? '';
  const wren = game.view.party.find((member) => member.name === 'Wren')?.id ?? '';
  const acting = async () => (await ana.client.getGame(id)).view.encounter?.tactical?.acting ?? [];
  if ((await acting()).includes(wren))
    await ana.client.sendCommand(id, { command_type: 'end_tactical_turn', character_id: wren });
  expect(await acting()).toEqual([odo]);

  const anas = new Page(ana, id);
  const bens = new Page(ben, id, SlowSocket);
  const casss = new Page(cass, id);
  pages.push(anas, bens, casss);
  await waitFor(() => pages.every((page) => page.presence !== undefined));

  // The minute goes by for the server and the pages alike, in steps that a heartbeat fits in.
  const now = Date.now.bind(Date);
  let ahead = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => now() + ahead);
  for (let step = 0; step < 5; step += 1) {
    ahead += 15_000;
    for (const page of [anas, casss]) page.connection.noteInput();
    await wait(2 * HEARTBEAT_MS);
  }
  await waitFor(() => String(anas.away) === ben.id);
  const { game_number = -1, revision } = await ana.client.getGame(id);
  anas.connection.sendActivity({ kind: 'orders', character_ids: [odo], game_number, revision });
  const holder = () => anas.activities.find(({ activity }) => activity.kind === 'orders')?.user_id;
  await waitFor(() => holder() === ana.id);

  delay = LATE_MS;
  const sentBefore = bens.answers;
  await wait(LATE_MS);
  // The orders last only a few seconds unless the page renews them, and a renewal is refused once Ben is back.
  anas.connection.sendActivity({ kind: 'orders', character_ids: [odo], game_number, revision });
  await waitFor(() => bens.answers > sentBefore + 2);
  await wait(2 * HEARTBEAT_MS);
  expect(anas.away).toEqual([ben.id]);
  expect(holder()).toBe(ana.id);
  expect((await ana.client.getGame(id)).revision).toBe(revision);

  // A second tab opens in the background, and everything it says is late.
  const second = new Page(ben, id, SlowSocket);
  pages.push(second);
  const renewal = setInterval(
    () => anas.connection.sendActivity({ kind: 'orders', character_ids: [odo], game_number, revision }),
    2000,
  );
  await vi.waitFor(() => expect(second.answers).toBeGreaterThan(2), 4 * LATE_MS);
  clearInterval(renewal);
  expect(anas.away).toEqual([ben.id]);
  expect(holder()).toBe(ana.id);

  delay = 0;
  second.connection.noteInput();
  await waitFor(() => anas.away.length === 0);
  await waitFor(() => holder() === undefined);
}, 60_000);
