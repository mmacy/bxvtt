import { randomUUID } from 'node:crypto';
import type {
  ClientMessage,
  GameState,
  PersonActivity,
  Presence,
  ServerMessage,
} from '@bxvtt/shared/protocol';
import type { Clock } from '../src/util';
import type { TestServer, TestUser } from './helpers';
import { waitFor } from './helpers';

const SECOND = 1000;

/** A clock that only the test moves. */
export class HandClock implements Clock {
  private time = Date.now();
  private readonly works = new Set<{ ms: number; next: number; work: () => void }>();
  private readonly timers = new Set<{ at: number; work: () => void }>();

  now = (): number => this.time;

  every = (ms: number, work: () => void): (() => void) => {
    const entry = { ms, next: this.time + ms, work };
    this.works.add(entry);
    return () => this.works.delete(entry);
  };

  after = (ms: number, work: () => void): (() => void) => {
    const timer = { at: this.time + ms, work };
    this.timers.add(timer);
    return () => this.timers.delete(timer);
  };

  /** When the next timer runs. */
  get nextTimer(): number {
    return Math.min(...[...this.timers].map(({ at }) => at));
  }

  /** Runs the timers that are due. */
  runTimers(): void {
    for (const timer of this.timers) {
      if (timer.at > this.time || !this.timers.delete(timer)) continue;
      timer.work();
    }
  }

  /** Moves the time without running the repeated work. */
  move(ms: number): void {
    this.time += ms;
  }

  /** Runs the timers and the repeated work that are due, once each. */
  run(): void {
    this.runTimers();
    for (const entry of this.works) {
      if (entry.next > this.time) continue;
      entry.next = this.time + entry.ms;
      entry.work();
    }
  }
}

/** The clock of the test file's server. */
export const clock = new HandClock();
/** Every open tab, which answers the server while time moves. */
export const tabs = new Set<Tab>();

/** What a page keeps when it connects again, and passes on when it loads again. */
interface PageInput {
  /** The page's ID. */
  page?: string;
  /** When the person last did something on the page, or `null` when they haven't. */
  inputAt: number | null;
  /** The name of the absence that an input ended, after the page heard of the absence. */
  endsAbsence?: string;
}

/** A person's browser tab, whose input the test decides. */
export class Tab {
  readonly messages: ServerMessage[] = [];
  /** Whether the page has yet to tell the server of its last input on this connection. */
  private isInputUnsent = true;
  /** Whether the tab is on its way to {@link tabs}. A tab that a test took out of there is one that its browser froze. */
  private isOpening = true;
  /** Checks that run when a message arrives, for the waits in progress. */
  private readonly checks = new Set<() => void>();
  private constructor(
    private readonly socket: WebSocket,
    private readonly userId: string,
    /** Whether the person keeps moving the pointer. */
    public busy: boolean,
    private input: PageInput,
  ) {
    this.input = { page: randomUUID(), ...input };
  }

  /**
   * Opens a tab, which tells the server at once of its page's last input.
   *
   * @param page - What the page knows of its person's input, when it isn't a new one.
   * @param late - How long the first heartbeat takes to arrive.
   */
  static async open(
    server: TestServer,
    user: TestUser,
    tableId: string,
    busy = true,
    page: PageInput = { inputAt: null },
    late = 0,
  ): Promise<Tab> {
    const socket = new WebSocket(server.wsUrl);
    const tab = new Tab(socket, user.id, busy, page);
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as ServerMessage;
      tab.messages.push(message);
      if (message.type === 'idle_check' && (tab.isOpening || tabs.has(tab))) tab.send({ check: message.id });
      for (const check of tab.checks) check();
    });
    await new Promise((resolve) => socket.addEventListener('open', resolve));
    socket.send(JSON.stringify({ type: 'auth', token: user.token, table_id: tableId }));
    await tab.arrives('snapshot', 0);
    await tab.report(late);
    tabs.add(tab);
    tab.isOpening = false;
    return tab;
  }

  private count(type: ServerMessage['type']): number {
    return this.messages.filter((message) => message.type === type).length;
  }

  /**
   * Waits until more than `before` messages of a type have arrived, and goes on as soon as one does. Time moves by
   * dozens of heartbeats in a test, so a poll would add its interval to each one.
   */
  private async arrives(type: ServerMessage['type'], before: number): Promise<void> {
    if (this.count(type) > before) return;
    await new Promise<void>((resolve, reject) => {
      const check = (): void => {
        if (this.count(type) <= before) return;
        clearTimeout(timer);
        this.checks.delete(check);
        resolve();
      };
      const timer = setTimeout(() => {
        this.checks.delete(check);
        reject(new Error(`No ${type} message arrived in time.`));
      }, 5000);
      this.checks.add(check);
    });
  }

  /** The same page on a new connection, after the old one dropped. It remembers when its person last did something. */
  async reconnected(server: TestServer, user: TestUser, tableId: string): Promise<Tab> {
    return Tab.open(server, user, tableId, this.busy, this.input);
  }

  /** The page's ID. */
  get page(): string | undefined {
    return this.input.page;
  }

  /** The person does something, which the tab tells the server with its next heartbeat. */
  noteInput(): void {
    const absence = this.absence;
    this.input = {
      page: this.input.page,
      inputAt: clock.now(),
      ...(absence === undefined ? {} : { endsAbsence: absence }),
    };
    this.isInputUnsent = true;
  }

  /** The name of the person's absence, as far as the page has heard. */
  private get absence(): string | undefined {
    return this.presence?.away?.find((person) => person.user_id === this.userId)?.absence;
  }

  /**
   * Sends a heartbeat and waits for the answer, so the server has read what the tab said.
   *
   * @param late - How long the heartbeat takes to arrive.
   */
  async beat(late = 0): Promise<void> {
    if (this.busy) this.noteInput();
    await this.report(late);
  }

  /**
   * Sends a heartbeat with what the page knows now, and waits for the answer.
   *
   * @param late - How long the heartbeat takes to arrive.
   */
  async report(late = 0): Promise<void> {
    const before = this.count('heartbeat');
    this.send({}, late);
    await this.arrives('heartbeat', before);
  }

  private send(more: { check?: string }, late = 0): void {
    const { page, inputAt, endsAbsence } = this.input;
    const idle_ms = inputAt === null || !this.isInputUnsent ? null : clock.now() - inputAt;
    const ends = endsAbsence !== undefined && endsAbsence === this.absence;
    this.isInputUnsent = false;
    clock.move(late);
    this.say({ type: 'heartbeat', page, idle_ms, ...(ends ? { ends_absence: endsAbsence } : {}), ...more });
  }

  /** The person moves the pointer once the page shows all that the server has said, and the tab tells the server at once. */
  async touch(): Promise<void> {
    await this.report(0);
    this.noteInput();
    await this.report(0);
  }

  /** Sends a message. The answer to the next {@link beat} shows that the server has read it. */
  say(message: ClientMessage): void {
    this.socket.send(JSON.stringify(message));
  }

  /** What the tab says that people are in the middle of. */
  get activities(): PersonActivity[] {
    const last = this.messages.findLast(
      (message) => message.type === 'activities' || message.type === 'snapshot',
    );
    return last !== undefined && 'activities' in last ? (last.activities ?? []) : [];
  }

  /** The game that the tab shows. */
  get game(): GameState | null {
    const last = this.messages.findLast((message) => message.type === 'game' || message.type === 'snapshot');
    return last !== undefined && 'game' in last ? last.game : null;
  }

  get presence(): Presence | undefined {
    const last = this.messages.findLast(
      (message) => message.type === 'presence' || message.type === 'snapshot',
    );
    return last !== undefined && 'presence' in last ? last.presence : undefined;
  }

  /** Closes the tab, and waits until the server has heard it. */
  async close(server: TestServer, user: TestUser, tableId: string): Promise<void> {
    tabs.delete(this);
    const { hub } = server.server.ctx;
    const open = hub.connectionsOf(tableId, user.id);
    this.socket.close();
    await waitFor(() => hub.connectionsOf(tableId, user.id) < open);
  }

  drop(): void {
    tabs.delete(this);
    this.socket.close();
  }
}

/** Runs the server's repeated work, and waits until every tab has answered the server and heard what came of it. */
export async function run(): Promise<void> {
  clock.run();
  // The first answer comes after the server's question, and the second after what the server made of the answers.
  for (let round = 0; round < 2; round += 1) await Promise.all([...tabs].map((tab) => tab.report()));
}

/** Moves time on in steps that a heartbeat fits in, so nobody with an open tab seems gone. */
export async function pass(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 10 * SECOND) {
    clock.move(Math.min(left, 10 * SECOND));
    for (const tab of tabs) await tab.beat();
    await run();
  }
}
