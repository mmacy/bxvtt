import { BxvttProblemError } from '@bxvtt/shared/client';
import { act } from '@testing-library/react';
import { expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import type { ShopItem } from './equipment';
import { usePurchase } from './purchase';
import { accepted } from './testKit';
import { useTownUi } from './townUi';

const SWORD = {
  summary: { id: 'sword', name: 'Sword', item_type: 'weapon', cost_gp: 10 },
  detail: null,
} as unknown as ShopItem;

it("says whose act came first, and takes the last receipt away, when a friend's purchase comes before one", async () => {
  const snapshot = fixtureSnapshot('town', 'player');
  snapshot.table = { ...snapshot.table, kind: 'no_referee' };
  const { game } = snapshot;
  const buyer = game?.seats.find((seat) => seat.user_id === snapshot.user.id)?.member_id;
  const friend = snapshot.table.members.find((member) => member.user_id !== snapshot.user.id);
  if (game === null || buyer === undefined || friend === undefined) throw new Error('No game.');
  let shop: ReturnType<typeof usePurchase> | undefined;
  function Shop() {
    shop = usePurchase([SWORD]);
    return null;
  }
  const { api } = renderWithTable(<Shop />, { snapshot });
  const buy = async () => {
    act(() => useTownUi.getState().setLots(buyer, 'sword', 1));
    await act(async () => shop?.buy([buyer]));
  };
  api.sendCommand.mockResolvedValueOnce(accepted(game));
  await buy();
  expect(shop?.reports).toHaveLength(1);

  api.getGame.mockResolvedValue({ ...game, revision: game.revision + 2 });
  api.sendCommand.mockRejectedValueOnce(
    new BxvttProblemError({
      type: 'about:blank',
      title: 'Conflict',
      status: 409,
      code: 'revision_conflict',
      detail: '',
      acted_first: { user_id: friend.user_id, seq: 1 },
    } as never),
  );
  await buy();
  expect(shop?.reports).toEqual([]);
  expect(shop?.problems.map((problem) => problem.message)).toEqual([`${friend.name} acted first.`]);
  // The cart keeps what the person wanted.
  expect(useTownUi.getState().carts[buyer]).toEqual({ sword: 1 });
});
