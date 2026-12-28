import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AwayPerson, ClientMessage, PageReport } from '../protocol';
import { newInput, TableConnection } from './connection';

/** A socket that records what the connection sends, and that the test answers for the server. */
class FakeSocket extends EventTarget {
  static last: FakeSocket;
  readonly sent: ClientMessage[] = [];
  closed = false;

  constructor() {
    super();
    FakeSocket.last = this;
  }

  send(text: string): void {
    this.sent.push(JSON.parse(text) as ClientMessage);
  }

  close(): void {
    this.closed = true;
  }

  receive(message: object): void {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }));
  }

  /** The heartbeats without the IDs of the page and the input. */
  get heartbeats(): object[] {
    return this.sent.flatMap((message) => {
      if (message.type !== 'heartbeat') return [];
      const { page: _, input: __, ...rest } = message;
      return [rest];
    });
  }

  /** What the page reports in the opening request and in each heartbeat. */
  get reports(): Partial<PageReport>[] {
    return this.sent.flatMap((message) => {
      if (message.type === 'auth') return message.report ?? [];
      return message.type === 'heartbeat' ? message : [];
    });
  }
}

describe('the heartbeat of TableConnection', () => {
  let connection: TableConnection;

  beforeEach(() => {
    vi.useFakeTimers();
    connection = new TableConnection({
      url: 'ws://127.0.0.1:1/ws',
      token: 'token',
      tableId: 'tbl_1',
      WebSocket: FakeSocket as unknown as typeof WebSocket,
    });
    connection.connect();
    FakeSocket.last.dispatchEvent(new Event('open'));
    FakeSocket.last.receive({
      type: 'snapshot',
      user: { id: 'usr_me' },
      presence: { online: ['usr_me'], away: [] },
      feed: { entries: [] },
    });
  });

  afterEach(() => {
    connection.close();
    vi.useRealTimers();
  });

  /** The server says who is away. */
  const away = (...people: AwayPerson[]) =>
    FakeSocket.last.receive({ type: 'presence', presence: { online: ['usr_me'], away: people } });
  const person = (user_id: string, stepped_away: boolean): AwayPerson => ({
    user_id,
    since: '2026-01-01T00:00:00Z',
    stepped_away,
  });

  const drop = () => FakeSocket.last.dispatchEvent(new CloseEvent('close', { code: 1006 }));

  /** The connection drops, and the page connects again to a server that says who is away. */
  const reconnect = (...people: AwayPerson[]) => {
    const old = FakeSocket.last;
    drop();
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.last).not.toBe(old);
    FakeSocket.last.dispatchEvent(new Event('open'));
    FakeSocket.last.receive({
      type: 'snapshot',
      user: { id: 'usr_me' },
      presence: { online: ['usr_me'], away: people },
      feed: { entries: [] },
    });
  };

  it('says at once that the person did something, and the rest with the next heartbeat, once anyone notes their input', () => {
    vi.advanceTimersByTime(20_000);
    connection.noteInput();
    vi.advanceTimersByTime(5000);
    connection.noteInput();
    vi.advanceTimersByTime(15_000);
    FakeSocket.last.receive({ type: 'heartbeat', server_time: 'now' });
    vi.advanceTimersByTime(20_000);
    connection.noteInput();
    expect(FakeSocket.last.heartbeats).toEqual([
      { type: 'heartbeat' },
      { type: 'heartbeat', idle_ms: 0 },
      { type: 'heartbeat', idle_ms: 15_000 },
      // Nothing since the last one.
      { type: 'heartbeat', idle_ms: null },
      { type: 'heartbeat', idle_ms: 0 },
    ]);
  });

  it('answers at once when the server asks whether the person did something', () => {
    const ask = (id: string) => FakeSocket.last.receive({ type: 'idle_check', id });
    connection.noteInput();
    vi.advanceTimersByTime(3000);
    connection.noteInput();
    vi.advanceTimersByTime(4000);
    ask('chk_1');
    ask('chk_2');
    connection.noteInput();
    expect(FakeSocket.last.heartbeats).toEqual([
      { type: 'heartbeat', idle_ms: 0 },
      { type: 'heartbeat', idle_ms: 4000, check: 'chk_1' },
      { type: 'heartbeat', idle_ms: null, check: 'chk_2' },
      { type: 'heartbeat', idle_ms: 0 },
    ]);
  });

  it('names the absence of an idle person at once with their first input after the page heard of it', () => {
    connection.noteInput();
    away({ ...person('usr_other', false), absence: 'abs_other' });
    connection.noteInput();
    // Neither an absence that they chose nor one of a browser that was gone ends with an input.
    away(person('usr_me', true));
    connection.noteInput();
    away(person('usr_me', false));
    connection.noteInput();
    expect(FakeSocket.last.heartbeats).toEqual([{ type: 'heartbeat', idle_ms: 0 }]);

    away({ ...person('usr_me', false), absence: 'abs_1' });
    connection.report();
    connection.noteInput();
    connection.noteInput();
    expect(FakeSocket.last.heartbeats.slice(1)).toEqual([
      { type: 'heartbeat', idle_ms: 0 },
      { type: 'heartbeat', idle_ms: 0, ends_absence: 'abs_1' },
    ]);
    // The next absence needs an input of its own.
    away({ ...person('usr_me', false), absence: 'abs_2' });
    connection.report();
    expect(FakeSocket.last.heartbeats.at(-1)).toEqual({ type: 'heartbeat', idle_ms: 0 });
  });

  it('names the absence again after a reconnect while the server still lists it', () => {
    const idle = { ...person('usr_me', false), absence: 'abs_1' };
    away(idle);
    reconnect(idle);
    connection.noteInput();
    reconnect(idle);
    expect(FakeSocket.last.reports).toMatchObject([{ ends_absence: 'abs_1' }]);
    away();
    connection.report();
    expect(FakeSocket.last.heartbeats.at(-1)).not.toHaveProperty('ends_absence');
  });

  it('says in its opening request what the person last did on the page, or on the one before a reload', () => {
    const page = expect.stringMatching(/^[0-9a-f]{32}$/) as string;
    connection.trackInput();
    reconnect();
    expect(FakeSocket.last.reports).toEqual([{ page, idle_ms: null }]);
    connection.trackInput({ id: 'key-1', at: Date.now() - 7000 });
    reconnect();
    expect(FakeSocket.last.reports).toEqual([{ page, idle_ms: 8000, input: 'key-1' }]);
  });

  it('repeats the page, the last input, and the answer to the last question on the next connection', () => {
    connection.noteInput();
    FakeSocket.last.receive({ type: 'idle_check', id: 'chk_1' });
    const [told] = FakeSocket.last.reports;
    expect(told?.input).toMatch(/^[0-9a-f]{32}$/);
    // This one waits for the next connection.
    drop();
    vi.advanceTimersByTime(1000);
    const later = newInput();
    connection.noteInput(later);
    vi.advanceTimersByTime(500);
    FakeSocket.last.dispatchEvent(new Event('open'));
    expect(later.id).not.toBe(told?.input);
    expect(FakeSocket.last.reports).toEqual([
      { page: told?.page, idle_ms: 500, input: later.id, check: 'chk_1' },
    ]);
  });

  it('tells the server at once of an input between the opening request and the snapshot', () => {
    connection.trackInput();
    drop();
    vi.advanceTimersByTime(1000);
    connection.noteInput();
    expect(FakeSocket.last.sent).toEqual([]);
    FakeSocket.last.dispatchEvent(new Event('open'));
    connection.noteInput();
    expect(FakeSocket.last.sent.map(({ type }) => type)).toEqual(['auth', 'heartbeat']);
    expect(FakeSocket.last.heartbeats).toEqual([{ type: 'heartbeat', idle_ms: 0 }]);
  });

  it('forgets an input that a correction of the clock puts in the future', () => {
    connection.noteInput();
    connection.noteInput();
    vi.setSystemTime(Date.now() - 3_600_000);
    connection.report();
    // The clock passes the time of the input again.
    vi.setSystemTime(Date.now() + 3_600_000);
    connection.report();
    connection.noteInput();
    connection.report();
    expect(FakeSocket.last.heartbeats).toMatchObject([
      { idle_ms: 0 },
      { idle_ms: null },
      { idle_ms: null },
      { idle_ms: 0 },
      { idle_ms: null },
    ]);
  });

  it('keeps the connection of a background tab, whose timers run once a minute, while the server answers', () => {
    vi.advanceTimersByTime(20_000);
    for (let minute = 0; minute < 3; minute += 1) {
      FakeSocket.last.receive({ type: 'heartbeat', server_time: 'now' });
      // The browser holds the timer back, and then runs it once.
      vi.setSystemTime(Date.now() + 40_000);
      vi.advanceTimersByTime(20_000);
    }
    expect(FakeSocket.last.closed).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.last.closed).toBe(true);
  });
});
