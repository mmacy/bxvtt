import { BxvttProblemError } from '@bxvtt/shared/client';
import type { TableDetail, User } from '@bxvtt/shared/protocol';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetTableDefaults, setApi, useIdentity } from '@/app';
import { createFakeApi, type FakeApi } from '@/app/testing/renderWithTable';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { settingsFileOf } from '@bxvtt/shared/protocol';
import { KitProvider } from '@/ui';
import { HomePage } from './HomePage';
import { JoinPage } from './JoinPage';

const sam: User = {
  id: 'usr_bbbbbbbbbbbbbbbbbbbbbb',
  name: 'Sam',
  color: '#3fa7d6',
  created_at: '2026-11-22T05:00:00Z',
};

function TableStub() {
  const { tableId } = useParams();
  return <p>At table {tableId}</p>;
}

function renderJoin(api: FakeApi, code = 'ABCDE-FGHIJ-KLMNO-PQRST') {
  setApi(api);
  return render(
    <KitProvider>
      <MemoryRouter initialEntries={[`/join/${code}`]}>
        <Routes>
          <Route path="/join/:code" element={<JoinPage />} />
          <Route path="/tables/:tableId" element={<TableStub />} />
        </Routes>
      </MemoryRouter>
    </KitProvider>,
  );
}

describe('JoinPage', () => {
  let api: FakeApi;
  beforeEach(() => {
    localStorage.clear();
    api = createFakeApi();
    api.lookupRejoin.mockResolvedValue({ table_name: table.name, members: [] });
    useIdentity.setState({ status: 'anonymous', user: null, token: null, notice: null, lastName: null });
  });

  it('asks a new visitor for a name, then joins and opens the table', async () => {
    const table: TableDetail = fixtureSnapshot('lobby', 'player').table;
    api.createUser.mockResolvedValue({ user: sam, token: 'bxt_sam' });
    api.joinTable.mockResolvedValue(table);
    renderJoin(api);
    const user = userEvent.setup();
    await user.type(await screen.findByRole('textbox', { name: 'Your name' }), 'Sam');
    await user.click(screen.getByRole('button', { name: 'Join table' }));
    expect(await screen.findByText(`At table ${table.id}`)).toBeInTheDocument();
    expect(api.createUser).toHaveBeenCalledWith('Sam');
    expect(api.joinTable).toHaveBeenCalledTimes(1);
    expect(api.joinTable).toHaveBeenCalledWith('ABCDE-FGHIJ-KLMNO-PQRST');
  });

  it('names a person who played alone without a name before they join, and makes no second profile', async () => {
    const table: TableDetail = fixtureSnapshot('lobby', 'player').table;
    useIdentity.setState({ status: 'ready', user: { ...sam, name: '' }, token: 'bxt_sam' });
    api.updateMe.mockResolvedValue(sam);
    api.joinTable.mockResolvedValue(table);
    renderJoin(api);
    const user = userEvent.setup();
    expect(api.joinTable).not.toHaveBeenCalled();
    await user.type(await screen.findByRole('textbox', { name: 'Your name' }), 'Sam');
    await user.click(screen.getByRole('button', { name: 'Join table' }));
    expect(await screen.findByText(`At table ${table.id}`)).toBeInTheDocument();
    expect(api.updateMe).toHaveBeenCalledWith({ name: 'Sam' });
    expect(api.createUser).not.toHaveBeenCalled();
  });

  it('stops a name with a text direction mark before it reaches the server', async () => {
    renderJoin(api);
    const user = userEvent.setup();
    await user.type(await screen.findByRole('textbox', { name: 'Your name' }), 'Sam‮');
    await user.click(screen.getByRole('button', { name: 'Join table' }));
    expect(await screen.findByText(/text direction marks/)).toBeInTheDocument();
    expect(api.createUser).not.toHaveBeenCalled();
  });

  it('explains an invite code that matches no table', async () => {
    useIdentity.setState({ status: 'ready', user: sam, token: 'bxt_sam' });
    api.joinTable.mockRejectedValue(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Not Found',
        status: 404,
        code: 'invite_invalid',
        detail: '',
      }),
    );
    renderJoin(api);
    expect(await screen.findByText("That invite link doesn't work")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Home' })).toBeInTheDocument();
  });
});

describe('HomePage', () => {
  beforeEach(() => {
    localStorage.clear();
    resetTableDefaults();
  });

  it('moves focus to the table name once the default is cleared', async () => {
    const api = createFakeApi();
    api.health.mockResolvedValue({
      status: 'ok',
      version: '0.17.0',
      uptime_seconds: 1,
      bxapi: { reachable: true, outdated: false, meta: null, error: null },
    });
    api.listTables.mockResolvedValue({ items: [] });
    api.listPlayableAdventures.mockResolvedValue({ items: [] });
    api.listCharacters.mockResolvedValue({ items: [] });
    api.getTableDefaults.mockResolvedValue({
      defaults: settingsFileOf(fixtureSnapshot('lobby', 'referee').table.settings),
    });
    api.clearTableDefaults.mockResolvedValue(undefined);
    setApi(api);
    useIdentity.setState({ status: 'ready', user: sam, token: 'bxt_sam' });
    render(
      <KitProvider>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </KitProvider>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Referee a table' }));
    await user.click(await screen.findByRole('button', { name: 'Clear default' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Clear your default settings?' });
    await user.click(within(confirm).getByRole('button', { name: 'Clear default' }));
    await waitFor(() =>
      expect(screen.queryByText(/The table starts with your default settings\./)).toBeNull(),
    );
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Table name' })).toHaveFocus());
  });

  it("names a failed clear as the user's default settings, with the server's reason, and keeps the note", async () => {
    const api = createFakeApi();
    api.health.mockResolvedValue({
      status: 'ok',
      version: '0.17.0',
      uptime_seconds: 1,
      bxapi: { reachable: true, outdated: false, meta: null, error: null },
    });
    api.listTables.mockResolvedValue({ items: [] });
    api.listPlayableAdventures.mockResolvedValue({ items: [] });
    api.listCharacters.mockResolvedValue({ items: [] });
    api.getTableDefaults.mockResolvedValue({
      defaults: settingsFileOf(fixtureSnapshot('lobby', 'referee').table.settings),
    });
    api.clearTableDefaults.mockRejectedValue(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Forbidden',
        status: 403,
        code: 'forbidden',
        detail: 'Your account is read-only.',
      }),
    );
    setApi(api);
    useIdentity.setState({ status: 'ready', user: sam, token: 'bxt_sam' });
    render(
      <KitProvider>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </KitProvider>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Referee a table' }));
    await user.click(await screen.findByRole('button', { name: 'Clear default' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Clear your default settings?' });
    await user.click(within(confirm).getByRole('button', { name: 'Clear default' }));
    expect((await screen.findAllByText("Couldn't clear your default settings")).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Your account is read-only\./).length).toBeGreaterThan(0);
    expect(screen.getByText(/The table starts with your default settings\./)).toBeInTheDocument();
  });
});
