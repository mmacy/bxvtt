/**
 * One live connection per open table: a {@link TableConnection} that feeds a table store, catches the feed up
 * after a reconnect, expires pings, and turns notices into toasts.
 *
 * Components don't call this module. `TablePage` opens the session with `useTableSession`, and features read the
 * store through the hooks in `app/table/hooks.ts`.
 */
import { BxvttProblemError, newInput, newPageId, TableConnection } from '@bxvtt/shared/client';
import type { PageInput } from '@bxvtt/shared/client';
import { useEffect, useSyncExternalStore } from 'react';
import { isPageCovered, toast } from '@/ui';
import { useActionLine } from '../actionLine';
import { getApi, reportError } from '../api';
import { scopedStorage } from '../storage';
import { orderEndNotice } from '../orderEnd';
import { restoreEndNotice } from './restoring';
import { walkStoppedText } from '../walk';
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

/** The notices that a table with a referee shows. */
const NOTICE_TEXT: Record<string, string> = {
  table_changed: 'The table changed before you acted.',
  game_restored: 'The referee restored a save.',
  game_ended: 'The referee ended the game.',
};

/** How long the sentence that names a friend holds off the one that names nobody. */
const NAMED_MS = 2000;
let namedAt = -Infinity;
/**
 * How long the server's notice that names nobody waits. The refusal of the same act arrives beside it and can name the
 * friend, so only one of the two is ever shown and read aloud. A tab that sent nothing has the notice alone.
 */
const HOLD_MS = 1500;
let held: ReturnType<typeof setTimeout> | undefined;

/** Drops the notice that waits, for an act that goes through. */
export function dropHeldNotice(): void {
  clearTimeout(held);
}

/** Drops the server's notice, which can also arrive later, for a refusal that says itself what happened, as a walk's does. */
export function dropNoticeOfRefusal(): void {
  dropHeldNotice();
  namedAt = Date.now();
}

/**
 * Shows a notice. `table_changed` reuses one toast so a burst of conflicts shows one notice, and in a game with no referee
 * it goes in the line beside the actions while that line is on screen and no dialog or drawer is over it.
 *
 * @param code - The notice's code.
 * @param options - Whether the game has no referee, and the server's sentence, which friends see when one of them restores a save. `actedFirst` is the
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
      if (line.onScreen && !isPageCovered()) line.setNotice(named ?? GAME_CHANGED);
      else toast.info(named ?? GAME_CHANGED, { id });
      return;
    }
    // The server names who restored the save, except to someone who plays alone.
    if (code === 'game_restored') toast.info(options.detail ?? 'Save restored', { id });
    return;
  }
  const text = NOTICE_TEXT[code];
  if (text !== undefined) toast.info(text, { id });
}

/** The events that show that a person is using the page. A screen reader can send a click and nothing before it. */
const INPUT_EVENTS = ['pointermove', 'pointerdown', 'click', 'keydown', 'wheel', 'touchstart'] as const;

/** Where a page leaves its last input, and its ID, for the page that replaces it in the tab. */
const inputStore = scopedStorage('input', 'session');
const storedPage = inputStore.read('page');
/** This page's ID, which the page before it in the tab had too. */
const pageId = typeof storedPage === 'string' && /^[0-9a-f]{32}$/.test(storedPage) ? storedPage : newPageId();
// A copy of the tab copies the store, and it is another page.
inputStore.remove('page');
const storedAt = inputStore.read('at');
const storedInput = inputStore.read('input');
/** What the person last did in this tab, on any screen, or `null` when they haven't done anything. */
let lastInput: PageInput | null =
  typeof storedAt === 'number' && typeof storedInput === 'string' ? { id: storedInput, at: storedAt } : null;

/** `lastInput`, unless it is in the future because someone set the computer's clock back since. */
function knownInput(): PageInput | null {
  if (lastInput !== null && lastInput.at > Date.now()) lastInput = null;
  return lastInput;
}

// A game with no referee tells who is away by how long ago each person did something.
if (typeof window !== 'undefined') {
  const noteInput = () => {
    lastInput = newInput();
    for (const { session } of sessions.values()) session.connection.noteInput(lastInput);
  };
  for (const event of INPUT_EVENTS)
    window.addEventListener(event, noteInput, { passive: true, capture: true });
  // A hidden page may not run its timers, and a page that unloads has no next heartbeat.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return;
    for (const { session } of sessions.values()) session.connection.report();
  });
  window.addEventListener('pagehide', () => {
    const input = knownInput();
    inputStore.write('at', input?.at ?? null);
    inputStore.write('input', input?.id ?? null);
    inputStore.write('page', pageId);
  });
  // The browser shows a page again that it had kept, so no other page takes its place.
  window.addEventListener('pageshow', () => inputStore.remove('page'));
}

function openSession(tableId: string, token: string): Entry {
  const connection = new TableConnection({ token, tableId, client: getApi(), pageId });
  let lastResync = 0;
  const store = createTableStore(tableId, {
    transport: {
      sendPing: (ping) => connection.sendPing(ping),
      sendActivity: (activity, takeOverFrom) => connection.sendActivity(activity, takeOverFrom),
      stopWalk: (userId, walkId) => connection.stopWalk(userId, walkId),
      resync: () => {
        const now = Date.now();
        if (now - lastResync < RESYNC_INTERVAL_MS) return;
        lastResync = now;
        connection.resync();
      },
      reconnect: () => connection.connect(),
      walkOver: (walkId) => connection.endWalk(walkId),
    },
  });
  const pingTimers = new Set<ReturnType<typeof setTimeout>>();

  const offStatus = connection.onStatus((status, reason) => store.getState().setStatus(status, reason));
  const offAny = connection.onAny((message) => {
    const { feed: feedBefore, restoreQuestion, orderQuestions, walk } = store.getState();
    const hadFeed = feedBefore.length > 0;
    store.getState().receive(message);
    // A walk that ended here already shows nothing.
    if (message.type === 'walk_stopped' && walk?.id === message.walk_id)
      useActionLine.getState().setNotice(walkStoppedText(store.getState().table, message.user_id));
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
    // The server refused an order, because this page is from before an upgrade.
    if (message.type === 'error' && message.code === 'bad_request')
      reportError(
        new BxvttProblemError({ ...message, type: 'about:blank', title: 'Bad Request', status: 400 }),
      );
    if (message.type === 'notice') {
      const { table } = store.getState();
      const noReferee = table?.kind === 'no_referee';
      announceNotice(message.code, { noReferee, detail: message.detail, hold: true });
    }
    if (message.type === 'restore_question' && message.ended !== null) {
      const { table, user } = store.getState();
      const news =
        table === null ? null : restoreEndNotice(message.ended, restoreQuestion, table, user?.id ?? null);
      if (news !== null) {
        const show = news.detail === undefined ? toast.info : toast.error;
        show(news.title, { description: news.detail, id: 'restore-question' });
      }
    }
    if (message.type === 'order_questions' && message.ended !== null) {
      const { table, user, baseTextContext } = store.getState();
      const { ended } = message;
      const asked = orderQuestions.find((question) => question.id === ended.id);
      const memberId = asked?.payment === undefined ? (asked?.command.character_id ?? null) : null;
      const news =
        table === null ? null : orderEndNotice(ended, memberId, table, user?.id ?? null, baseTextContext);
      if (news !== null) {
        const line = useActionLine.getState();
        if (line.onScreen) line.setAnswer(news);
        else toast.info(news, { id: 'order-question' });
      }
    }
  });
  connection.trackInput(knownInput());
  connection.connect();

  const session: TableSession = { tableId, store, connection };
  return {
    session,
    refs: 0,
    closeTimer: null,
    dispose: () => {
      offStatus();
      offAny();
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
