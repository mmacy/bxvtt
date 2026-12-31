/**
 * The state of one open table, fed by the table's WebSocket and by HTTP responses.
 *
 * Each server message replaces one part of the state wholesale, as the protocol intends: a `table` message
 * replaces the table, a `game` message replaces the game, and so on. Feed entries arrive one at a time and
 * merge by `seq`. {@link reduceServerMessage} is the pure reducer, and {@link createTableStore} wraps it in a
 * zustand store with the actions that HTTP responses use.
 */
import type { CloseReason, ConnectionStatus } from '@bxvtt/shared/client';
import type {
  AwayPerson,
  DeclarationsState,
  TacticalState,
  FeedEntry,
  FeedPage,
  GameState,
  LevelAnnotations,
  LevelRef,
  MapPing,
  Notes,
  OrderQuestion,
  OrderQuestionEnd,
  PersonActivity,
  Presence,
  Role,
  ServerMessage,
  RejoinRequestSummary,
  RestoreQuestion,
  ServerMessageOf,
  TableDetail,
  ReportedActivity,
  User,
} from '@bxvtt/shared/protocol';
import { contextFromPlayerView, emptyContext, type TextContext } from '@bxvtt/shared/text';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { ModeLeft } from '../fightMove';
import type { OwnWalk } from '../walk';

/** Why the server removed this user from the table. */
export type RemovedReason = ServerMessageOf<'removed'>['reason'];

/** A notice the user should hear about, such as a restored save. */
export interface TableNotice {
  id: number;
  code: ServerMessageOf<'notice'>['code'];
  detail: string;
  /** When the client received it, in milliseconds since the epoch. */
  receivedAt: number;
}

/** A map ping from a member, shown for a few seconds. */
export interface TablePing extends MapPing {
  id: string;
  user_id: string;
  at: string;
}

/** The connection's state, plus `idle` before it starts. */
export type TableConnectionStatus = ConnectionStatus;

/** What the store sends to the server outside HTTP. The session supplies it; a test supplies a fake. */
export interface TableTransport {
  sendPing: (ping: MapPing) => void;
  /** Tells the others which place in town the person has open, or that they have none. */
  sendActivity?: (activity: ReportedActivity | null, takeOverFrom?: string) => void;
  /** Stops the walk that a friend is taking the party on. */
  stopWalk?: (userId: string, walkId: string) => void;
  resync: () => void;
  /** Opens the connection again after it stopped because the game couldn't be loaded. */
  reconnect?: () => void;
  /** Tells the friends in the game that this person's walk is over. */
  walkOver?: (walkId: string) => void;
}

export interface TableData {
  tableId: string;
  status: TableConnectionStatus;
  /** Why the connection stopped for good, when it did. */
  closeReason: CloseReason | null;
  /** Set when the server removed this user from the table. */
  removed: RemovedReason | null;
  /** The name of the person who took their place back from this user, with `removed` set to `taken_back`. */
  removedBy: string | null;
  /**
   * Whether this client asked to leave or delete the table and is waiting for the answer. A `removed` message
   * that arrives meanwhile is the result of the user's own action, not news from someone else.
   */
  exitRequested: boolean;
  /** Whether the first snapshot has arrived. */
  ready: boolean;
  /** A fresh snapshot can replace questions while a command is in flight. */
  snapshotNumber: number;
  user: User | null;
  /** The user's role at the table, from the snapshot and then from each `table` message. */
  role: Role | null;
  table: TableDetail | null;
  /** The IDs of the connected users. */
  online: readonly string[];
  /** The people who are away. Only a game with no referee has any. */
  away: readonly AwayPerson[];
  /** The party members for whom the round has waited so long that anyone here may declare for them. */
  longWaits: readonly string[];
  /** What the other people in a game with no referee are in the middle of. Always empty at a table with a referee. */
  activities: readonly PersonActivity[];
  /** The open question about restoring a save, in a game with no referee, or `null`. */
  restoreQuestion: RestoreQuestion | null;
  /** The open questions about an order that this user asked a friend or has to answer, oldest first. */
  orderQuestions: readonly OrderQuestion[];
  /** A friend can answer before the request that opened the question returns. */
  paymentEnd: OrderQuestionEnd | null;
  /** The game for this user's role, or `null` in the lobby. */
  game: GameState | null;
  /**
   * The highest `game_number` that this client has heard of, from the table or a game, or `null` before it has heard one. In
   * the lobby it's the lobby's own.
   */
  gameNumber: number | null;
  declarations: DeclarationsState | null;
  /** The tactical battle's state, or `null` outside a tactical battle. */
  tactical: TacticalState | null;
  /** The feed entries this client has, oldest first. */
  feed: readonly FeedEntry[];
  /**
   * The `seq` of the newest feed entry this client had when the game's mode last changed, as this client saw it:
   * at the first snapshot, its newest entry, and at a game state with another mode, the newest entry then.
   * Entries after it are news to a panel of that mode, such as the encounter panel, even when the panel mounts
   * later than the snapshot because its code is still loading.
   */
  modeStartSeq: number;
  /**
   * The game as this client had it before its mode last changed, or `null` when it didn't see the change, as after a
   * reload or a restored save.
   */
  modeLeft: ModeLeft | null;
  /** Whether older feed entries exist on the server than the first one here. */
  feedHasOlder: boolean;
  /** Annotations by level key (`dungeon_id:level_number`). */
  annotations: Readonly<Record<string, LevelAnnotations>>;
  notes: { party: Notes | null; referee: Notes | null };
  pings: readonly TablePing[];
  notices: readonly TableNotice[];
  /**
   * The text context built from every game state so far, carried forward so names survive a command that
   * removes them from the view. It holds player-visible names only. `useTextContext` adds referee data and
   * catalog names.
   */
  baseTextContext: TextContext;
  /** The `command_type` of the command this client is sending, or `null`. One command is in flight at a time. */
  pendingCommand: string | null;
  /** The `command_type` of each action waiting to send after the command in flight, oldest first. */
  queuedCommands: string[];
  /** The walk that this browser is taking the party on, or `null`. */
  walk: OwnWalk | null;
  /** The table's pending requests to rejoin as an existing member. Referees only; empty for a player. */
  rejoinRequests: RejoinRequestSummary[];
  /** Whether this client is saving or resolving a battle declaration. */
  pendingDeclaration: boolean;
  /** Server time minus local time, in milliseconds, from the last snapshot or heartbeat. */
  serverTimeOffsetMs: number;
  /**
   * The last `error` message from the server, such as `rate_limited` when this user has the table open in too
   * many tabs. The next snapshot clears it.
   */
  connectionError: { code: string; detail: string } | null;
}

export interface TableActions {
  /** Applies one WebSocket message. */
  receive: (message: ServerMessage) => void;
  /** Applies a game state from an HTTP response, unless the store already has a newer revision. */
  receiveGame: (game: GameState | null) => void;
  receiveTable: (table: TableDetail) => void;
  receiveDeclarations: (declarations: DeclarationsState | null) => void;
  receiveTactical: (tactical: TacticalState | null) => void;
  receiveNotes: (notes: Notes) => void;
  receiveAnnotations: (annotations: LevelAnnotations) => void;
  /** Merges a page of feed entries, from catching up or scrolling back. */
  receiveFeedPage: (page: FeedPage, direction: 'older' | 'newer') => void;
  setStatus: (status: TableConnectionStatus, reason?: CloseReason) => void;
  /** Records that this client is asking to leave or delete the table, or that the request failed. */
  setExitRequested: (requested: boolean) => void;
  dismissNotice: (id: number) => void;
  removePing: (id: string) => void;
  /** Sends a map ping. */
  sendPing: (ping: MapPing) => void;
  /**
   * Tells the people in a game with no referee which place in town the person has open, or `null` for none, or whose orders
   * they give. `takeOverFrom` is the person whom the orders come from.
   */
  sendActivity: (activity: ReportedActivity | null, takeOverFrom?: string) => void;
  /** Stops the walk that a friend is taking the party on, and no other walk of theirs. */
  stopWalk: (userId: string, walkId: string) => void;
  /** Asks the server for a new snapshot. */
  resync: () => void;
  /** Begins a walk. The steps come from the feature that has the map. */
  beginWalk: (walk: OwnWalk) => void;
  /** Ends this browser's walk, if there is one, where the party stands. A step that is on its way still arrives. */
  endWalk: () => void;
  /** Tries the connection once more after it stopped because the game couldn't be loaded. */
  reconnect: () => void;
}

export type TableState = TableData & TableActions;
export type TableStore = StoreApi<TableState>;

/** The key of a level in {@link TableData.annotations}. */
export function levelKey(level: LevelRef): string {
  return `${level.dungeon_id}:${level.level_number}`;
}

/** The state of a table before its first snapshot. */
export function initialTableData(tableId: string): TableData {
  return {
    tableId,
    status: 'idle',
    closeReason: null,
    removed: null,
    removedBy: null,
    exitRequested: false,
    ready: false,
    snapshotNumber: 0,
    user: null,
    role: null,
    table: null,
    online: [],
    away: [],
    longWaits: [],
    activities: [],
    restoreQuestion: null,
    orderQuestions: [],
    paymentEnd: null,
    game: null,
    gameNumber: null,
    declarations: null,
    tactical: null,
    feed: [],
    modeStartSeq: 0,
    modeLeft: null,
    feedHasOlder: false,
    annotations: {},
    notes: { party: null, referee: null },
    pings: [],
    notices: [],
    baseTextContext: emptyContext(),
    pendingCommand: null,
    queuedCommands: [],
    walk: null,
    rejoinRequests: [],
    pendingDeclaration: false,
    serverTimeOffsetMs: 0,
    connectionError: null,
  };
}

/**
 * Picks the game state to keep: the incoming one, unless it is an older revision of the same session, or a late answer
 * from a game that has ended or given way to another. A seat or caller change arrives at the same revision, so an equal
 * revision replaces the game.
 *
 * @param current - The game on the screen, or `null` in the lobby.
 * @param incoming - The game that arrived.
 * @param known - The highest number that this client has heard of, such as the lobby's.
 */
export function newerGame(
  current: GameState | null,
  incoming: GameState | null,
  known: number | null = null,
): GameState | null {
  if (incoming === null) return incoming;
  if (incoming.session_id !== current?.session_id)
    return (incoming.game_number ?? 0) < Math.max(current?.game_number ?? 0, known ?? 0) ? current : incoming;
  return incoming.revision >= current.revision ? incoming : current;
}

/**
 * Builds the player-visible text context for a game state, on top of the previous context: names from the player
 * view, which include the party, spells, dungeons, entered areas, and every item the view shows (`item_names` and
 * `item_names_plural`). Every name goes through the text layer's own functions, which keep its curated nouns.
 */
export function buildBaseTextContext(previous: TextContext, game: GameState | null): TextContext {
  if (game === null) return previous;
  return contextFromPlayerView(game.view, previous);
}

/**
 * The text context of a table: a game with no referee has its own words for the few sentences about what a referee does.
 *
 * @param previous - The context so far.
 * @param table - The table.
 */
function contextForTable(previous: TextContext, table: TableDetail): TextContext {
  return table.kind === 'no_referee' ? { ...previous, noReferee: true } : previous;
}

/** The highest of the numbers that the client knew and has just heard of. */
function highest(known: number | null, heard: number | undefined): number | null {
  return heard === undefined ? known : Math.max(known ?? heard, heard);
}

/**
 * The change that a new game state makes, or nothing when the client keeps the one it has. The orders of another session's
 * game go with that game.
 */
function withGame(state: TableData, incoming: GameState | null): Partial<TableData> {
  const game = newerGame(state.game, incoming, state.gameNumber);
  if (game === state.game) return {};
  return {
    game,
    gameNumber: highest(state.gameNumber, game?.game_number),
    modeStartSeq: modeStartSeq(state, game, state.feed),
    modeLeft: modeLeft(state, game),
    ...(state.game?.session_id === game?.session_id ? {} : { declarations: null, tactical: null }),
    baseTextContext: buildBaseTextContext(state.baseTextContext, game),
    annotations: pruneAnnotations(state.annotations, state.game, game),
  };
}

function exploredKeys(game: GameState | null): Set<string> {
  return new Set((game?.view.explored ?? []).map((level) => levelKey(level)));
}

/**
 * Drops the cached annotations of each level the party has just mapped. A player receives an empty list for a
 * level outside `view.explored`, so a level cached before the party reached it loads again.
 */
export function pruneAnnotations(
  annotations: Readonly<Record<string, LevelAnnotations>>,
  previous: GameState | null,
  next: GameState | null,
): Readonly<Record<string, LevelAnnotations>> {
  const before = exploredKeys(previous);
  const stale = [...exploredKeys(next)].filter((key) => !before.has(key) && key in annotations);
  if (stale.length === 0) return annotations;
  const copy = { ...annotations };
  for (const key of stale) delete copy[key];
  return copy;
}

/** Merges feed entries by `seq`, dropping repeats, oldest first. */
export function mergeFeed(current: readonly FeedEntry[], incoming: readonly FeedEntry[]): FeedEntry[] {
  if (incoming.length === 0) return current as FeedEntry[];
  const bySeq = new Map<number, FeedEntry>();
  for (const entry of current) bySeq.set(entry.seq, entry);
  for (const entry of incoming) bySeq.set(entry.seq, entry);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

function roleFromTable(table: TableDetail, userId: string | undefined, fallback: Role | null): Role | null {
  if (userId === undefined) return fallback;
  return table.members.find((member) => member.user_id === userId)?.role ?? fallback;
}

/** The user with the name and the color that the table now shows for them, because they can choose both while it's open. */
function userFromTable(table: TableDetail, user: User | null): User | null {
  const member = table.members.find((each) => each.user_id === user?.id);
  if (user === null || member === undefined) return user;
  return member.name === user.name && member.color === user.color
    ? user
    : { ...user, name: member.name, color: member.color };
}

function presenceOf(presence: Presence): Pick<TableData, 'online' | 'away' | 'longWaits'> {
  return { online: presence.online, away: presence.away ?? [], longWaits: presence.long_waits ?? [] };
}

let noticeCounter = 0;

/**
 * The `modeStartSeq` after a new game state: the newest entry of `feed` when the mode changed, when a restore put another
 * session on screen, or when this is the first snapshot's game, and the old value otherwise.
 */
function modeStartSeq(
  state: Pick<TableData, 'game' | 'modeStartSeq' | 'ready'>,
  game: GameState | null,
  feed: readonly FeedEntry[],
): number {
  const same = state.game?.mode === game?.mode && state.game?.session_id === game?.session_id;
  if (state.ready && same) return state.modeStartSeq;
  return feed.at(-1)?.seq ?? 0;
}

/** The `modeLeft` after a new game state. */
function modeLeft(state: Pick<TableData, 'game' | 'modeLeft'>, game: GameState | null): ModeLeft | null {
  const was = state.game;
  if (was === null || was.session_id !== game?.session_id) return null;
  if (was.mode === game.mode) return state.modeLeft;
  return { mode: was.mode, session_id: was.session_id, revision: was.revision };
}

/** Whether a tactical state is of another game than the one on screen, as a late answer from before a restore is. */
function isOtherGames(state: Pick<TableData, 'game'>, tactical: TacticalState | null): boolean {
  return tactical !== null && state.game !== null && tactical.session_id !== state.game.session_id;
}

/**
 * Computes the change one server message makes to the table state. It never mutates `state`.
 *
 * @param state - The current state.
 * @param message - A message from the table's WebSocket.
 * @param now - The local time in milliseconds, for notices and the server clock offset.
 * @returns The fields to replace.
 */
export function reduceServerMessage(
  state: TableData,
  message: ServerMessage,
  now: number = Date.now(),
): Partial<TableData> {
  switch (message.type) {
    case 'snapshot': {
      // A first snapshot holds the newest page, and `has_more` means older entries exist. A snapshot after a
      // reconnect holds the entries after the last one this client had, and the session pages the rest.
      const catchingUp = state.feed.length > 0;
      const game = message.game;
      const annotations: Record<string, LevelAnnotations> = {};
      if (message.annotations !== null) annotations[levelKey(message.annotations)] = message.annotations;
      const feed = catchingUp ? mergeFeed(state.feed, message.feed.entries) : [...message.feed.entries];
      return {
        ready: true,
        snapshotNumber: state.snapshotNumber + 1,
        user: message.user,
        role: message.role,
        rejoinRequests: message.rejoin_requests ?? [],
        table: message.table,
        ...presenceOf(message.presence),
        activities: message.activities ?? [],
        restoreQuestion: message.restore_question ?? null,
        orderQuestions: message.order_questions ?? [],
        game,
        gameNumber: message.table.game_number ?? game?.game_number ?? null,
        declarations: message.declarations,
        tactical: message.tactical ?? null,
        feed,
        modeStartSeq: modeStartSeq(state, game, feed),
        // The board that would play what this browser missed while it was away opens on the game as it is now.
        modeLeft: null,
        feedHasOlder: catchingUp ? state.feedHasOlder : message.feed.has_more,
        annotations,
        notes: { party: message.notes.party, referee: message.notes.referee },
        baseTextContext: buildBaseTextContext(contextForTable(state.baseTextContext, message.table), game),
        serverTimeOffsetMs: serverOffset(message.server_time, now),
        removed: null,
        removedBy: null,
        closeReason: null,
        connectionError: null,
      };
    }
    case 'presence':
      return presenceOf(message.presence);
    case 'table':
      return {
        table: message.table,
        gameNumber: highest(state.gameNumber, message.table.game_number),
        role: roleFromTable(message.table, state.user?.id, state.role),
        user: userFromTable(message.table, state.user),
      };
    case 'campaign':
      return state.table ? { table: { ...state.table, campaign: message.campaign } } : {};
    case 'game':
      return withGame(state, message.game);
    case 'feed': {
      const last = state.feed.at(-1);
      if (last !== undefined && message.entry.seq <= last.seq) {
        return { feed: mergeFeed(state.feed, [message.entry]) };
      }
      return { feed: [...state.feed, message.entry] };
    }
    case 'declarations':
      return { declarations: message.declarations };
    case 'tactical':
      return isOtherGames(state, message.tactical) ? {} : { tactical: message.tactical };
    case 'annotations':
      return {
        annotations: { ...state.annotations, [levelKey(message.annotations)]: message.annotations },
      };
    case 'ping': {
      const { type: _type, ...ping } = message;
      const id = `${ping.user_id}-${ping.at}-${ping.x}-${ping.y}`;
      if (state.pings.some((existing) => existing.id === id)) return {};
      return { pings: [...state.pings, { ...ping, id }] };
    }
    case 'notes':
      return { notes: { ...state.notes, [message.notes.kind]: message.notes } };
    case 'notice': {
      noticeCounter += 1;
      const notice: TableNotice = {
        id: noticeCounter,
        code: message.code,
        detail: message.detail,
        receivedAt: now,
      };
      return { notices: [...state.notices.slice(-19), notice] };
    }
    case 'heartbeat':
      return { serverTimeOffsetMs: serverOffset(message.server_time, now) };
    case 'idle_check':
      // The connection answers it.
      return {};
    case 'removed':
      return { removed: message.reason, removedBy: message.name ?? null };
    case 'error':
      // A refused **Stop** says nothing about the connection. The line beside the actions says it.
      if (message.refused === 'stop_walk') return {};
      return { connectionError: { code: message.code, detail: message.detail } };
    case 'rejoin_requests':
      return { rejoinRequests: message.requests };
    case 'activities':
      return { activities: message.activities };
    case 'walk_stopped':
      return state.walk?.id === message.walk_id ? { walk: null } : {};
    // The session says how a question ended.
    case 'restore_question':
      return { restoreQuestion: message.question };
    case 'order_questions':
      return {
        orderQuestions: message.questions,
        ...(state.pendingCommand !== null &&
        message.ended?.payment &&
        message.ended.user_id === state.user?.id
          ? { paymentEnd: message.ended }
          : {}),
      };
  }
}

function serverOffset(serverTime: string, now: number): number {
  const parsed = Date.parse(serverTime);
  return Number.isNaN(parsed) ? 0 : parsed - now;
}

/**
 * Creates the store for one table.
 *
 * @param tableId - The table ID.
 * @param options - `initial` overrides the starting data (tests pass a snapshot), and `transport` sends pings and
 *   resync requests.
 */
export function createTableStore(
  tableId: string,
  options: { initial?: Partial<TableData>; transport?: TableTransport } = {},
): TableStore {
  const transport: TableTransport = options.transport ?? { sendPing: () => {}, resync: () => {} };
  return createStore<TableState>()((set, get) => ({
    ...initialTableData(tableId),
    ...options.initial,

    receive: (message) => set(reduceServerMessage(get(), message)),

    receiveGame: (incoming) => set((state) => withGame(state, incoming)),

    receiveTable: (table) =>
      set((state) => ({
        table,
        gameNumber: highest(state.gameNumber, table.game_number),
        role: roleFromTable(table, state.user?.id, state.role),
        user: userFromTable(table, state.user),
      })),

    receiveDeclarations: (declarations) => set({ declarations }),

    receiveTactical: (tactical) => {
      if (!isOtherGames(get(), tactical)) set({ tactical });
    },

    receiveNotes: (notes) => set((state) => ({ notes: { ...state.notes, [notes.kind]: notes } })),

    receiveAnnotations: (annotations) =>
      set((state) => ({
        annotations: { ...state.annotations, [levelKey(annotations)]: annotations },
      })),

    receiveFeedPage: (page, direction) =>
      set((state) => ({
        feed: mergeFeed(state.feed, page.entries),
        ...(direction === 'older' ? { feedHasOlder: page.has_more } : {}),
      })),

    setStatus: (status, reason) =>
      set(status === 'closed' ? { status, closeReason: reason ?? null } : { status }),

    setExitRequested: (exitRequested) => set({ exitRequested }),

    dismissNotice: (id) => set((state) => ({ notices: state.notices.filter((n) => n.id !== id) })),

    removePing: (id) => set((state) => ({ pings: state.pings.filter((p) => p.id !== id) })),

    sendPing: (ping) => transport.sendPing(ping),

    sendActivity: (activity, takeOverFrom) => transport.sendActivity?.(activity, takeOverFrom),

    stopWalk: (userId, walkId) => transport.stopWalk?.(userId, walkId),

    resync: () => transport.resync(),

    beginWalk: (walk) => set({ walk }),

    endWalk: () => {
      const { walk } = get();
      if (walk === null) return;
      set({ walk: null });
      transport.walkOver?.(walk.id);
    },

    reconnect: () => transport.reconnect?.(),
  }));
}

/**
 * Builds the starting data of a store from a snapshot message, as the store would after receiving it.
 *
 * @param snapshot - A `snapshot` message, such as a test fixture.
 */
export function dataFromSnapshot(snapshot: ServerMessageOf<'snapshot'>): TableData {
  const base = initialTableData(snapshot.table.id);
  return { ...base, ...reduceServerMessage(base, snapshot), status: 'open' };
}
