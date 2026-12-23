import { BxvttProblemError } from '@bxvtt/shared/client';
import type { User } from '@bxvtt/shared/protocol';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { setApi, useIdentity } from '@/app';
import { createFakeApi, type FakeApi } from '@/app/testing/renderWithTable';
import { KitProvider } from '@/ui';
import { ReturnPage } from './ReturnPage';
import { heldReturnSecret, holdReturnSecret } from './returnSecret';

const SECRET = `bxr_${'r'.repeat(43)}`;
const OTHER = `bxr_${'q'.repeat(43)}`;
const ana: User = { id: 'usr_ana', name: 'Ana', color: '#3fa7d6', created_at: '2026-11-22T05:00:00Z' };
const jo: User = { ...ana, id: 'usr_jo', name: 'Jo' };

function refusal(status: number, code: string, extras: object = {}): BxvttProblemError {
  return new BxvttProblemError({ type: 'about:blank', title: '', status, code, detail: '', ...extras });
}

let api: FakeApi;
function open(path: string, user: User | null = null) {
  useIdentity.setState({
    status: user === null ? 'anonymous' : 'ready',
    user,
    token: user === null ? null : 'bxt_here',
    notice: null,
    ended: null,
  });
  const router = createMemoryRouter(
    [
      { path: '/return/*', element: <ReturnPage /> },
      { path: '/', element: <p>Home page</p> },
    ],
    { initialEntries: [path] },
  );
  render(
    <KitProvider>
      <RouterProvider router={router} />
    </KitProvider>,
  );
  return router;
}

describe('the page that a return link opens', () => {
  beforeEach(() => {
    localStorage.clear();
    holdReturnSecret(null);
    api = createFakeApi();
    setApi(api);
    api.lookupReturnLink.mockResolvedValue(ana);
    api.signInWithReturnLink.mockResolvedValue({ user: ana, token: 'bxt_ana' });
  });

  it('takes the secret out of the address, asks first, and signs the browser in', async () => {
    const router = open(`/return#${SECRET}`);
    expect(await screen.findByRole('heading', { name: 'Play as Ana in this browser?' })).toBeInTheDocument();
    expect(router.state.location.hash).toBe('');
    expect(api.lookupReturnLink).toHaveBeenCalledWith(SECRET);
    expect(api.signInWithReturnLink).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Play as Ana' }));
    expect(await screen.findByText('Home page')).toBeInTheDocument();
    expect(useIdentity.getState()).toMatchObject({ token: 'bxt_ana', user: ana });
    expect(heldReturnSecret()).toBeNull();
    expect(JSON.stringify(localStorage)).not.toContain(SECRET);
  });

  it.each(['#', '/', '?', '?link='])(
    'takes the secret out of an address that has it after %s',
    async (before) => {
      const router = open(`/return${before}${SECRET}`);
      expect(
        await screen.findByRole('heading', { name: 'Play as Ana in this browser?' }),
      ).toBeInTheDocument();
      expect(router.state.location).toMatchObject({ pathname: '/return', search: '', hash: '' });
      expect(api.lookupReturnLink).toHaveBeenCalledWith(SECRET);
    },
  );

  it('warns that someone else plays in this browser', async () => {
    open(`/return#${SECRET}`, jo);
    expect(
      await screen.findByText(
        'Jo plays in this browser now, and will need a return link to play here again.',
      ),
    ).toBeInTheDocument();
  });

  it('says nothing about a profile with no name that has nothing', async () => {
    api.listTables.mockResolvedValue({ items: [] });
    api.listPlayableAdventures.mockResolvedValue({ items: [] });
    open(`/return#${SECRET}`, { ...jo, name: '' });
    expect(await screen.findByRole('button', { name: 'Play as Ana' })).toBeInTheDocument();
    expect(screen.queryByText(/^Someone else's games/)).toBeNull();
  });

  it('uses up no sign-in for the person who already plays here', async () => {
    api.me.mockResolvedValue(ana);
    open(`/return#${SECRET}`, ana);
    expect(await screen.findByText('You already play as Ana in this browser.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Home' })).toBeInTheDocument();
    expect(api.signInWithReturnLink).not.toHaveBeenCalled();
  });

  it('asks for the link after a reload, and opens the one that is pasted after a dead one', async () => {
    open('/return');
    const field = await screen.findByRole('textbox', { name: 'Return link' });
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Paste your return link.');
    await userEvent.type(field, 'https://example.test/join/ABCDE{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent("That isn't a return link.");
    api.lookupReturnLink.mockRejectedValueOnce(refusal(404, 'return_link_invalid'));
    await userEvent.clear(field);
    await userEvent.type(field, `https://example.test/return#${OTHER}{Enter}`);
    expect(await screen.findByText("That return link doesn't work")).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: 'Return link' }), `${SECRET}{Enter}`);
    expect(await screen.findByRole('button', { name: 'Play as Ana' })).toBeInTheDocument();
  });

  it('says how long to wait after too many sign-ins', async () => {
    api.lookupReturnLink.mockRejectedValue(
      refusal(429, 'rate_limited', { reason: 'return_link_fast', retry_after: 170 }),
    );
    open(`/return#${SECRET}`);
    expect(await screen.findByText('Wait 3 minutes.')).toBeInTheDocument();
  });
});
