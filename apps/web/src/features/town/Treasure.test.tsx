/** Who sells what at the treasure page of a game with no referee: each person sells what the members they order carry. */
import type { Rejection } from '@bxvtt/shared/bxapi';
import type { GameState } from '@bxvtt/shared/protocol';
import { act, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { accepted, giveValuables, refused, stubCatalog } from './testKit';
import { TownStage } from './TownStage';
import { useTownUi } from './townUi';

/** The town with a pearl in Brenna's pack, whom the viewer plays, and a ruby in Osric's, whom a friend plays. */
function sale(viewerPlays: readonly string[] = ['character-0001', 'character-0002'], away = false) {
  const snapshot = fixtureSnapshot('town', 'player');
  const { table, game } = snapshot;
  if (!game) throw new Error('No game in the fixture.');
  const friend = table.members.find((member) => member.user_id !== snapshot.user.id);
  if (!friend) throw new Error('No friend in the fixture.');
  (table as { kind: string }).kind = 'no_referee';
  for (const member of table.members) member.role = 'player';
  table.settings.party_control = 'anyone';
  game.seats = game.seats.map((seat) => ({
    ...seat,
    user_id: viewerPlays.includes(seat.member_id) ? snapshot.user.id : friend.user_id,
  }));
  snapshot.presence.away = away
    ? [{ user_id: friend.user_id, since: '2026-12-23T10:00:00Z', stepped_away: false }]
    : [];
  giveValuables(snapshot, 'Brenna', [{ id: 'valuable-0001', kind: 'gem', name: 'Pearl', value: 50 }]);
  giveValuables(snapshot, 'Osric', [{ id: 'valuable-0002', kind: 'gem', name: 'Ruby', value: 100 }]);
  const api = createFakeApi();
  stubCatalog(api, { items: [] });
  api.sendCommand.mockResolvedValue(accepted(game as GameState, []));
  const rendered = renderWithTable(<TownStage />, { snapshot, api });
  act(() => useTownUi.getState().setSection('treasure'));
  return { ...rendered, api, friend };
}

const sold = (api: ReturnType<typeof createFakeApi>) => api.sendCommand.mock.calls.map((call) => call[1]);

beforeEach(() => {
  useTownUi.getState().reset();
});

describe('selling treasure with a friend in a game with no referee', () => {
  it("sells only what the viewer's members carry", async () => {
    const { api, user } = sale();
    expect(screen.getByRole('checkbox', { name: 'Pearl' })).toBeEnabled();
    expect(screen.getByRole('checkbox', { name: 'Ruby' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Sell everything' }));
    expect(sold(api)).toEqual([{ command_type: 'sell_treasure', item_ids: ['valuable-0001'] }]);
  });

  it('sells what a friend who is away carries too', async () => {
    const { api, user } = sale(undefined, true);
    expect(screen.getByRole('checkbox', { name: 'Ruby' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Sell everything' }));
    expect(sold(api)).toEqual([
      { command_type: 'sell_treasure', item_ids: ['valuable-0001', 'valuable-0002'] },
    ]);
  });

  it('sells nothing for a viewer whose members carry none', () => {
    sale(['character-0002']);
    for (const box of screen.getAllByRole('checkbox')) expect(box).toBeDisabled();
    const sell = screen.getByRole('button', { name: 'Sell everything' });
    expect(sell).toHaveAttribute('aria-disabled', 'true');
    // The notice at the top is the one place that says why.
    expect(sell).toHaveAccessibleDescription(/ plays /);
    expect(screen.getAllByText(/ plays /)).toHaveLength(1);
  });

  it('marks a piece that the adventure still needs, and shows why the game refuses a sale with it', async () => {
    const { api, user, store } = sale(['character-0001', 'character-0002']);
    const game = store.getState().game as GameState;
    const needed = { code: 'town.sell.still_needed', params: { item: 'valuable-0001' } };
    act(() =>
      store.getState().receiveGame({
        ...game,
        revision: game.revision + 1,
        view: {
          ...game.view,
          town_sell_rejections: {
            'valuable-0001': [needed as unknown as Rejection],
            'valuable-0002': [],
          },
        },
      }),
    );
    expect(screen.getAllByText('Still needed')).toHaveLength(1);
    expect(screen.getByRole('checkbox', { name: 'Pearl' }).closest('li')).toHaveTextContent('Still needed');
    api.sendCommand.mockResolvedValueOnce(refused(game, needed.code, needed.params));
    await user.click(screen.getByRole('button', { name: 'Sell everything' }));
    expect(await screen.findByText(/^The party still needs /)).toBeInTheDocument();
  });
});
