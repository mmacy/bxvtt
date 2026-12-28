import type { CampaignAdventure, SaveEntry, TableDetail } from '@bxvtt/shared/protocol';
import { BxvttProblemError } from '@bxvtt/shared/client';
import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useIdentity } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { GameMissing, MissingVisit } from './GameMissing';

/** A table as the server describes it once the game service has lost its game. */
function missing(table: TableDetail): TableDetail {
  if (table.game === null) throw new Error('The fixture has no game.');
  return { ...table, game_number: 1, game: { ...table.game, missing: true } };
}

/** Renders the screen for a member of a table whose game is missing, as the table page does. */
async function renderFor(role: 'referee' | 'player', change: (table: TableDetail) => TableDetail = (t) => t) {
  const snapshot = fixtureSnapshot('exploring', role);
  const table = change(missing(snapshot.table));
  useIdentity.setState({ status: 'ready', user: snapshot.user, token: 'bxt_test', notice: null });
  const api = createFakeApi();
  api.getTable.mockResolvedValue(table);
  const result = renderWithTable(<GameMissing tableId={table.id} />, {
    snapshot,
    api,
    data: { ready: false, status: 'closed', closeReason: 'game_missing' },
  });
  await screen.findByRole('heading', { level: 1, name: `The game at ${table.name} can't be loaded` });
  return { ...result, table };
}

describe('the screen for a game that cannot be loaded', () => {
  it('offers the referee only the current visit and a retry when the game is unreadable', async () => {
    const snapshot = fixtureSnapshot('exploring', 'referee');
    const table = missing(snapshot.table);
    if (!table.game) throw new Error('Missing fixture game');
    table.game = { ...table.game, unreadable: true, missing: false };
    table.campaign = {
      game_number: 1,
      lasting: true,
      going_on: null,
      may_ask: true,
      asker: null,
      act: null,
      carry_on: null,
      question: null,
      adventures: [],
      visit: {
        adventure: { listing: { name: 'The Bell' } } as CampaignAdventure,
        may_undo: true,
        stuck: false,
        version: 'current',
        losses: [],
        entry: { party: ['Pim'], clock_rounds: 0 },
      },
    };
    const api = createFakeApi();
    api.listSaves.mockResolvedValue({
      items: [{ current: true } as SaveEntry],
    });
    const { user } = renderWithTable(<MissingVisit table={table} />, {
      snapshot: { ...snapshot, table, game: null },
      api,
    });
    expect(await screen.findByRole('button', { name: 'Restore a save' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Return to lobby' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Undo visit' }));
    expect(screen.getByRole('dialog', { name: 'Undo this visit to The Bell?' })).toBeVisible();
  });

  it('offers a referee Return to lobby and Try again, and ends the game only after the referee confirms', async () => {
    const { api, user, store, table } = await renderFor('referee');
    expect(
      screen.getByText(
        'The game service no longer has this game. Ask the server host to check the game service.',
      ),
    ).toBeInTheDocument();
    const names = screen.getAllByRole('button').map((button) => button.textContent);
    expect(
      names.filter((name) =>
        ['Return to lobby', 'Try again', 'Leave table', 'Delete table'].includes(name ?? ''),
      ),
    ).toEqual(['Return to lobby', 'Try again']);
    const reconnect = vi.fn();
    store.setState({ reconnect });
    api.endGame.mockResolvedValue(undefined);
    await user.click(screen.getByRole('button', { name: 'Return to lobby' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Return to lobby?' });
    expect(dialog).toHaveTextContent('This ends the game for everyone.');
    await user.click(within(dialog).getByRole('button', { name: 'Return to lobby' }));
    expect(api.endGame).toHaveBeenCalledWith(table.id);
    // The lobby needs no game, so the connection opens again.
    expect(reconnect).toHaveBeenCalledTimes(1);
  });

  it('connects again, and offers no end, when someone restored a save before the table answered', async () => {
    const { table: detail, user } = fixtureSnapshot('exploring', 'referee');
    useIdentity.setState({ status: 'ready', user, token: 'bxt_test', notice: null });
    const api = createFakeApi();
    let answer = (_table: TableDetail): void => undefined;
    api.getTable.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const reconnect = vi.fn();
    renderWithTable(<GameMissing tableId={detail.id} />, {
      snapshot: fixtureSnapshot('exploring', 'referee'),
      api,
      data: { ready: false, status: 'closed', closeReason: 'game_missing' },
    }).store.setState({ reconnect });
    await act(async () => answer({ ...detail, game_number: 2 }));
    expect(reconnect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Return to lobby' })).toBeNull();
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
  });

  it.each(['referee', 'player'] as const)(
    'closes the question of a %s and connects again when someone restores a save while it shows',
    async (role) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const { api, user, store, table } = await renderFor(role);
        const reconnect = vi.fn();
        store.setState({ reconnect });
        const name = role === 'referee' ? 'Return to lobby' : 'Leave table';
        await user.click(screen.getByRole('button', { name }));
        // The game is still missing, so the question stays open.
        api.getTable.mockResolvedValue({ ...table });
        await act(() => vi.advanceTimersByTimeAsync(5000));
        expect(api.getTable.mock.calls.length).toBeGreaterThan(1);
        expect(screen.getByRole('alertdialog', { name: `${name}?` })).toBeInTheDocument();
        // One request that fails doesn't end the wait.
        api.getTable.mockRejectedValueOnce(new Error('No network'));
        await act(() => vi.advanceTimersByTimeAsync(5000));
        expect(reconnect).not.toHaveBeenCalled();
        api.getTable.mockResolvedValue({
          ...table,
          game_number: 2,
          game: fixtureSnapshot('exploring', role).table.game,
        });
        await act(() => vi.advanceTimersByTimeAsync(5000));
        expect(reconnect).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('ends only the game that was missing as the referee pressed Return to lobby', async () => {
    const { api, user, store, table } = await renderFor('referee');
    const reconnect = vi.fn();
    store.setState({ reconnect });
    const numbers: (number | undefined)[] = [];
    const orderIn = api.orderIn.getMockImplementation();
    api.orderIn.mockImplementation((number, send) => {
      numbers.push(number);
      return orderIn === undefined ? send() : orderIn(number, send);
    });
    api.endGame.mockRejectedValue(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'revision_conflict',
        detail: 'The table changed before you acted.',
      }),
    );
    const press = async () => {
      await user.click(screen.getByRole('button', { name: 'Return to lobby' }));
      return screen.getByRole('alertdialog', { name: 'Return to lobby?' });
    };
    await press();
    // Another game took its place and is missing too, so the question about the first one closes.
    api.getTable.mockResolvedValue({ ...table, game_number: 2 });
    act(() => store.getState().setStatus('connecting'));
    act(() => store.getState().setStatus('closed', 'game_missing'));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    const question = await press();
    await user.click(within(question).getByRole('button', { name: 'Return to lobby' }));
    expect(numbers.at(-1)).toBe(2);
    // Someone restored a save meanwhile, and the page goes to that game.
    expect(reconnect).toHaveBeenCalledTimes(1);
  });

  it('offers a player Try again and Leave table, and no Delete table', async () => {
    const { api, user, table } = await renderFor('player');
    expect(
      screen.getByText(
        'The game service no longer has this game. Ask the server host to check the game service.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete table' })).not.toBeInTheDocument();
    api.leaveTable.mockResolvedValue(undefined);
    await user.click(screen.getByRole('button', { name: 'Leave table' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Leave table?' });
    await user.click(within(dialog).getByRole('button', { name: 'Leave table' }));
    expect(api.leaveTable).toHaveBeenCalledWith(table.id);
  });

  it('tries once more, and says so when the game still is missing', async () => {
    const { store, user } = await renderFor('player');
    const reconnect = vi.fn();
    store.setState({ reconnect });
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reconnect).toHaveBeenCalledTimes(1);
    act(() => store.getState().setStatus('connecting'));
    act(() => store.getState().setStatus('closed', 'game_missing'));
    expect(await screen.findAllByText("The game still can't be loaded.")).not.toHaveLength(0);
  });
});
