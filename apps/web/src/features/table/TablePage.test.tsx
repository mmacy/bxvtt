import { act, render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import type * as App from '@/app';
import { useIdentity } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { useTownUi } from '@/features/town/townUi';
import { TablePage } from './TablePage';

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
