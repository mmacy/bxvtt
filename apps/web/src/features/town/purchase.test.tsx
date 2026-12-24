import { BxvttProblemError } from '@bxvtt/shared/client';
import { act, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { PurchaseCard } from './Cart';
import type { ShopItem } from './equipment';
import { usePurchase } from './purchase';
import { accepted, refused } from './testKit';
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

/** A town where the viewer buys for two members, one after the other. */
function twoBuyers() {
  const snapshot = fixtureSnapshot('town', 'player');
  const { game } = snapshot;
  const [first, second] = game?.view.party ?? [];
  if (game === null || first === undefined || second === undefined) throw new Error('No game.');
  let shop: ReturnType<typeof usePurchase> | undefined;
  function Shop() {
    shop = usePurchase([SWORD]);
    return shop.reports.map((report) => (
      <PurchaseCard key={report.id} report={report} onDismiss={() => {}} />
    ));
  }
  const { api, store } = renderWithTable(<Shop />, { snapshot });
  /** The game after a purchase, with this much gold in the first member's purse. */
  const spent = (gp: number) => {
    const now = store.getState().game ?? game;
    const party = now.view.party.map((member) =>
      member.id === first.id
        ? { ...member, inventory: { ...member.inventory, purse: { pp: 0, gp, ep: 0, sp: 0, cp: 0 } } }
        : member,
    );
    return accepted(now, [], { party });
  };
  const buy = async (...ids: string[]) => {
    act(() => ids.forEach((id) => useTownUi.getState().setLots(id, 'sword', 1)));
    await act(async () => shop?.buy(ids));
  };
  return {
    api,
    store,
    spent,
    buy,
    first,
    second,
    shop: () => shop,
    refuse: () => refused(game, 'items.purchase.insufficient_funds', { cost_gp: 10 }),
  };
}

it('keeps the purse before and after a purchase on its receipt, whatever a later one takes from it', async () => {
  const { api, store, spent, buy, first, second } = twoBuyers();
  act(() => store.getState().receiveGame(spent(73).game));
  api.sendCommand.mockResolvedValueOnce(spent(70));
  await buy(first.id);
  const receipt = screen.getByRole('region', { name: `${first.name}'s purchase` });
  expect(receipt).toHaveTextContent(/73 gp→became70/);
  api.sendCommand.mockResolvedValueOnce(spent(66));
  await buy(second.id);
  expect(receipt).toHaveTextContent(/73 gp→became70/);
});

it("takes every member's earlier receipt away when a purchase fails, and keeps those of the same press", async () => {
  const { api, spent, buy, first, second, shop, refuse } = twoBuyers();
  api.sendCommand.mockResolvedValueOnce(spent(70));
  await buy(first.id);
  expect(shop()?.reports).toHaveLength(1);
  api.sendCommand.mockResolvedValueOnce(refuse());
  await buy(second.id);
  expect(shop()?.reports).toEqual([]);
  // One press for two carts: the first went through, and its receipt says so beside the refusal.
  api.sendCommand.mockResolvedValueOnce(spent(60)).mockResolvedValueOnce(refuse());
  await buy(first.id, second.id);
  expect(shop()?.reports.map((report) => report.memberId)).toEqual([first.id]);
});
