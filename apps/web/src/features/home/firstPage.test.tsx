import { BxvttProblemError } from '@bxvtt/shared/client';
import type { Health, TableSummary, User } from '@bxvtt/shared/protocol';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetMyCharacters, setApi, useIdentity } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, type FakeApi } from '@/app/testing/renderWithTable';
import { readHostKey } from '@/features/adventures/hostKey';
import { gameSummary, person, refereedSummary } from '@/features/games/testing';
import { KitProvider } from '@/ui';
import { HomePage } from './HomePage';

const ana: User = {
  id: person('Ana').user_id,
  name: 'Ana',
  color: '#3fa7d6',
  created_at: '2026-11-22T05:00:00Z',
};

let api: FakeApi;
beforeEach(() => {
  localStorage.clear();
  resetMyCharacters();
  api = createFakeApi();
  setApi(api);
  api.health.mockResolvedValue({
    status: 'ok',
    version: '0.24.0',
    uptime_seconds: 1,
    bxapi: { reachable: true, outdated: false, meta: null, error: null },
  });
  api.listPlayableAdventures.mockResolvedValue({ items: [] });
  api.listCharacters.mockResolvedValue({ items: [] });
  api.getTableDefaults.mockResolvedValue({ defaults: null });
});

function renderFor(user: User | null, tables: TableSummary[] = []) {
  api.listTables.mockResolvedValue({ items: tables });
  useIdentity.setState({
    status: user === null ? 'anonymous' : 'ready',
    user,
    token: user === null ? null : 'bxt_ana',
    notice: null,
    lastName: null,
  });
  render(
    <KitProvider>
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>
    </KitProvider>,
  );
}

function refusal(status: number, code: string): BxvttProblemError {
  return new BxvttProblemError({ type: 'about:blank', title: '', status, code, detail: '' });
}

describe('the first page', () => {
  it('titles the page Adventures for a visitor, and makes no profile for reading', async () => {
    renderFor(null);
    expect(screen.getByRole('heading', { level: 1, name: 'Adventures' })).toBeInTheDocument();
    expect(await screen.findByText('No adventures')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Referee a table' })).toBeInTheDocument();
    expect(api.createUser).not.toHaveBeenCalled();
    expect(api.listTables).not.toHaveBeenCalled();
  });

  it('puts the games of a person who comes back first, with the last one played as the large card', async () => {
    renderFor(ana, [
      gameSummary({ id: 'tbl_1', name: 'The Old Game', played: '2026-12-01T10:00:00Z' }),
      gameSummary({
        id: 'tbl_2',
        name: 'The New Game',
        played: '2026-12-10T10:00:00Z',
        people: [person('Ana'), person('Ben')],
        party: [
          { name: 'Wren', class_id: 'fighter', class_name: 'Fighter', dead: false },
          { name: 'Garrick', class_id: 'thief', class_name: 'Thief', dead: true },
        ],
      }),
    ]);
    expect(await screen.findByRole('heading', { level: 1, name: 'Your games' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Adventures' })).toBeInTheDocument();
    const card = within(screen.getByRole('article', { name: 'The New Game' }));
    expect(card.getByText('The drowned chapel')).toBeInTheDocument();
    expect(card.getByText('With Ben')).toBeInTheDocument();
    expect(card.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Wren', 'Garrick, dead']);
    expect(screen.getByRole('link', { name: 'Continue The Old Game' })).toHaveAttribute(
      'href',
      '/tables/tbl_1',
    );
  });

  it('titles the page Adventures for a person whose games are finished or who only referees', async () => {
    renderFor(ana, [
      gameSummary({ id: 'tbl_1', phase: 'finished', result: 'lost' }),
      refereedSummary({ id: 'tbl_2', role: 'referee' }),
    ]);
    expect(await screen.findByRole('heading', { name: 'Finished games' })).toBeInTheDocument();
    expect(screen.getByText('Lost')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Adventures' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Tables you referee' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New table' })).toBeInTheDocument();
  });

  it('says that this browser was signed out from another one, once a request hears it', async () => {
    renderFor(ana);
    expect(await screen.findByRole('heading', { level: 1, name: 'Adventures' })).toBeInTheDocument();
    api.listTables.mockRejectedValue(refusal(401, 'signed_out_elsewhere'));
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(await screen.findByText(/^Another browser signed this one out\./)).toBeInTheDocument();
    expect(screen.getByText('This browser is signed out')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load your games")).toBeNull();
    expect(useIdentity.getState()).toMatchObject({ status: 'anonymous', token: null });
  });

  it('gives one short reason for each way that a sign-in ends without the person', async () => {
    renderFor(null);
    act(() => useIdentity.getState().forget('retired'));
    expect(await screen.findByText('This browser is signed out')).toBeInTheDocument();
    expect(
      screen.getByText('A referee let you rejoin from another browser. Keep playing there.'),
    ).toBeInTheDocument();
    act(() => useIdentity.getState().adopt('bxt_ana', ana));
    api.listTables.mockRejectedValue(refusal(401, 'unauthorized'));
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(await screen.findByText('Open your return link.')).toBeInTheDocument();
  });

  it('asks about a place that moved to another browser, and takes it back', async () => {
    api.takePlaceBack.mockResolvedValue(fixtureSnapshot('lobby', 'player').table);
    renderFor(ana);
    api.listTables.mockResolvedValue({
      items: [],
      moved: [{ table_id: 'tbl_1', name: 'The Mill on the Weir', moved_at: '2026-12-10T10:00:00Z' }],
    });
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(
      await screen.findByText('Someone in another browser has your place in The Mill on the Weir.'),
    ).toBeInTheDocument();
    api.listTables.mockResolvedValue({ items: [gameSummary({ id: 'tbl_1', name: 'The Mill on the Weir' })] });
    await userEvent.click(screen.getByRole('button', { name: 'Take it back' }));
    expect(await screen.findByRole('article', { name: 'The Mill on the Weir' })).toBeInTheDocument();
    expect(api.takePlaceBack).toHaveBeenCalledWith('tbl_1');
  });

  it('reminds a person of the return link after their first game begins, until they close it', async () => {
    renderFor(ana, [gameSummary({ phase: 'lobby' })]);
    expect(await screen.findByRole('heading', { name: 'Your games' })).toBeInTheDocument();
    const hint = 'Return link';
    expect(screen.queryByText(hint)).toBeNull();
    api.listTables.mockResolvedValue({ items: [gameSummary()] });
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(await screen.findByText(hint)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText(hint)).toBeNull();
    expect(JSON.stringify(localStorage)).not.toContain('bxr_');
  });

  it('asks a visitor for a name with the first table, and makes the profile with it', async () => {
    renderFor(null);
    const { table } = fixtureSnapshot('lobby', 'referee');
    api.createUser.mockResolvedValue({ user: ana, token: 'bxt_ana' });
    api.createTable.mockResolvedValue({ ...table, invite_code: 'ABCDE-FGHJK-MNPQR-STVWX' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Referee a table' }));
    expect(screen.getByRole('textbox', { name: 'Your name' })).toHaveFocus();
    await user.type(screen.getByRole('textbox', { name: 'Table name' }), 'Thursday');
    await user.click(screen.getByRole('button', { name: 'Create table' }));
    expect(api.createUser).not.toHaveBeenCalled();
    await user.type(screen.getByRole('textbox', { name: 'Your name' }), 'Ana');
    await user.click(screen.getByRole('button', { name: 'Create table' }));
    await waitFor(() => expect(api.createTable).toHaveBeenCalledWith({ name: 'Thursday' }));
    expect(api.createUser).toHaveBeenCalledWith('Ana');
  });

  it('keeps the host key once the server creates a table with it, and not after a refusal', async () => {
    renderFor(ana);
    api.health.mockResolvedValue({ status: 'ok', host_key_required: true } as Health);
    api.createTable.mockRejectedValueOnce(refusal(403, 'host_key_required'));
    const { table } = fixtureSnapshot('lobby', 'referee');
    api.createTable.mockResolvedValue({ ...table, invite_code: 'ABCDE-FGHJK-MNPQR-STVWX' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Referee a table' }));
    await user.type(screen.getByRole('textbox', { name: 'Table name' }), 'Thursday');
    await user.type(await screen.findByLabelText('Host key'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Create table' }));
    expect(await screen.findByText(/^That host key isn't right/)).toBeInTheDocument();
    expect(readHostKey()).toBeNull();
    await user.clear(screen.getByLabelText('Host key'));
    await user.type(screen.getByLabelText('Host key'), 'right');
    await user.click(screen.getByRole('button', { name: 'Create table' }));
    await waitFor(() => expect(readHostKey()).toBe('right'));
    expect(api.createTable).toHaveBeenLastCalledWith({ name: 'Thursday', host_key: 'right' });
  });

  it('offers to leave a game that a friend started, and to delete one of your own', async () => {
    const people = [person('Ana'), person('Ben')];
    renderFor(ana, [gameSummary({ id: 'tbl_1', people })]);
    const { table } = fixtureSnapshot('lobby', 'player');
    api.getTable.mockResolvedValue({ ...table, created_by: person('Ben').user_id, roster: [] });
    api.leaveTable.mockResolvedValue(undefined);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /^More actions for/ }));
    expect(screen.queryByRole('menuitem', { name: 'Delete game' })).toBeNull();
    await user.click(await screen.findByRole('menuitem', { name: 'Leave game' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Leave this game?' });
    // Ana has no character in the party, so nothing of theirs stays.
    expect(dialog).not.toHaveTextContent('Your characters');
    await user.click(within(dialog).getByRole('button', { name: 'Leave game' }));
    await waitFor(() => expect(api.leaveTable).toHaveBeenCalledWith('tbl_1'));
    // The list loads again without the game.
    await waitFor(() => expect(api.listTables).toHaveBeenCalledTimes(2));
  });
});
