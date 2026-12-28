/** The open table's connection, over a socket that the test plays the server on. */
import type { ServerMessage } from '@bxvtt/shared/protocol';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setApi } from '../api';
import { toast } from '@/ui';
import { useActionLine } from '../actionLine';
import { fixtureSnapshot } from '../testing/fixtures';
import { createFakeApi } from '../testing/renderWithTable';
import type { OwnWalk } from '../walk';
import { useTableSession } from './session';

const sockets: FakeSocket[] = [];

class FakeSocket extends EventTarget {
  readonly sent: unknown[] = [];
  constructor() {
    super();
    sockets.push(this);
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }
  close(): void {}
  /** Sends a message as the server does. */
  says(message: ServerMessage): void {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }));
  }
}

const walk: OwnWalk = {
  id: '6f0c6a0e-3a53-4f0e-9d3e-0f8a2c1b7d55',
  dungeon_id: 'pit',
  level_number: 1,
  to: { kind: 'way_out' },
  goals: [[0, 0]],
  line: 'Walking to the way back to town.',
};

/** Opens the table and takes the party on a walk. */
function open() {
  const snapshot = fixtureSnapshot('exploring', 'player');
  snapshot.table = { ...snapshot.table, kind: 'no_referee' };
  const { result } = renderHook(() => useTableSession(snapshot.table.id, 'test-token'));
  const socket = sockets.at(-1);
  const store = result.current;
  if (socket === undefined || store === null) throw new Error('No connection.');
  act(() => {
    socket.dispatchEvent(new Event('open'));
    socket.says(snapshot);
  });
  store.getState().beginWalk(walk);
  const friend = snapshot.table.members.find((member) => member.user_id !== snapshot.user.id);
  if (friend === undefined) throw new Error('The fixture has no friend.');
  return { socket, store, friend };
}

beforeEach(() => {
  vi.stubGlobal('WebSocket', FakeSocket);
  setApi(createFakeApi());
  useActionLine.setState({ notice: null, hint: null });
});
afterEach(() => vi.unstubAllGlobals());

it('ends the walk that a friend stopped, and names the friend', () => {
  const { socket, store: table, friend } = open();
  act(() => socket.says({ type: 'walk_stopped', walk_id: walk.id, user_id: friend.user_id }));
  expect(table.getState().walk).toBeNull();
  expect(useActionLine.getState().notice).toBe(`${friend.name} stopped the walk.`);
  // The server ended it, so the browser has nothing to tell.
  expect(socket.sent).not.toContainEqual(expect.objectContaining({ type: 'activity' }));
});

it('leaves the walk alone when the notice is about an earlier one, and tells the server when it ends here', () => {
  const { socket, store: table, friend } = open();
  act(() =>
    socket.says({
      type: 'walk_stopped',
      walk_id: '0b0f3c86-5d0f-4a53-8a4c-3f4f0a4f9d10',
      user_id: friend.user_id,
    }),
  );
  expect(table.getState().walk?.id).toBe(walk.id);
  expect(useActionLine.getState().notice).toBeNull();
  table.getState().endWalk();
  expect(socket.sent).toContainEqual({ type: 'activity', activity: null, walk_id: walk.id });
});

it('tells the person to reload the page when the server refuses an order from a page of another version', () => {
  const { socket } = open();
  const shown = vi.spyOn(toast, 'error');
  act(() =>
    socket.says({ type: 'error', code: 'bad_request', detail: 'This page is from another version.' }),
  );
  expect(shown).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ description: 'Reload the page.' }),
  );
});
