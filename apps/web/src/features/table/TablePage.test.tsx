import { act, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import type * as App from '@/app';
import { OPENS_GAME, useIdentity } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { useTownUi } from '@/features/town/townUi';
import { ConnectionBanner } from './ConnectionBanner';
import { TablePage, goneFromGame } from './TablePage';

// The session opens a WebSocket, and this test needs only the page around it.
vi.mock('@/app', async (load) => ({
  ...(await load<typeof App>()),
  useTableSession: () => null,
}));

it("drops what the viewer filled in while in town when they open another table, where an ID is someone else's", async () => {
  useIdentity.setState({
    status: 'ready',
    user: fixtureSnapshot('town', 'player').user,
    token: 'bxt_test',
    notice: null,
  });
  const router = createMemoryRouter([{ path: '/tables/:tableId', element: <TablePage /> }], {
    initialEntries: ['/tables/tbl_one'],
  });
  render(<RouterProvider router={router} />);
  act(() => {
    useTownUi.getState().setBonus('character-0005', true);
    useTownUi.setState({ carts: { 'character-0001': {} }, sessionId: 'ses_one' });
  });
  await act(() => router.navigate('/tables/tbl_two'));
  expect(useTownUi.getState()).toMatchObject({ settleDraft: [], carts: {}, sessionId: null });
});

it('opens a game with no referee in its own words, when the link says that it is one', () => {
  useIdentity.setState({
    status: 'ready',
    user: fixtureSnapshot('lobby', 'player').user,
    token: 'bxt_test',
    notice: null,
  });
  const router = createMemoryRouter([{ path: '/tables/:tableId', element: <TablePage /> }], {
    initialEntries: [{ pathname: '/tables/tbl_one', state: OPENS_GAME }],
  });
  render(<RouterProvider router={router} />);
  expect(screen.getByRole('status', { name: 'Opening the game' })).toBeInTheDocument();
});

it('names the person who removed someone from a game with no referee', () => {
  const [ana] = fixtureSnapshot('lobby', 'player').table.members;
  if (ana === undefined) throw new Error('The lobby fixture has nobody in it.');
  const table = { created_by: ana.user_id, members: [{ ...ana, name: 'Ana' }] };
  expect(goneFromGame('kicked', table)).toEqual({ title: 'Ana removed you from this game' });
  expect(goneFromGame('kicked', { ...table, members: [] })).toEqual({ title: "You aren't in this game" });
  expect(goneFromGame('left', table).title).toBe('You left this game');
});

it('names no table when the connection to a game with no referee drops', () => {
  const lobby = fixtureSnapshot('lobby', 'player');
  const snapshot = { ...lobby, table: { ...lobby.table, kind: 'no_referee' as const } };
  renderWithTable(<ConnectionBanner />, { snapshot, data: { status: 'reconnecting' } });
  expect(screen.getByText('Connection lost. Reconnecting.')).toBeInTheDocument();
});
