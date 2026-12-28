import type {
  ClientMessage,
  MapPing,
  PageReport,
  ReportedActivity,
  ServerMessage,
  ServerMessageOf,
} from '../protocol';
import { PROTOCOL_VERSION, WS_CLOSE_CODES, WS_PATH } from '../protocol';
import type { BxvttClient } from './http';
import { pageLocation } from './http';

/** The state of a {@link TableConnection}. */
export type ConnectionStatus = 'idle' | 'connecting' | 'authenticating' | 'open' | 'reconnecting' | 'closed';

/** Why a connection stopped for good. */
export type CloseReason = 'closed_by_client' | 'auth_failed' | 'removed' | 'game_missing';

/** The constructor of a WebSocket, so a caller can pass an implementation other than the global one. */
export type WebSocketConstructor = new (url: string) => WebSocket;

/** What a connection tells of the games that arrive on it. */
type NotedBy = Pick<BxvttClient, 'noteGame'> & Partial<Pick<BxvttClient, 'noteTable'>>;

/** Options for {@link TableConnection}. */
export interface TableConnectionOptions {
  /**
   * The WebSocket URL, such as `ws://127.0.0.1:8660/ws`. In a browser, omit it to use the page's origin with
   * `ws:` or `wss:`.
   */
  url?: string;
  /** The user token. The connection sends it in the first message, never in the URL. */
  token: string;
  /** The table to connect to. */
  tableId: string;
  /**
   * The client that sends the user's orders. The connection tells it which game each state is of, so an order made before
   * a restore of a save never runs in the restored game.
   */
  client?: NotedBy;
  /**
   * The ID that the open page made with {@link newPageId}, or the ID of the page that it replaces in a reload. The server
   * then knows that the page is back. Omit it to use a new one.
   */
  pageId?: string;
  /** A WebSocket implementation. Defaults to the global `WebSocket`. */
  WebSocket?: WebSocketConstructor;
  /** How often to send a heartbeat, in milliseconds. Default 20,000. */
  heartbeatMs?: number;
  /** How long the server may stay silent before the connection reconnects, in milliseconds. Default 45,000. */
  idleTimeoutMs?: number;
  /** The first reconnect delay, in milliseconds. Each failure doubles it. Default 500. */
  reconnectInitialMs?: number;
  /** The longest reconnect delay, in milliseconds. Default 10,000. */
  reconnectMaxMs?: number;
}

type Handler<T extends ServerMessage['type']> = (message: ServerMessageOf<T>) => void;
type AnyHandler = (message: ServerMessage) => void;
type StatusHandler = (status: ConnectionStatus, reason?: CloseReason) => void;

/** A new page's ID. A page that comes over plain HTTP has no `crypto.randomUUID`. */
export function newPageId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Something that a person did on a page, such as a key they pressed. */
export interface PageInput {
  /** An ID that no other input has. The server counts an input once, however often a page reports it. */
  id: string;
  /** When it happened, in milliseconds since 1970. */
  at: number;
}

/** An input that happens now. */
export const newInput = (): PageInput => ({ id: newPageId(), at: Date.now() });

/**
 * A live connection to one table over the bxvtt WebSocket. It authenticates with the first message, delivers
 * typed server messages to handlers, sends heartbeats, and reconnects with exponential backoff after a drop. On
 * reconnect it asks for a snapshot that catches the feed up from the last entry it saw, so a client that
 * replaces its state from each snapshot and each state message never falls behind.
 *
 * Feed entries arrive in `feed` messages and in each snapshot's `feed` page. The connection drops a `feed`
 * message whose entry it has already delivered.
 */
export class TableConnection {
  private readonly options: Required<Omit<TableConnectionOptions, 'url' | 'WebSocket' | 'client'>> & {
    url: string;
    client: NotedBy | null;
    WebSocket: WebSocketConstructor;
  };
  private socket: WebSocket | null = null;
  private status: ConnectionStatus = 'idle';
  private readonly handlers = new Map<string, Set<(message: ServerMessage) => void>>();
  private readonly anyHandlers = new Set<AnyHandler>();
  private readonly statusHandlers = new Set<StatusHandler>();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private lastMessageAt = 0;
  /** Whether the server hasn't sent anything since the last `auth` or heartbeat. */
  private awaitingAnswer = false;
  private attempt = 0;
  private stopped = false;
  private lastFeedSeqValue: number | null = null;
  private userId: string | null = null;
  /** Whether the heartbeats say how long ago the person did something. */
  private tracksInput = false;
  /** What the person last did in this tab, or `null` when they haven't done anything. */
  private lastInput: PageInput | null = null;
  /** Whether the page hasn't told the server of the last input on this connection. */
  private inputUnsent = false;
  /** The name of the absence that lasts until the person does something, or `null` while there is none. */
  private absence: string | null = null;
  /** Whether the person has done something since the page heard of `absence`. */
  private absenceEnded = false;
  /** Whether an input since the last heartbeat of the timer has sent a heartbeat of its own. */
  private inputSent = false;
  /** Whether the socket has sent its opening request, so the server reads what comes after it. */
  private isIntroduced = false;
  /** The last question of the server whether the person did something, or `null` before one. */
  private lastCheck: string | null = null;

  /**
   * @param options - The server URL, the token, the table, and timing options.
   */
  constructor(options: TableConnectionOptions) {
    const WebSocketImpl = options.WebSocket ?? (globalThis.WebSocket as WebSocketConstructor | undefined);
    if (WebSocketImpl === undefined) throw new Error('No WebSocket implementation is available.');
    this.options = {
      url: options.url ?? defaultUrl(),
      token: options.token,
      tableId: options.tableId,
      client: options.client ?? null,
      pageId: options.pageId ?? newPageId(),
      WebSocket: WebSocketImpl,
      heartbeatMs: options.heartbeatMs ?? 20_000,
      idleTimeoutMs: options.idleTimeoutMs ?? 45_000,
      reconnectInitialMs: options.reconnectInitialMs ?? 500,
      reconnectMaxMs: options.reconnectMaxMs ?? 10_000,
    };
  }

  /** The connection's state. */
  getStatus(): ConnectionStatus {
    return this.status;
  }

  /** The `seq` of the newest feed entry delivered, or `null` before the first snapshot. */
  get lastFeedSeq(): number | null {
    return this.lastFeedSeqValue;
  }

  /**
   * Calls a handler for every server message of one type.
   *
   * @param type - The message type, such as `game`.
   * @param handler - The function to call with each message.
   * @returns A function that removes the handler.
   */
  on<T extends ServerMessage['type']>(type: T, handler: Handler<T>): () => void {
    const set = this.handlers.get(type) ?? new Set();
    const wrapped = handler as (message: ServerMessage) => void;
    set.add(wrapped);
    this.handlers.set(type, set);
    return () => set.delete(wrapped);
  }

  /**
   * Calls a handler for every server message.
   *
   * @param handler - The function to call with each message.
   * @returns A function that removes the handler.
   */
  onAny(handler: AnyHandler): () => void {
    this.anyHandlers.add(handler);
    return () => this.anyHandlers.delete(handler);
  }

  /**
   * Calls a handler each time the connection's state changes.
   *
   * @param handler - The function to call with the new state, and the reason when the state is `closed`.
   * @returns A function that removes the handler.
   */
  onStatus(handler: StatusHandler): () => void {
    this.statusHandlers.add(handler);
    return () => this.statusHandlers.delete(handler);
  }

  /**
   * Waits for the next message of one type that matches a test.
   *
   * @param type - The message type.
   * @param predicate - A test the message must pass.
   * @param timeoutMs - How long to wait before rejecting. Default 10,000.
   */
  next<T extends ServerMessage['type']>(
    type: T,
    predicate: (message: ServerMessageOf<T>) => boolean = () => true,
    timeoutMs = 10_000,
  ): Promise<ServerMessageOf<T>> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`No ${type} message arrived within ${timeoutMs} ms.`));
      }, timeoutMs);
      const off = this.on(type, (message) => {
        if (!predicate(message)) return;
        clearTimeout(timer);
        off();
        resolve(message);
      });
    });
  }

  /**
   * Opens the connection. Call it once, and again only after the connection closed with `game_missing`, to try
   * once more.
   */
  connect(): void {
    if (this.socket !== null) return;
    this.attempt = 0;
    this.stopped = false;
    this.open();
  }

  /** Closes the connection for good. */
  close(): void {
    this.stopped = true;
    this.clearTimers();
    if (this.socket !== null) {
      this.socket.close(1000);
      this.socket = null;
    }
    this.setStatus('closed', 'closed_by_client');
  }

  /**
   * Sends a map ping to the table.
   *
   * @param ping - The level and the point.
   */
  sendPing(ping: MapPing): void {
    this.send({ type: 'ping', ...ping });
  }

  /**
   * Tells the people in a game with no referee which place in town the person has open, or whose orders they give in a
   * battle on a grid. Call it again every 5 seconds while that stays true, because the server drops a notice that nobody
   * renews.
   *
   * @param activity - The place or the orders, or `null` when the person closed the place.
   * @param takeOverFrom - The person whom the orders come from, when someone else has them.
   */
  sendActivity(activity: ReportedActivity | null, takeOverFrom?: string): void {
    this.send({
      type: 'activity',
      activity,
      ...(takeOverFrom === undefined ? {} : { take_over_from: takeOverFrom }),
      ...(activity?.kind === 'orders' ? { protocol: PROTOCOL_VERSION } : {}),
    });
  }

  /**
   * Says that the person's own walk is over before it arrived, so the others stop seeing it.
   *
   * @param walkId - The walk's ID, as its steps have it. A later walk goes on.
   */
  endWalk(walkId: string): void {
    this.send({ type: 'activity', activity: null, walk_id: walkId });
  }

  /**
   * Stops the walk that someone else is taking the party on.
   *
   * @param userId - The walker, from the list of activities.
   * @param walkId - The `walk_id` of their walk in that list. Nothing happens when that walk is over.
   */
  stopWalk(userId: string, walkId: string): void {
    this.send({ type: 'stop_walk', user_id: userId, walk_id: walkId, protocol: PROTOCOL_VERSION });
  }

  /**
   * Makes each heartbeat say how long ago the person last did something. Call it when the page opens, before
   * {@link connect}, and then {@link noteInput} for each input. To open, load, or focus a page isn't an input, because a
   * browser does each of them by itself too.
   *
   * @param lastInput - What the person last did in the tab before this page connected, such as on the page that this one
   *   replaced in a reload. The old page may not have told the server. If it has, the input's ID says so.
   */
  trackInput(lastInput: PageInput | null = null): void {
    this.tracksInput = true;
    this.lastInput = lastInput;
    this.inputUnsent = true;
  }

  /**
   * Notes that the person moved the pointer, pressed a key, or touched the page. The connection tells the server at once of
   * the first input after each heartbeat of its timer, answer to the server, or opening request, and of an input that ends an
   * absence. While the page has no connection, the next opening request tells the server.
   *
   * @param input - The input, when the page also keeps it for the page that replaces it in a reload.
   */
  noteInput(input: PageInput = newInput()): void {
    this.tracksInput = true;
    this.lastInput = input;
    this.inputUnsent = true;
    const endsAbsence = this.absence !== null && !this.absenceEnded;
    if (endsAbsence) this.absenceEnded = true;
    if (this.inputSent && !endsAbsence) return;
    this.sendHeartbeat();
    this.inputSent = true;
  }

  /** Tells the server now what the next heartbeat would, such as before the browser hides or unloads the page. */
  report(): void {
    if (this.tracksInput) this.sendHeartbeat();
  }

  /** Asks the server for a new snapshot. */
  resync(): void {
    this.send(
      this.lastFeedSeqValue === null
        ? { type: 'resync' }
        : { type: 'resync', feed_after: this.lastFeedSeqValue },
    );
  }

  /** Closes the socket so the connection reconnects at once. Tests use it to simulate a dropped network. */
  dropForTest(): void {
    this.socket?.close(4000);
  }

  private open(): void {
    this.setStatus(this.attempt === 0 ? 'connecting' : 'reconnecting');
    const socket = new this.options.WebSocket(this.options.url);
    this.socket = socket;
    this.isIntroduced = false;
    socket.addEventListener('open', () => {
      if (this.socket !== socket) return;
      this.setStatus('authenticating');
      this.lastMessageAt = Date.now();
      const auth: ClientMessage = {
        type: 'auth',
        token: this.options.token,
        table_id: this.options.tableId,
        ...(this.lastFeedSeqValue === null ? {} : { feed_after: this.lastFeedSeqValue }),
        ...(this.tracksInput ? { report: this.openingReport() } : {}),
      };
      socket.send(JSON.stringify(auth));
      this.isIntroduced = true;
      this.awaitingAnswer = true;
      this.startHeartbeat();
    });
    socket.addEventListener('message', (event: MessageEvent) => {
      if (this.socket !== socket) return;
      this.lastMessageAt = Date.now();
      this.awaitingAnswer = false;
      const data: unknown = event.data;
      if (typeof data !== 'string') return;
      let message: ServerMessage;
      try {
        message = JSON.parse(data) as ServerMessage;
      } catch {
        return;
      }
      this.handleMessage(message);
    });
    socket.addEventListener('close', (event: CloseEvent) => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.clearTimers();
      if (this.stopped) return;
      if (event.code === WS_CLOSE_CODES.auth_failed) {
        this.stopped = true;
        this.setStatus('closed', 'auth_failed');
        return;
      }
      if (event.code === WS_CLOSE_CODES.removed) {
        this.stopped = true;
        this.setStatus('closed', 'removed');
        return;
      }
      if (event.code === WS_CLOSE_CODES.game_missing) {
        this.stopped = true;
        this.setStatus('closed', 'game_missing');
        return;
      }
      if (event.code === WS_CLOSE_CODES.resync) this.attempt = 0;
      this.scheduleReconnect(event.code === WS_CLOSE_CODES.resync);
    });
  }

  private handleMessage(message: ServerMessage): void {
    if (message.type === 'snapshot' || message.type === 'table')
      this.options.client?.noteTable?.(message.table);
    if ((message.type === 'snapshot' || message.type === 'game') && message.game !== null)
      this.options.client?.noteGame(message.game);
    if (message.type === 'snapshot') this.userId = message.user.id;
    if (message.type === 'snapshot' || message.type === 'presence') {
      const me = (message.presence.away ?? []).find((person) => person.user_id === this.userId);
      const absence = me?.absence ?? null;
      // The input that ended an absence still counts after a reconnect, when the server may not have heard of it.
      if (absence !== this.absence) this.absenceEnded = false;
      this.absence = absence;
    }
    if (message.type === 'snapshot') {
      this.attempt = 0;
      this.setStatus('open');
      const last = message.feed.entries.at(-1);
      if (last !== undefined) this.lastFeedSeqValue = Math.max(this.lastFeedSeqValue ?? 0, last.seq);
      else if (this.lastFeedSeqValue === null) this.lastFeedSeqValue = 0;
    } else if (message.type === 'feed') {
      if (this.lastFeedSeqValue !== null && message.entry.seq <= this.lastFeedSeqValue) return;
      this.lastFeedSeqValue = message.entry.seq;
    }
    if (message.type === 'idle_check') {
      this.lastCheck = message.id;
      this.sendHeartbeat(message.id);
    }
    for (const handler of this.handlers.get(message.type) ?? []) handler(message);
    for (const handler of this.anyHandlers) handler(message);
  }

  private send(message: ClientMessage): void {
    if (this.socket !== null && this.status === 'open') this.socket.send(JSON.stringify(message));
  }

  /** Sends a heartbeat. An input can come before the snapshot, so it needs no open connection, only an opening request. */
  private sendHeartbeat(check?: string): void {
    if (this.socket === null || !this.isIntroduced) return;
    this.awaitingAnswer = true;
    this.inputSent = false;
    const heartbeat: ClientMessage = {
      type: 'heartbeat',
      page: this.options.pageId,
      ...(this.tracksInput ? this.unsentInput() : {}),
      ...this.endedAbsence(),
      ...(check === undefined ? {} : { check }),
    };
    this.socket.send(JSON.stringify(heartbeat));
  }

  /** What the opening request says: all that the page knows, because the last connection can have lost any of it. */
  private openingReport(): PageReport {
    this.inputUnsent = true;
    this.inputSent = false;
    return {
      page: this.options.pageId,
      ...this.unsentInput(),
      ...this.endedAbsence(),
      ...(this.lastCheck === null ? {} : { check: this.lastCheck }),
    };
  }

  private endedAbsence(): { ends_absence?: string } {
    return this.absence !== null && this.absenceEnded ? { ends_absence: this.absence } : {};
  }

  /** The last input and how long ago it was, or `null` when that is no news to the server or nobody can tell. */
  private unsentInput(): Pick<PageReport, 'idle_ms' | 'input'> {
    const input = this.inputUnsent ? this.lastInput : null;
    this.inputUnsent = false;
    if (input === null) return { idle_ms: null };
    const idle = Date.now() - input.at;
    if (idle >= 0) return { idle_ms: idle, input: input.id };
    // Someone set the computer's clock back since. The server keeps what it knew before.
    this.lastInput = null;
    return { idle_ms: null };
  }

  private startHeartbeat(): void {
    this.heartbeatTimer = setInterval(() => {
      if (this.socket === null) return;
      // A browser runs the timers of a background tab as seldom as once a minute. The time alone would then close a
      // connection whose last heartbeat the server answered, and the others would see the person as gone.
      if (this.awaitingAnswer && Date.now() - this.lastMessageAt > this.options.idleTimeoutMs) {
        this.socket.close(4000);
        return;
      }
      this.sendHeartbeat();
    }, this.options.heartbeatMs);
  }

  private scheduleReconnect(immediately = false): void {
    const base = Math.min(this.options.reconnectMaxMs, this.options.reconnectInitialMs * 2 ** this.attempt);
    const delay = immediately ? 0 : base / 2 + Math.random() * (base / 2);
    this.attempt += 1;
    this.setStatus('reconnecting');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.stopped) this.open();
    }, delay);
  }

  private clearTimers(): void {
    if (this.heartbeatTimer !== null) clearInterval(this.heartbeatTimer);
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.heartbeatTimer = null;
    this.reconnectTimer = null;
  }

  private setStatus(status: ConnectionStatus, reason?: CloseReason): void {
    if (this.status === status) return;
    this.status = status;
    for (const handler of this.statusHandlers) handler(status, reason);
  }
}

/** The WebSocket URL of the page's own origin. */
function defaultUrl(): string {
  const location = pageLocation();
  if (location === undefined) throw new Error('Pass url when there is no page location.');
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${location.host}${WS_PATH}`;
}
