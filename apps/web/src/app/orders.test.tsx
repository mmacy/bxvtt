import type { CommandResult, GameState } from '@bxvtt/shared/protocol';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { setApi } from './api';
import { COMMANDS_PER_SECOND, useSendCommand } from './commands';
import { OrderDropped, giveOrder, useUpdateTable } from './orders';
import { TableProvider } from './table/context';
import { createTableStore, dataFromSnapshot } from './table/store';
import { fixtureSnapshot, restored } from './testing/fixtures';
import { createFakeApi } from './testing/renderWithTable';

/** An open table, a game that it plays, and `restore`, which puts another one in that game's place. */
function table() {
  const snapshot = fixtureSnapshot('town', 'referee');
  const api = createFakeApi();
  setApi(api);
  const store = createTableStore(snapshot.table.id, { initial: dataFromSnapshot(snapshot) });
  const { game } = snapshot;
  if (game === null) throw new Error('The fixture has no game.');
  const restore = () => store.setState({ game: restored(game) });
  return { api, store, game, restore };
}

const accepted = (game: GameState): CommandResult => ({
  accepted: true,
  rejections: [],
  events: [],
  messages: [],
  mode: game.mode,
  ended: false,
  revision: game.revision + 1,
  game: { ...game, revision: game.revision + 1 },
});

describe('giveOrder', () => {
  it('gives an order for the game it was chosen in, and drops every later attempt once that game is gone', async () => {
    const { api, store, game, restore } = table();
    api.setSeat.mockResolvedValue({ items: [] } as never);
    const attempt = () => giveOrder(store, game, (orders) => orders.setSeat('tbl', 'character-0001', null));
    await attempt();
    await attempt();
    expect(api.setSeat).toHaveBeenCalledTimes(2);
    restore();
    await expect(attempt()).rejects.toBeInstanceOf(OrderDropped);
    await expect(attempt()).rejects.toMatchObject({ problem: { code: 'revision_conflict' } });
    expect(api.setSeat).toHaveBeenCalledTimes(2);
  });

  it('drops an order from before the table had a game, and from a game that ended', async () => {
    const { api, store, game } = table();
    const attempt = (chosenIn: GameState | null) =>
      giveOrder(store, chosenIn ?? { session_id: null, game_number: 0 }, (orders) => orders.endGame('tbl'));
    await expect(attempt(null)).rejects.toBeInstanceOf(OrderDropped);
    store.setState({ game: null });
    await expect(attempt(game)).rejects.toBeInstanceOf(OrderDropped);
    expect(api.endGame).not.toHaveBeenCalled();
  });
});

describe('an order in the lobby', () => {
  it('is for that stay in the lobby alone', async () => {
    const { api, store, game } = table();
    api.restoreSave.mockResolvedValue(game);
    store.setState({ game: null, gameNumber: 4 });
    const attempt = () =>
      giveOrder(store, { session_id: null, game_number: 4 }, (orders) => orders.restoreSave('tbl', 'sav'));
    await attempt();
    // Someone started a game and ended it, and the table is in its lobby again.
    store.setState({ gameNumber: 6 });
    await expect(attempt()).rejects.toBeInstanceOf(OrderDropped);
    expect(api.restoreSave).toHaveBeenCalledOnce();
  });
});

describe('the send function of a screen', () => {
  const rest = (days: number) => ({ command_type: 'rest', kind: 'day', days });

  function screen() {
    const open = table();
    open.api.sendCommand.mockImplementation(() => Promise.resolve(accepted(open.game)));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <TableProvider store={open.store}>{children}</TableProvider>
    );
    const { result } = renderHook(() => useSendCommand(), { wrapper });
    return { ...open, hook: result };
  }

  it('stays with the game it was made for, and the next one belongs to the restored game', async () => {
    const { api, game, restore, hook } = screen();
    const { send } = hook.current;
    act(restore);
    expect(await act(() => send(rest(1)))).toMatchObject({ status: 'skipped', reason: 'stale' });
    expect(api.sendCommand).not.toHaveBeenCalled();
    api.sendCommand.mockResolvedValue(accepted(restored(game)));
    expect(await act(() => hook.current.send(rest(1)))).toMatchObject({ status: 'accepted' });
  });

  it('drops a command that waits for its turn', async () => {
    const { api, restore, hook } = screen();
    const { send } = hook.current;
    for (let day = 1; day <= COMMANDS_PER_SECOND; day += 1) await act(() => send(rest(day)));
    const waiting = send(rest(9), { display: 'inline' });
    act(restore);
    expect(await act(() => waiting)).toMatchObject({ status: 'skipped', reason: 'stale' });
    expect(await act(() => send(rest(9), { display: 'inline' }))).toMatchObject({ reason: 'stale' });
    expect(api.sendCommand).toHaveBeenCalledTimes(COMMANDS_PER_SECOND);
  });
});

describe('a change of the table', () => {
  it('is an order when it turns automatic rounds on, and only then', async () => {
    const { api, store, restore } = table();
    const { table: detail } = store.getState();
    if (detail === null) throw new Error('The fixture has no table.');
    api.updateTable.mockResolvedValue(detail);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <TableProvider store={store}>{children}</TableProvider>
    );
    const { result } = renderHook(() => useUpdateTable(), { wrapper });
    const update = result.current;
    act(restore);
    await expect(update('tbl', { settings: { auto_resolve: true } })).rejects.toBeInstanceOf(OrderDropped);
    expect(api.updateTable).not.toHaveBeenCalled();
    await update('tbl', { name: 'Bell night', settings: { auto_resolve: false } });
    await result.current('tbl', { settings: { auto_resolve: true } });
    expect(api.updateTable).toHaveBeenCalledTimes(2);
  });
});
