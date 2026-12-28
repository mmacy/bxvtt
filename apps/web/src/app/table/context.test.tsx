import { act } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useMapBus } from '../mapBus';
import { fixtureSnapshot } from '../testing/fixtures';
import { renderWithTable } from '../testing/renderWithTable';

it('cancels a pick on the map when someone restores a save', async () => {
  const { store } = renderWithTable(<p>The map</p>, { snapshot: fixtureSnapshot('exploring', 'referee') });
  const picked = useMapBus.getState().requestPick({ kind: 'cell', prompt: 'Pick a square' });
  const { game } = store.getState();
  if (game === null) throw new Error('The fixture has no game.');
  act(() => store.setState({ game: { ...game, revision: game.revision + 1 } }));
  expect(useMapBus.getState().pick).not.toBeNull();
  act(() => store.setState({ game: { ...game, session_id: 'restored' } }));
  await expect(picked).resolves.toBeNull();
});
