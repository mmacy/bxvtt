/**
 * The two bounds of the rule in `docs/architecture.md`, "How the server decides that a player is idle", over a table of
 * timings. Each page is a real {@link TableConnection}. The test moves the one clock that the pages and the server share, and
 * decides when each heartbeat goes, and how long it and each opening request take to arrive.
 */
import type { PageInput } from '@bxvtt/shared/client';
import { newInput, newPageId, TableConnection } from '@bxvtt/shared/client';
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
/** How many frames of each kind have left one side, and how many have arrived at the other or had their answer. */
const traffic = { heartbeats: 0, read: 0, asked: 0, heard: 0, openings: 0, snapshots: 0 };
/** When the server first asked a page of this game. */
let firstAskedAt: number | null = null;

/** Waits until nothing is on its way, except what the {@link wire} holds. */
const settle = async (): Promise<void> => {
  while (
    traffic.heartbeats !== traffic.read ||
    traffic.openings !== traffic.snapshots ||
    traffic.asked !== traffic.heard
  )
    await new Promise((resolve) => setImmediate(resolve));
};

/** A person's open page. */
class Page {
  connection: TableConnection;
  isOpen = false;
  /** Whether the server has accepted its connection. */
  isIn = false;
  /** Whether its heartbeats go nowhere, as when its browser froze it. */
  isMute = false;
  nextBeat = Infinity;
  lastInput: PageInput | null = null;
  /** Whether its next opening request takes no time. */
  private isPrompt = false;
  private introduced = (): void => undefined;
  /** Whether the server has told the page that Ben is away. */
  seesBenAway = false;

  constructor(
    private readonly tableId: string,
    private readonly user: TestUser,
    /** How many seconds a frame takes to arrive. */
    private readonly delay = 0,
    readonly id = newPageId(),
    before: PageInput | null = null,
  ) {
    this.lastInput = before;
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
      if (message.type === 'snapshot') {
        traffic.snapshots += 1;
        this.isIn = true;
      }
      if ('presence' in message)
        this.seesBenAway = message.presence.away?.some((person) => person.user_id === ben.id) ?? false;
    });
    connection.trackInput(this.lastInput);
    return connection;
  }

  private sends(data: string, deliver: () => void): void {
    const isOpening = data.includes('"type":"auth"');
    if (isOpening) this.introduced();
    else if (this.isMute) return;
    const send = () => {
      traffic[isOpening ? 'openings' : 'heartbeats'] += 1;
      deliver();
    };
    if (this.delay === 0 || (isOpening && this.isPrompt)) send();
    else wire.push({ due: clock.now() + this.delay * 1000, page: this, deliver: send });
  }

  /**
   * Opens the page's connection.
   *
   * @param firstBeat - How many seconds later its first heartbeat goes.
   * @param isPrompt - Whether its opening request arrives at once.
   */
  async open(firstBeat = HEARTBEAT, isPrompt = false): Promise<void> {
    const sent = new Promise<void>((resolve) => (this.introduced = resolve));
    this.isPrompt = isPrompt;
    this.connection.connect();
    await sent;
    this.isOpen = true;
    this.nextBeat = clock.now() + firstBeat * 1000;
  }

  press(): void {
    this.lastInput = newInput();
    this.connection.noteInput(this.lastInput);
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
    const wasIn = this.isIn;
    this.isOpen = this.isIn = false;
    this.nextBeat = Infinity;
    this.connection.close();
    while (wasIn && hub.connectionsOf(this.tableId, this.user.id) === open)
      await new Promise((resolve) => setImmediate(resolve));
  }

  /** The browser loads the page again. */
  reloaded(id = this.id): Page {
    return new Page(this.tableId, this.user, this.delay, id, this.lastInput);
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
    if (sent) firstAskedAt ??= clock.now();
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
  what: 'opens' | 'key' | 'drops' | 'reloads' | 'reloads with a new ID' | 'freezes' | 'orders',
];

interface Timing {
  /** Ben's pages at the start, each with the second of its first heartbeat. */
  pages: Record<string, { beats: number; delay?: number; id?: string }>;
  steps?: Step[];
  /** Pages that open later and lose their connection before their first report. */
  mute?: string[];
  /** The page that had the last input, 1 ms before the game began to wait. The server hears of it at the start. */
  keyed?: string;
  /** The second of the server's first look at the game. It looks once a second. */
  looks?: number;
}

/**
 * Plays Ben's turn, and notes each moment in which Ben became away or came back.
 *
 * @param until - How many seconds to play.
 */
async function play({ pages: opening, steps = [], mute = [], keyed, looks = 0 }: Timing, until: number) {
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
  firstAskedAt = null;
  for (const [name, { beats, delay, id: pageId }] of Object.entries(opening)) {
    const before = name === keyed ? { ...newInput(), at: start - 1 } : null;
    const page = new Page(id, ben, delay, pageId, before);
    bens.set(name, page);
    pages.push(page);
    await page.open(beats, true);
    await settle();
  }

  const happens = async ([, name, what]: Step) => {
    let page = bens.get(name) ?? new Page(id, ben);
    page.isMute = mute.includes(name) || what === 'freezes';
    if (what === 'key') page.press();
    // The game refuses the order, because it isn't the character's turn, and it still says that Ben is here.
    if (what === 'orders') await expect(end(ben, 'Wren')).rejects.toThrow();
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
  let nextSweep = start + looks * 1000;
  for (;;) {
    const step = left[0] === undefined ? Infinity : start + left[0][0] * 1000;
    const now = Math.min(
      step,
      nextSweep,
      clock.nextTimer,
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
    await settle();
    if (nextSweep === now) {
      clock.run();
      nextSweep += SWEEP * 1000;
    }
    // A timer runs after everything else that happens at its moment.
    clock.runTimers();
    await settle();
    const isAway = away.isAway(id, ben.id);
    while (pages.some((page) => page.isIn && page.seesBenAway !== isAway))
      await new Promise((resolve) => setImmediate(resolve));
    if (isAway !== (changes.at(-1)?.away ?? false)) changes.push({ at: seconds(), away: isAway });
  }
  const askedAt = firstAskedAt === null ? null : Math.round(firstAskedAt - start) / 1000;
  return { changes, askedAt, endsBensTurn: () => end(ana, 'Odo') };
}

/** Pressed on a page whose frames take 110 ms, and lost with its connection. The page then connects again at `back`. */
const lostKey = (back: number): Timing => ({
  pages: { active: { beats: 15, delay: 0.11 }, quiet: { beats: 5 } },
  steps: [
    [59.95, 'active', 'key'],
    [60.05, 'active', 'drops'],
    [back, 'active', 'opens'],
  ],
});

/** Ben gives an order at `at`, while a frozen page keeps the check open. */
const orderDuringCheck = (at: number): Timing => ({
  pages: { frozen: { beats: 15 }, quiet: { beats: 5 } },
  steps: [
    [55, 'frozen', 'freezes'],
    [at, 'quiet', 'orders'],
  ],
});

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
  [
    'a key at 59.950 that is lost, and an opening request that arrives just before the deadline',
    lostKey(89.889),
    59.95,
  ],
  [
    'a key at 59.950 whose report arrives just before the deadline',
    {
      pages: { active: { beats: 15, delay: 30.049 }, quiet: { beats: 5 } },
      steps: [[59.95, 'active', 'key']],
    },
    59.95,
  ],
  ['an order just before the deadline', orderDuringCheck(89.999), 89.999],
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
    const { changes, askedAt } = await play(
      timing,
      Math.max(LIMIT + BOUND + 30, ...(timing.steps ?? []).map(([at]) => at + 1)),
    );
    expect(changes[0]?.away).toBe(true);
    expect(changes[0]?.at).toBeGreaterThanOrEqual(LIMIT);
    expect(changes[0]?.at).toBeLessThanOrEqual(LIMIT + by);
    // Nobody asks a player who has no page to ask.
    expect(askedAt ?? LIMIT).toBeLessThanOrEqual(LIMIT + SWEEP);
    expect(changes[0]?.at).toBeLessThanOrEqual((askedAt ?? LIMIT) + BOUND);
    // Nothing that the pages do brings the player back.
    expect(changes.slice(1)).toEqual([]);
  },
  20_000,
);

const ENDS: [name: string, timing: Timing, at: number][] = [
  ['a lost key, and an opening request that arrives at the deadline', lostKey(89.89), LIMIT + BOUND],
  ['a lost key, and an opening request that arrives just after the deadline', lostKey(89.891), LIMIT + BOUND],
  ['an order that arrives at the deadline', orderDuringCheck(LIMIT + BOUND), LIMIT + BOUND],
  [
    'a report of a key that arrives at the deadline',
    {
      pages: { active: { beats: 15, delay: 30.05 }, quiet: { beats: 5 } },
      steps: [[59.95, 'active', 'key']],
    },
    LIMIT + BOUND,
  ],
  [
    'a check that begins between two looks of the server at the game',
    {
      pages: { frozen: { beats: 15 }, quiet: { beats: 0 } },
      steps: [[55, 'frozen', 'freezes']],
      looks: 0.9,
    },
    LIMIT + BOUND,
  ],
  [
    'a page that loads again just before the limit, and repeats an input that the server has counted',
    {
      pages: { active: { beats: 5, delay: 3.5 }, frozen: { beats: 15 }, quiet: { beats: 5 } },
      steps: [
        [55, 'frozen', 'freezes'],
        [59.9, 'active', 'reloads'],
      ],
      keyed: 'active',
    },
    LIMIT + BOUND,
  ],
  [
    'news during the check of an input whose own limit passed at 81',
    {
      pages: { active: { beats: 5, delay: 1 }, frozen: { beats: 14.9 }, quiet: { beats: 5 } },
      steps: [
        [20, 'active', 'key'],
        [20.001, 'active', 'drops'],
        [55, 'frozen', 'freezes'],
        [88.9, 'active', 'opens'],
      ],
    },
    81 + BOUND,
  ],
  [
    'an answer that is lost, and an opening request that names the check',
    {
      pages: { only: { beats: 5, delay: 0.11 } },
      steps: [
        [60.05, 'only', 'drops'],
        [65, 'only', 'opens'],
      ],
    },
    65.11,
  ],
  [
    'a page that connects again without news just before the deadline',
    {
      pages: { active: { beats: 15, delay: 0.11 }, frozen: { beats: 15 }, quiet: { beats: 5 } },
      steps: [
        [55, 'frozen', 'freezes'],
        [60.05, 'active', 'drops'],
        [89.85, 'active', 'opens'],
      ],
    },
    LIMIT + BOUND,
  ],
];

it.each(ENDS)(
  'ends the check at its own moment, and an input that arrives then is too late: %s',
  async (_, timing, at) => {
    const { changes, endsBensTurn } = await play(timing, at + 5);
    expect(changes).toEqual([{ at, away: true }]);
    await endsBensTurn();
  },
  20_000,
);

it('brings back a player whose key arrived after the deadline with their next key', async () => {
  const { pages: open, steps = [] } = lostKey(89.891);
  const { changes } = await play({ pages: open, steps: [...steps, [95, 'active', 'key']] }, 100);
  expect(changes).toEqual([
    { at: LIMIT + BOUND, away: true },
    { at: 95.11, away: false },
  ]);
});
