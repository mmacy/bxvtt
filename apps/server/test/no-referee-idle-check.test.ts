/**
 * The two bounds of the rule in `docs/architecture.md`, "How the server decides that a player is idle", over a table of
 * timings. Each page is a real {@link TableConnection}. The test moves the one clock that the pages and the server share, and
 * decides when each heartbeat goes and how long it takes to arrive.
 */
import { newPageId, TableConnection } from '@bxvtt/shared/client';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { ANSWER_MS, CHECK_MAX_MS, IDLE_TURN_MS } from '../src/away';
import type { TestServer, TestUser } from './helpers';
import { BXAPI_URL, createCharacter, createUser, startServer } from './helpers';
import { markedAdventure, toBattle } from './no-referee-adventure';
import { clock } from './tabs';

const ADVENTURE_ID = 'sample:mill';
const SEED = 715_202_612_239;
const HEARTBEAT = 20;
const LIMIT = IDLE_TURN_MS / 1000;
const BOUND = CHECK_MAX_MS / 1000;
/** The server looks for idle people once a second. */
const SWEEP = 1;

let server: TestServer;
let ana: TestUser;
let ben: TestUser;

/** Frames on their way to the server. */
let wire: { due: number; page: Page; deliver: () => void }[] = [];
/** How many heartbeats and questions have left one side and arrived at the other. */
const traffic = { heartbeats: 0, read: 0, asked: 0, heard: 0 };

/** Waits until nothing is on its way, except what the {@link wire} holds. */
const settle = async (): Promise<void> => {
  while (traffic.heartbeats !== traffic.read || traffic.asked !== traffic.heard)
    await new Promise((resolve) => setImmediate(resolve));
};

/** A person's open page. */
class Page {
  connection: TableConnection;
  isOpen = false;
  /** Whether its heartbeats go nowhere, as when its browser froze it. */
  isMute = false;
  nextBeat = Infinity;
  lastInputAt: number | null = null;
  /** Whether the server has told the page that Ben is away. */
  seesBenAway = false;

  constructor(
    private readonly tableId: string,
    private readonly user: TestUser,
    /** How many seconds a frame takes to arrive. */
    private readonly delay = 0,
    readonly id = newPageId(),
    before: number | null = null,
  ) {
    this.lastInputAt = before;
    this.connection = this.load();
  }

  private load(): TableConnection {
    // The socket belongs to this page.
    const arrives = (data: string, deliver: () => void) => this.sends(data, deliver);
    class PageSocket extends WebSocket {
      override send(data: string): void {
        arrives(data, () => super.send(data));
      }
    }
    const connection = new TableConnection({
      url: server.wsUrl,
      token: this.user.token,
      tableId: this.tableId,
      pageId: this.id,
      WebSocket: PageSocket,
      // The test sends the heartbeats.
      heartbeatMs: 2 ** 30,
    });
    connection.onAny((message) => {
      if (message.type === 'idle_check') traffic.heard += 1;
      if ('presence' in message)
        this.seesBenAway = message.presence.away?.some((person) => person.user_id === ben.id) ?? false;
    });
    connection.trackInput(this.lastInputAt);
    return connection;
  }

  private sends(data: string, deliver: () => void): void {
    if (!data.includes('"type":"heartbeat"')) {
      deliver();
      return;
    }
    if (this.isMute) return;
    const send = () => {
      traffic.heartbeats += 1;
      deliver();
    };
    if (this.delay === 0) send();
    else wire.push({ due: clock.now() + this.delay * 1000, page: this, deliver: send });
  }

  async open(firstBeat = HEARTBEAT): Promise<void> {
    const snapshot = this.connection.next('snapshot');
    this.connection.connect();
    await snapshot;
    this.isOpen = true;
    this.nextBeat = clock.now() + firstBeat * 1000;
  }

  press(): void {
    this.lastInputAt = clock.now();
    this.connection.noteInput();
  }

  beat(): void {
    this.connection.report();
    this.nextBeat += HEARTBEAT * 1000;
  }

  /** The page loses its connection, and what was on its way. */
  async drop(): Promise<void> {
    const { hub } = server.server.ctx;
    const open = hub.connectionsOf(this.tableId, this.user.id);
    wire = wire.filter((frame) => frame.page !== this);
    this.isOpen = false;
    this.nextBeat = Infinity;
    this.connection.close();
    while (hub.connectionsOf(this.tableId, this.user.id) === open)
      await new Promise((resolve) => setImmediate(resolve));
  }

  /** The browser loads the page again. */
  reloaded(id = this.id): Page {
    return new Page(this.tableId, this.user, this.delay, id, this.lastInputAt);
  }
}

beforeAll(async () => {
  const goblin = (await (await fetch(`${BXAPI_URL}/v1/rules/monsters/goblin`)).json()) as Record<
    string,
    unknown
  >;
  server = await startServer({ clock }, { 'mill.json': markedAdventure(goblin) });
  ana = await createUser(server, 'Ana');
  ben = await createUser(server, 'Ben');
  const { away, hub } = server.server.ctx;
  const { reported } = away;
  vi.spyOn(away, 'reported').mockImplementation((...report) => {
    reported.apply(away, report);
    traffic.read += 1;
  });
  const { sendTo } = hub;
  vi.spyOn(hub, 'sendTo').mockImplementation((...message) => {
    const sent = sendTo.apply(hub, message);
    if (sent) traffic.asked += 1;
    return sent;
  });
}, 60_000);

const pages: Page[] = [];

afterEach(async () => {
  wire = [];
  for (const page of pages.splice(0)) if (page.isOpen) await page.drop();
  vi.mocked(Date.now).mockRestore();
});

afterAll(async () => {
  vi.restoreAllMocks();
  await server.close();
}, 60_000);

/** Something that happens to one of Ben's pages: `at` seconds after the game began to wait for Ben. */
type Step = [
  at: number,
  page: string,
  what: 'opens' | 'key' | 'drops' | 'reloads' | 'reloads with a new ID' | 'freezes',
];

interface Timing {
  /** Ben's pages at the start, each with the second of its first heartbeat. */
  pages: Record<string, { beats: number; delay?: number; id?: string }>;
  steps?: Step[];
  /** Pages that open later and lose their connection before their first report. */
  mute?: string[];
}

/**
 * Plays Ben's turn, and notes each moment in which Ben became away or came back.
 *
 * @param until - How many seconds to play.
 */
async function play({ pages: opening, steps = [], mute = [] }: Timing, until: number) {
  const table = await ana.client.createTable({ kind: 'no_referee', adventure_id: ADVENTURE_ID });
  const { id } = table;
  await ben.client.joinTable(table.invite_code);
  for (const [user, name, seed] of [
    [ana, 'Wren', 21],
    [ben, 'Odo', 24],
  ] as const)
    await user.client.addToRoster(id, (await createCharacter(user, name, 'fighter', seed, id)).id);
  const ruleset = { combat_mode: 'tactical', individual_initiative: true } as const;
  await ana.client.updateTable(id, { settings: { ruleset } });
  await ana.client.startGame(id, { adventure_id: ADVENTURE_ID, seed: SEED });
  await toBattle(ana, id);
  await ana.client.openTacticalRound(id);
  const { party } = (await ana.client.getGame(id)).view;
  const idOf = (name: string) => party.find((member) => member.name === name)?.id ?? '';
  const end = (user: TestUser, name: string) =>
    user.client.sendCommand(id, { command_type: 'end_tactical_turn', character_id: idOf(name) });
  const acting = async () => (await ana.client.getGame(id)).view.encounter?.tactical?.acting;
  if ((await acting())?.includes(idOf('Wren'))) await end(ana, 'Wren');
  expect(await acting()).toEqual([idOf('Odo')]);

  vi.spyOn(Date, 'now').mockImplementation(clock.now);
  const start = clock.now();
  const seconds = () => Math.round(clock.now() - start) / 1000;
  const anas = new Page(id, ana);
  const bens = new Map<string, Page>();
  pages.push(anas);
  await anas.open();
  for (const [name, { beats, delay, id: pageId }] of Object.entries(opening)) {
    const page = new Page(id, ben, delay, pageId);
    bens.set(name, page);
    pages.push(page);
    await page.open(beats);
  }

  const happens = async ([, name, what]: Step) => {
    let page = bens.get(name) ?? new Page(id, ben);
    page.isMute = mute.includes(name) || what === 'freezes';
    if (what === 'key') page.press();
    if (what === 'drops' || what.startsWith('reloads')) await page.drop();
    if (what === 'reloads') page = page.reloaded();
    if (what === 'reloads with a new ID') page = page.reloaded(newPageId());
    if (what === 'opens' || what.startsWith('reloads')) await page.open();
    if (what === 'freezes') page.nextBeat = Infinity;
    if (!pages.includes(page)) pages.push(page);
    bens.set(name, page);
  };
  const { away } = server.server.ctx;
  const changes: { at: number; away: boolean }[] = [];
  const left = [...steps].sort(([a], [b]) => a - b);
  let nextSweep = start;
  for (;;) {
    const step = left[0] === undefined ? Infinity : start + left[0][0] * 1000;
    const now = Math.min(
      step,
      nextSweep,
      ...wire.map(({ due }) => due),
      ...pages.map((page) => page.nextBeat),
    );
    if (now > start + until * 1000) break;
    clock.move(now - clock.now());
    if (step === now) {
      const next = left.shift();
      if (next !== undefined) await happens(next);
    }
    const arriving = wire.filter(({ due }) => due <= now);
    wire = wire.filter(({ due }) => due > now);
    for (const { deliver } of arriving) deliver();
    for (const page of pages) if (page.nextBeat <= now) page.beat();
    if (nextSweep === now) {
      clock.run();
      nextSweep += SWEEP * 1000;
    }
    await settle();
    const isAway = away.isAway(id, ben.id);
    while (pages.some((page) => page.isOpen && page.seesBenAway !== isAway))
      await new Promise((resolve) => setImmediate(resolve));
    if (isAway !== (changes.at(-1)?.away ?? false)) changes.push({ at: seconds(), away: isAway });
  }
  return { changes, endsBensTurn: () => end(ana, 'Odo') };
}

const SEEN: [name: string, timing: Timing, key: number][] = [
  [
    'reports at 65 and 75, and a key just after 65',
    { pages: { active: { beats: 5 }, quiet: { beats: 15 } }, steps: [[65.001, 'active', 'key']] },
    65.001,
  ],
  [
    'reports at 60 and 79, and a key at 61',
    { pages: { active: { beats: 0 }, quiet: { beats: 19 } }, steps: [[61, 'active', 'key']] },
    61,
  ],
  [
    'two pages whose reports are 10 seconds apart, and a key that waits for the next report',
    {
      pages: { active: { beats: 5 }, quiet: { beats: 15 } },
      steps: [
        [46, 'active', 'key'],
        [59, 'active', 'key'],
      ],
    },
    59,
  ],
  [
    'a report sampled at 59.900 and delivered at 60.010, and a key at 59.950',
    { pages: { only: { beats: 19.9, delay: 0.11 } }, steps: [[59.95, 'only', 'key']] },
    59.95,
  ],
  [
    'a page that has said nothing since it opened, and a key on its way when the limit passes',
    {
      pages: { held: { beats: 1000, delay: 0.5 }, other: { beats: 5 } },
      steps: [
        [10, 'other', 'key'],
        [69.95, 'held', 'key'],
      ],
    },
    69.95,
  ],
  [
    'a page that answers late about an old key, and meanwhile a key on a page that has answered',
    {
      pages: { active: { beats: 5, delay: 3.5 }, held: { beats: 1000, delay: 6 } },
      steps: [
        [1, 'held', 'key'],
        [5, 'held', 'key'],
        [70.5, 'active', 'key'],
      ],
    },
    70.5,
  ],
  [
    'pages whose frames take 3.5 seconds, and a key just before the limit',
    {
      pages: { active: { beats: 5, delay: 3.5 }, quiet: { beats: 15, delay: 3.5 } },
      steps: [
        [46, 'active', 'key'],
        [59.999, 'active', 'key'],
      ],
    },
    59.999,
  ],
  [
    'a key at 50 that is lost with the connection of its page until 65, while a quiet page stays',
    {
      pages: { active: { beats: 0, delay: 1 }, quiet: { beats: 5 } },
      steps: [
        [50, 'active', 'key'],
        [50.001, 'active', 'drops'],
        [65, 'active', 'opens'],
      ],
    },
    50,
  ],
  [
    'the same, when both pages have one ID',
    {
      pages: { active: { beats: 0, delay: 1, id: 'the-same' }, quiet: { beats: 5, id: 'the-same' } },
      steps: [
        [50, 'active', 'key'],
        [50.001, 'active', 'drops'],
        [65, 'active', 'opens'],
      ],
    },
    50,
  ],
  [
    'two pages with the same ID that both lose their connection, and the quiet one is back first',
    {
      pages: { active: { beats: 0, delay: 1, id: 'the-same' }, quiet: { beats: 5, id: 'the-same' } },
      steps: [
        [55, 'active', 'key'],
        [55.001, 'active', 'drops'],
        [56, 'quiet', 'drops'],
        [57, 'quiet', 'opens'],
        [80, 'active', 'opens'],
      ],
    },
    55,
  ],
  [
    'the same on the only page',
    {
      pages: { only: { beats: 0, delay: 1 } },
      steps: [
        [50, 'only', 'key'],
        [50.001, 'only', 'drops'],
        [65, 'only', 'opens'],
      ],
    },
    50,
  ],
  [
    'a key just before a page loads again',
    {
      pages: { active: { beats: 0, delay: 1 }, quiet: { beats: 5 } },
      steps: [
        [59.9, 'active', 'key'],
        [59.95, 'active', 'reloads'],
      ],
    },
    59.9,
  ],
];

it.each(SEEN)(
  'never marks a player away who did something inside the limit: %s',
  async (_, timing, key) => {
    const { changes, endsBensTurn } = await play(timing, key + LIMIT - 0.5);
    // Someone who was away before the key is back with it.
    expect(changes.filter(({ at, away }) => away && at >= key)).toEqual([]);
    expect(changes.at(-1)?.away ?? false).toBe(false);
    await expect(endsBensTurn()).rejects.toMatchObject({ problem: { status: 403 } });
  },
  20_000,
);

/** The same thing over and over, each time some seconds after the last. */
const every = (seconds: number, until: number, step: (at: number, turn: number) => Step[]): Step[] =>
  Array.from({ length: Math.floor(until / seconds) }, (_, turn) => step((turn + 1) * seconds, turn)).flat();

/** Each has the most seconds after the limit, when that is less than the bound. */
const UNSEEN: [name: string, timing: Timing, by?: number][] = [
  ['one page', { pages: { only: { beats: 5 } } }, 1],
  ['two pages', { pages: { one: { beats: 5 }, two: { beats: 15 } } }, 1],
  [
    'pages whose frames take 3.5 seconds',
    { pages: { one: { beats: 5, delay: 3.5 }, two: { beats: 15, delay: 3.5 } } },
    1 + 2 * 3.5,
  ],
  [
    'two pages with the same ID',
    { pages: { one: { beats: 5, id: 'the-same' }, two: { beats: 15, id: 'the-same' } } },
    1,
  ],
  ['the only page drops at 50', { pages: { only: { beats: 5 } }, steps: [[50, 'only', 'drops']] }],
  [
    'one of two pages drops at 50',
    { pages: { one: { beats: 5 }, two: { beats: 15 } }, steps: [[50, 'one', 'drops']] },
  ],
  [
    'a page drops just before the report that would pass the limit',
    { pages: { one: { beats: 0 }, two: { beats: 5 } }, steps: [[59.998, 'one', 'drops']] },
  ],
  [
    'a page falls silent after a report at 59 and drops at 118',
    {
      pages: { one: { beats: 19 }, two: { beats: 5 } },
      steps: [
        [59.001, 'one', 'freezes'],
        [118, 'one', 'drops'],
      ],
    },
  ],
  [
    'a page that its browser froze at the start',
    { pages: { one: { beats: 19 }, two: { beats: 5 } }, steps: [[1, 'one', 'freezes']] },
    1 + ANSWER_MS / 1000,
  ],
  [
    'two pages that drop in turn every 20 seconds',
    {
      pages: { one: { beats: 5 }, two: { beats: 15 } },
      steps: every(20, 200, (at, turn) => [
        [at, turn % 2 === 0 ? 'one' : 'two', 'drops'],
        [at + 10, turn % 2 === 0 ? 'one' : 'two', 'opens'],
      ]),
    },
  ],
  [
    'a page that loads again every 25 seconds',
    { pages: { only: { beats: 5 } }, steps: every(25, 200, (at) => [[at, 'only', 'reloads']]) },
    1,
  ],
  [
    'a page that loads again every 25 seconds with a new ID',
    { pages: { only: { beats: 5 } }, steps: every(25, 200, (at) => [[at, 'only', 'reloads with a new ID']]) },
  ],
  [
    'a second page that opens every 20 seconds and drops before it reports',
    {
      pages: { quiet: { beats: 5 } },
      mute: ['second'],
      steps: every(20, 400, (at) => [
        [at, 'second', 'opens'],
        [at + 1, 'second', 'drops'],
      ]),
    },
  ],
];

it.each(UNSEEN)(
  `marks a player with no input away within ${BOUND} seconds of the limit: %s`,
  async (_, timing, by = BOUND + SWEEP) => {
    const { changes } = await play(
      timing,
      Math.max(LIMIT + BOUND + 30, ...(timing.steps ?? []).map(([at]) => at + 1)),
    );
    expect(changes[0]?.away).toBe(true);
    expect(changes[0]?.at).toBeGreaterThanOrEqual(LIMIT);
    expect(changes[0]?.at).toBeLessThanOrEqual(LIMIT + by);
    // Nothing that the pages do brings the player back.
    expect(changes.slice(1)).toEqual([]);
  },
  20_000,
);
