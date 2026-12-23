/**
 * One live connection per open table: a {@link TableConnection} that feeds a table store, catches the feed up
 * after a reconnect, expires pings, and turns notices into toasts.
 *
 * Components don't call this module. `TablePage` opens the session with `useTableSession`, and features read the
 * store through the hooks in `app/table/hooks.ts`.
 */
import { TableConnection } from '@bxvtt/shared/client';
import { useEffect, useSyncExternalStore } from 'react';
import { toast } from '@/ui';
import { useActionLine } from '../actionLine';
import { getApi } from '../api';
import { createTableStore, type TableStore } from './store';

/** How long a ping stays on the map, in milliseconds. */
export const PING_LIFETIME_MS = 4000;

/**
 * The shortest time between two resync requests, in milliseconds. The server answers a fourth resync within
 * 10 seconds with a `rate_limited` error, so the client asks at most once every 5 seconds.
 */
export const RESYNC_INTERVAL_MS = 5000;

/** A table's store and its connection. */
export interface TableSession {
  tableId: string;
  store: TableStore;
  connection: TableConnection;
}

interface Entry {
  session: TableSession;
  refs: number;
  closeTimer: ReturnType<typeof setTimeout> | null;
  dispose: () => void;
}

const sessions = new Map<string, Entry>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribeSessions(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** What a game with no referee says of an act that came too late. */
export const GAME_CHANGED = 'The game changed before you acted.';

const NOTICE_TEXT: Record<string, { title: string; description: string; tone: 'info' | 'success' }> = {
  table_changed: {
    title: 'The table changed',
    description: 'Someone acted just before you. Check the updated table and try again.',
    tone: 'info',
  },
  game_restored: {
    title: 'Saved game restored',
    description: 'The referee restored a saved game.',
    tone: 'info',
  },
  game_started: {
    title: 'Game started',
    description: 'The referee started the game.',
    tone: 'success',
  },
  game_ended: {
    title: 'Returned to lobby',
    description: 'The referee ended the game. All saves are still available.',
    tone: 'info',
  },
};

/** The title of each notice that a game with no referee shows. The server's sentence is under it. */
const GAME_NOTICE_TITLE: Record<string, string> = { game_restored: 'Save restored' };

/** How long the sentence that names a friend holds off the one that names nobody. */
const NAMED_MS = 2000;
let namedAt = -Infinity;
/**
 * How long the server's notice that names nobody waits. The refusal of the same act arrives beside it and can name the
 * friend, so only one of the two is ever shown and read aloud. A tab that sent nothing has the notice alone.
 */
const HOLD_MS = 1500;
let held: ReturnType<typeof setTimeout> | undefined;

/**
 * Shows a notice. `table_changed` reuses one toast so a burst of conflicts shows one notice, and in a game with no referee
 * it goes in the line beside the actions while that line is on screen.
 *
 * @param code - The notice's code.
 * @param options - Whether the game has no referee, and the server's sentence, which such a game shows. `actedFirst` is the
 *   sentence that names the friend whose act came first, such as "Cy moved the party first." `hold` waits for that sentence
 *   before it shows the one that names nobody.
 */
export function announceNotice(
  code: string,
  options: { noReferee?: boolean; detail?: string; actedFirst?: string | null; hold?: boolean } = {},
): void {
  const id = `notice-${code}`;
  if (options.noReferee === true) {
    if (code === 'table_changed') {
      const named = options.actedFirst ?? null;
      clearTimeout(held);
      if (options.hold === true) {
        held = setTimeout(() => announceNotice(code, { noReferee: true }), HOLD_MS);
        return;
      }
      if (named !== null) namedAt = Date.now();
      else if (Date.now() - namedAt < NAMED_MS) return;
      const line = useActionLine.getState();
      if (line.onScreen) line.setNotice(named ?? GAME_CHANGED);
      else toast.info(named ?? GAME_CHANGED, { id });
      return;
    }
    const title = GAME_NOTICE_TITLE[code];
    if (title !== undefined) toast.info(title, { description: options.detail, id });
    return;
  }
  const text = NOTICE_TEXT[code];
  if (text === undefined) return;
  const show = text.tone === 'success' ? toast.success : toast.info;
  show(text.title, { description: text.description, id });
}

/** The events that show that a person is using the page. */
const INPUT_EVENTS = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

function openSession(tableId: string, token: string): Entry {
  const connection = new TableConnection({ token, tableId, client: getApi() });
  let lastResync = 0;
  const store = createTableStore(tableId, {
    transport: {
      sendPing: (ping) => connection.sendPing(ping),
      sendActivity: (activity) => connection.sendActivity(activity),
      stopWalk: (userId) => connection.stopWalk(userId),
      resync: () => {
        const now = Date.now();
        if (now - lastResync < RESYNC_INTERVAL_MS) return;
        lastResync = now;
        connection.resync();
      },
      reconnect: () => connection.connect(),
    },
  });
  const pingTimers = new Set<ReturnType<typeof setTimeout>>();

  const offStatus = connection.onStatus((status, reason) => store.getState().setStatus(status, reason));
  const offAny = connection.onAny((message) => {
    const hadFeed = store.getState().feed.length > 0;
    store.getState().receive(message);
    if (message.type === 'snapshot' && hadFeed && message.feed.has_more) void catchUpFeed(store, tableId);
    if (message.type === 'ping') {
      const id = `${message.user_id}-${message.at}-${message.x}-${message.y}`;
      const timer = setTimeout(() => {
        pingTimers.delete(timer);
        store.getState().removePing(id);
      }, PING_LIFETIME_MS);
      pingTimers.add(timer);
    }
    if (message.type === 'error' && message.refused === 'stop_walk') {
      const seconds = message.retry_after ?? 1;
      useActionLine
        .getState()
        .setNotice(`You're acting too quickly. Wait ${seconds === 1 ? '1 second' : `${seconds} seconds`}.`);
    }
    if (message.type === 'notice') {
      const noReferee = store.getState().table?.kind === 'no_referee';
      announceNotice(message.code, { noReferee, detail: message.detail, hold: true });
    }
  });
  // A game with no referee tells who is away by how long ago each person did something.
  const noteInput = () => connection.noteInput();
  noteInput();
  for (const event of INPUT_EVENTS)
    window.addEventListener(event, noteInput, { passive: true, capture: true });
  connection.connect();

  const session: TableSession = { tableId, store, connection };
  return {
    session,
    refs: 0,
    closeTimer: null,
    dispose: () => {
      offStatus();
      offAny();
      for (const event of INPUT_EVENTS) window.removeEventListener(event, noteInput, { capture: true });
      for (const timer of pingTimers) clearTimeout(timer);
      connection.close();
    },
  };
}

/** Pages the feed forward after a reconnect snapshot that couldn't hold every missed entry. */
async function catchUpFeed(store: TableStore, tableId: string): Promise<void> {
  for (let page = 0; page < 20; page += 1) {
    const last = store.getState().feed.at(-1);
    if (last === undefined) return;
    try {
      const result = await getApi().getFeed(tableId, { after: last.seq, limit: 200 });
      store.getState().receiveFeedPage(result, 'newer');
      if (!result.has_more) return;
    } catch {
      return;
    }
  }
}

/**
 * Opens a table's session, or reuses the open one. Call {@link releaseTableSession} when done.
 *
 * @param tableId - The table ID.
 * @param token - The user token.
 */
export function acquireTableSession(tableId: string, token: string): TableSession {
  let entry = sessions.get(tableId);
  if (entry === undefined) {
    entry = openSession(tableId, token);
    sessions.set(tableId, entry);
    notify();
  }
  if (entry.closeTimer !== null) {
    clearTimeout(entry.closeTimer);
    entry.closeTimer = null;
  }
  entry.refs += 1;
  return entry.session;
}

/**
 * Releases a session. The last release closes the connection after a short delay, so a component that
 * remounts at once (React's development double render) keeps the same socket.
 *
 * @param session - The session from {@link acquireTableSession}.
 */
export function releaseTableSession(session: TableSession): void {
  const entry = sessions.get(session.tableId);
  if (entry === undefined || entry.session !== session) return;
  entry.refs -= 1;
  if (entry.refs > 0) return;
  entry.closeTimer = setTimeout(() => {
    entry.dispose();
    sessions.delete(session.tableId);
    notify();
  }, 250);
}

/**
 * Opens the session of a table for as long as the calling component is mounted.
 *
 * @param tableId - The table ID.
 * @param token - The user token, or `null` while the user has none.
 * @returns The table's store, or `null` without a token.
 */
export function useTableSession(tableId: string, token: string | null): TableStore | null {
  useEffect(() => {
    if (token === null) return;
    const opened = acquireTableSession(tableId, token);
    return () => releaseTableSession(opened);
  }, [tableId, token]);
  const session = useSyncExternalStore(
    subscribeSessions,
    () => sessions.get(tableId)?.session ?? null,
    () => null,
  );
  return token === null || session === null ? null : session.store;
}
