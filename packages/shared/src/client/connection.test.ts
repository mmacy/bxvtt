import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AwayPerson, ClientMessage } from '../protocol';
import { TableConnection } from './connection';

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

  get heartbeats(): ClientMessage[] {
    return this.sent.filter((message) => message.type === 'heartbeat');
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

  it('says how long ago the person did something, once anyone notes their input', () => {
    vi.advanceTimersByTime(20_000);
    connection.noteInput();
    vi.advanceTimersByTime(20_000);
    expect(FakeSocket.last.heartbeats).toEqual([
      { type: 'heartbeat' },
      { type: 'heartbeat', idle_ms: 20_000, input: { page: expect.any(String), count: 1 } },
    ]);
  });

  it('goes at once on the first input of a person who is away, unless they stepped away', () => {
    connection.noteInput();
    away(person('usr_other', false));
    connection.noteInput();
    away(person('usr_me', true));
    connection.noteInput();
    expect(FakeSocket.last.heartbeats).toEqual([]);
    away(person('usr_me', false));
    connection.noteInput();
    connection.noteInput();
    expect(FakeSocket.last.heartbeats).toMatchObject([{ type: 'heartbeat', idle_ms: 0 }]);
  });

  it('says as soon as it opens that the page has had no input, and has one more for each input', () => {
    connection.close();
    connection = new TableConnection({
      url: 'ws://127.0.0.1:1/ws',
      token: 'token',
      tableId: 'tbl_1',
      WebSocket: FakeSocket as unknown as typeof WebSocket,
    });
    connection.trackInput();
    connection.connect();
    FakeSocket.last.dispatchEvent(new Event('open'));
    const snapshot = {
      type: 'snapshot',
      user: { id: 'usr_me' },
      presence: { online: ['usr_me'], away: [person('usr_me', false)] },
      feed: { entries: [] },
    };
    FakeSocket.last.receive(snapshot);
    // A second snapshot on the same connection says nothing new.
    FakeSocket.last.receive(snapshot);
    connection.noteInput();
    expect(FakeSocket.last.heartbeats).toMatchObject([{ input: { count: 0 } }, { input: { count: 1 } }]);
  });

  it('starts with the input that the page before a reload had', () => {
    connection.trackInput(Date.now() - 7000);
    connection.report();
    expect(FakeSocket.last.heartbeats).toMatchObject([{ idle_ms: 7000, input: { count: 1 } }]);
  });

  it('names the same input again after the page reconnects', () => {
    connection.noteInput();
    vi.advanceTimersByTime(20_000);
    const [before] = FakeSocket.last.heartbeats;
    const old = FakeSocket.last;
    old.dispatchEvent(new CloseEvent('close', { code: 1006 }));
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.last).not.toBe(old);
    FakeSocket.last.dispatchEvent(new Event('open'));
    FakeSocket.last.receive({
      type: 'snapshot',
      user: { id: 'usr_me' },
      presence: { online: ['usr_me'], away: [] },
      feed: { entries: [] },
    });
    const [after] = FakeSocket.last.heartbeats;
    expect(after).toEqual({ ...before, idle_ms: 21_000 });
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
