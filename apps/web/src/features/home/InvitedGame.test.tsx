import { BxvttProblemError } from '@bxvtt/shared/client';
import type { RejoinLookup, User } from '@bxvtt/shared/protocol';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setApi, useCameBack, useIdentity } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, type FakeApi } from '@/app/testing/renderWithTable';
import { KitProvider } from '@/ui';
import { JoinPage } from './JoinPage';
import { REJOIN_POLL_MS } from './Rejoin';

const ben: User = { id: 'usr_ben', name: 'Ben', color: '#3fa7d6', created_at: '2026-11-22T05:00:00Z' };
const nameless: User = { ...ben, id: 'usr_new', name: '' };
const lookup: RejoinLookup = {
  table_name: 'The Mill on the Weir',
  members: [{ user_id: 'usr_cy', name: 'Cy', color: '#e76742' }],
  game: {
    adventure: {
      name: 'The Mill on the Weir',
      description: 'The mill has stood silent since the spring.',
      hooks: [],
      party: null,
      size: 'small',
      author: '',
      based_on: '',
      license_notice: '',
      document_version: '',
      town: { name: 'Weirford', description: '' },
    },
    people: ['Ana', 'Cy', 'Dee', 'Eli'].map((name) => ({ name, color: '#e76742' as const })),
    party: [{ name: 'Wren', class_id: 'fighter', class_name: 'Fighter' }],
    phase: 'playing',
    mode: 'exploring',
  },
};
const table = { ...fixtureSnapshot('lobby', 'player').table, id: 'tbl_1' };

function TableStub() {
  return <p>At table {useParams().tableId}</p>;
}

let api: FakeApi;
function open(user: User | null) {
  useIdentity.setState({
    status: user === null ? 'anonymous' : 'ready',
    user,
    token: user === null ? null : 'bxt_ben',
    notice: null,
    ended: null,
  });
  render(
    <KitProvider>
      <MemoryRouter initialEntries={['/join/ABCDE-FGHIJ']}>
        <Routes>
          <Route path="/join/:code" element={<JoinPage />} />
          <Route path="/tables/:tableId" element={<TableStub />} />
        </Routes>
      </MemoryRouter>
    </KitProvider>,
  );
}

describe('the invite to a game with no referee', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api = createFakeApi();
    setApi(api);
    api.lookupRejoin.mockResolvedValue(lookup);
    api.joinTable.mockResolvedValue(table);
  });
  afterEach(() => {
    vi.useRealTimers();
    useIdentity.setState({ status: 'unknown', user: null, token: null, notice: null, ended: null });
  });

  it('offers another try, and never names a referee, when the server does not say what the link is for', async () => {
    api.lookupRejoin.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    open(ben);
    const again = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByText(/referee|table/i)).toBeNull();
    expect(api.joinTable).not.toHaveBeenCalled();
    await userEvent.click(again);
    expect(await screen.findByRole('heading', { level: 1, name: lookup.table_name })).toBeInTheDocument();
  });

  it('shows the game, and joins it under the name that a new friend enters', async () => {
    api.createUser.mockResolvedValue({ user: ben, token: 'bxt_ben' });
    open(null);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'The Mill on the Weir' }),
    ).toBeInTheDocument();
    expect(screen.getByText('With Ana, Cy, and 2 more')).toBeInTheDocument();
    expect(screen.getByText('Exploring')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Your name' })).toHaveFocus();
    expect(within(screen.getByRole('region', { name: 'Party' })).getByText('Fighter')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Join' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter your name.');
    expect(api.createUser).not.toHaveBeenCalled();
    await userEvent.type(screen.getByRole('textbox', { name: 'Your name' }), 'Ben{Enter}');
    expect(await screen.findByText('At table tbl_1')).toBeInTheDocument();
    expect(api.createUser).toHaveBeenCalledWith('Ben');
  });

  it('waits for a person who has a name to press the button', async () => {
    open(ben);
    const join = await screen.findByRole('button', { name: 'Join as Ben' });
    expect(api.joinTable).not.toHaveBeenCalled();
    await userEvent.click(join);
    expect(await screen.findByText('At table tbl_1')).toBeInTheDocument();
  });

  it('brings a person back once a friend lets them in, on the profile that the request made', async () => {
    const expires_at = new Date(Date.now() + 300_000).toISOString();
    api.requestRejoin.mockResolvedValue({
      request_id: 'rjq_1',
      secret: 's3cret',
      expires_at,
      approvers_online: 1,
      token: 'bxt_new',
      user: nameless,
    });
    api.rejoinStatus.mockResolvedValue({
      status: 'approved',
      expires_at,
      table_id: 'tbl_1',
      token: null,
      user: { ...nameless, name: 'Cy' },
    });
    open(null);
    await userEvent.click(await screen.findByRole('button', { name: "I'm already in" }));
    await userEvent.click(screen.getByRole('button', { name: 'Come back as Cy' }));
    expect(await screen.findByRole('heading', { name: 'Waiting to come back as Cy' })).toBeInTheDocument();
    expect(screen.getByText('A friend in the game has to let you in.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(REJOIN_POLL_MS));
    expect(await screen.findByText('At table tbl_1')).toBeInTheDocument();
    expect(useIdentity.getState()).toMatchObject({ token: 'bxt_new', user: { name: 'Cy' } });
    expect(useCameBack.getState().tableId).toBe('tbl_1');
  });

  it('says that the sign-in ended and offers the name form when joining hears it', async () => {
    api.joinTable.mockRejectedValue(
      new BxvttProblemError({
        type: 'about:blank',
        title: '',
        status: 401,
        code: 'unauthorized',
        detail: '',
      }),
    );
    open(ben);
    await userEvent.click(await screen.findByRole('button', { name: 'Join as Ben' }));
    expect(
      await screen.findByText('Open your return link. Entering a name here joins as someone new.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join' })).toBeInTheDocument();
  });
});
