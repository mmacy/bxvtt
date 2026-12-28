/** The orders of a friend who is away, in a battle on a grid with no referee. Sam reads the page, and Ruth is away. */
import type { PersonActivity } from '@bxvtt/shared/protocol';
import { memberName } from '@bxvtt/shared/text';
import { act, screen, waitFor, within } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShortcutLayer, useTableStoreApi, useTextContext } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { ActionBar } from '@/ui';
import { BattleTab } from './BattleTab';
import { ConfirmHost } from './ConfirmHost';
import { RETURN_MS, useKeepOrders, useOrdersReturn } from './friendOrders';
import { useMyCombatants, useTacticalSelection } from './hooks';
import { useCloseCard } from './openCard';
import { resetPickState, usePickState } from './pick';
import { resetTacticalUi, useTacticalUi } from './state';
import { TacticalActions } from './TacticalActions';
import { TacticalShortcuts } from './TacticalShortcuts';

/** Sam's members, and two of Ruth's. */
const WREN = 'character-0002';
const BRENNA = 'character-0001';
const OSRIC = 'character-0003';
const TAMSIN = 'character-0004';
const THEO = 'usr_theo';

const fixture = (acting: string[], name: 'tactical-round' | 'tactical-declare' = 'tactical-round') => {
  const snapshot = fixtureSnapshot(name, 'player');
  const { table, game, tactical, user } = snapshot;
  const view = game?.view.encounter?.tactical;
  const ruth = table?.members.find((member) => member.name === 'Ruth');
  if (!table || !view || !tactical || !ruth) throw new Error('The fixture has no battle on the grid.');
  table.kind = 'no_referee';
  table.settings.party_control = 'anyone';
  ruth.role = 'player';
  table.members.push({ ...ruth, user_id: THEO, name: 'Theo' });
  view.acting = acting;
  Object.assign(game, { game_number: 7, revision: 42 });
  tactical.revision = 42;
  for (const id of Object.keys(tactical.turns)) if (!acting.includes(id)) delete tactical.turns[id];
  const here = { online: [user.id, THEO], longWaits: [] };
  const away = [{ user_id: ruth.user_id, since: '2026-12-26T10:00:00Z', stepped_away: true }];
  return { snapshot, sam: user.id, ruth: ruth.user_id, data: { ...here, away } };
};

const orders = (user_id: string, ...character_ids: string[]): PersonActivity => ({
  user_id,
  activity: { kind: 'orders', character_ids },
});

/** Hears what the browser sends from the first effect on, because a layout effect runs before those. */
function Listen({ sendActivity }: { sendActivity: () => void }) {
  const store = useTableStoreApi();
  useLayoutEffect(() => store.setState({ sendActivity }), [store, sendActivity]);
  return null;
}

/** A request for orders in the battle that the page shows. */
const asked = (...character_ids: string[]) => ({
  kind: 'orders',
  character_ids,
  game_number: 7,
  revision: 42,
});

function Stage() {
  useTacticalSelection();
  useCloseCard();
  useKeepOrders();
  useOrdersReturn();
  return null;
}

/** The members whom the user commands. */
function Mine() {
  const ctx = useTextContext();
  return <output>{useMyCombatants().map((id) => memberName(id, ctx))}</output>;
}

const show = (snapshot: Snapshot, data: Record<string, unknown>, api = createFakeApi()) => {
  const sendActivity = vi.fn();
  const screenOf = renderWithTable(
    <>
      <ShortcutLayer />
      <Listen sendActivity={sendActivity} />
      <Stage />
      <BattleTab />
      <TacticalShortcuts />
      <ConfirmHost />
      <ActionBar aria-label="Party actions">
        <TacticalActions />
      </ActionBar>
    </>,
    { snapshot, data, api },
  );
  const say = (state: Record<string, unknown>) => act(() => screenOf.store.setState(state));
  return { ...screenOf, sendActivity, say };
};

const bar = () => within(screen.getByRole('toolbar'));
const button = (name: string | RegExp) => bar().queryByRole('button', { name });
/** Whether the turn panel offers a member's choices. */
const choices = (name: string) => {
  const turn = screen.queryByRole('region', { name: `${name}'s turn` });
  return turn !== null && within(turn).queryByText(/highlighted square/) !== null;
};

beforeEach(() => {
  resetTacticalUi();
  resetPickState();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('on the turn of a friend who is away', () => {
  it('offers the orders, and keeps the panel on your own member', async () => {
    const { snapshot, data } = fixture([OSRIC]);
    const { user, sendActivity } = show(snapshot, data);
    expect(bar().getByText('Waiting for Ruth (Osric).')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: "Brenna's turn" })).toBeInTheDocument();
    expect(button(/^End /)).toBeNull();
    expect(button('Take over')).toBeNull();
    expect(sendActivity).not.toHaveBeenCalled();
    await user.click(button('Give orders') as HTMLElement);
    expect(sendActivity).toHaveBeenCalledWith(asked(OSRIC), undefined);
    // The server says who has them, so nothing changes before its answer.
    expect(button('Give orders')).toBeInTheDocument();
  });

  it('gives the choices and the focus to the person who has the orders', async () => {
    const { snapshot, data, sam } = fixture([OSRIC]);
    const { user, say } = show(snapshot, data);
    await user.click(button('Give orders') as HTMLElement);
    say({ activities: [orders(sam, OSRIC, TAMSIN)] });
    expect(screen.getByRole('region', { name: "Osric's turn" })).toBeInTheDocument();
    expect(choices('Osric')).toBe(true);
    expect(button(/^End Osric's turn/)).toHaveFocus();
    expect(button('Give orders')).toBeNull();
    expect(bar().queryByText(/^Waiting for/)).toBeNull();
  });

  it('names the person who has the orders, and lets another take them over', async () => {
    const { snapshot, data } = fixture([OSRIC]);
    const { user, sendActivity, say } = show(snapshot, data);
    // Theo was quicker, so the press gets the same answer as everyone.
    await user.click(button('Give orders') as HTMLElement);
    say({ activities: [orders(THEO, OSRIC, TAMSIN)] });
    expect(bar().getByText('Waiting for Theo (Osric).')).toBeInTheDocument();
    expect(useTacticalUi.getState().announcement?.text).toBe('Waiting for Theo (Osric).');
    expect(screen.getByRole('region', { name: "Brenna's turn" })).toBeInTheDocument();
    expect(button('Take over')).toHaveFocus();
    sendActivity.mockClear();
    await user.click(button('Take over') as HTMLElement);
    expect(sendActivity).toHaveBeenCalledWith(asked(OSRIC), THEO);
  });

  it('takes the choices away when someone takes over, and goes back to your own member', async () => {
    const { snapshot, data, sam } = fixture([OSRIC]);
    const { say } = show(snapshot, { ...data, activities: [orders(sam, OSRIC, TAMSIN)] });
    act(() => button(/^End Osric's turn/)?.focus());
    say({ activities: [orders(THEO, OSRIC, TAMSIN)] });
    expect(screen.getByRole('region', { name: "Brenna's turn" })).toBeInTheDocument();
    expect(button(/^End /)).toBeNull();
    expect(bar().getByText('Waiting for Theo (Osric).')).toBeInTheDocument();
    expect(button('Take over')).toHaveFocus();
  });

  it('closes a question about the friend’s turn when someone takes over', async () => {
    const { snapshot, data, sam } = fixture([OSRIC]);
    const { user, say } = show(snapshot, { ...data, activities: [orders(sam, OSRIC, TAMSIN)] });
    await user.click(button(/^End Osric's turn/) as HTMLElement);
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    say({ activities: [orders(THEO, OSRIC, TAMSIN)] });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(usePickState.getState().confirmation).toBeNull();
    expect(button('Take over')).toHaveFocus();
  });

  it('closes the question about the party’s turn when nobody who acts is yours any more', async () => {
    const { snapshot, data, sam } = fixture([OSRIC, TAMSIN]);
    const { user, say } = show(snapshot, { ...data, activities: [orders(sam, OSRIC, TAMSIN)] });
    await user.click(button("End the party's turn") as HTMLElement);
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    say({ activities: [orders(sam, OSRIC), orders(THEO, TAMSIN)] });
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    say({ activities: [orders(THEO, OSRIC, TAMSIN)] });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(usePickState.getState().confirmation).toBeNull();
    expect(button('Take over')).toHaveFocus();
  });

  it('leaves focus alone when it is elsewhere on the page', () => {
    const { snapshot, data, sam } = fixture([OSRIC]);
    const { say } = show(snapshot, { ...data, activities: [orders(sam, OSRIC)] });
    const chat = document.body.appendChild(document.createElement('input'));
    chat.focus();
    say({ activities: [orders(THEO, OSRIC)] });
    expect(chat).toHaveFocus();
    chat.remove();
  });

  it('ends as soon as the friend is back, although the notice about the orders is still there', () => {
    const { snapshot, data, sam, ruth } = fixture([OSRIC]);
    const { say } = show(snapshot, { ...data, activities: [orders(sam, OSRIC)] });
    say({ away: [], online: [sam, ruth, THEO] });
    expect(bar().getByText('Waiting for Ruth (Osric).')).toBeInTheDocument();
    expect(button('Give orders') ?? button('Take over')).toBeNull();
    expect(choices('Osric')).toBe(false);
  });

  it('asks for the orders by itself when nobody else here could give them, and waits for the answer', () => {
    vi.useFakeTimers();
    const { snapshot, data, sam } = fixture([OSRIC]);
    const { say, sendActivity } = show(snapshot, { ...data, online: [sam] });
    const told = [asked(OSRIC)];
    expect(sendActivity.mock.calls).toEqual([told]);
    // Ruth's own screen has the choices until the server says who has them.
    expect(choices('Osric')).toBe(false);
    expect(bar().getByText('Waiting for Ruth (Osric).')).toBeInTheDocument();
    expect(button(/^(End .*|Give orders|Take over)$/)).toBeNull();
    vi.advanceTimersByTime(5000);
    expect(sendActivity.mock.calls).toEqual([told, told]);
    say({ activities: [orders(sam, OSRIC, TAMSIN)] });
    expect(choices('Osric')).toBe(true);
    expect(button(/^End Osric's turn/)).toBeEnabled();
    expect(sendActivity).toHaveBeenLastCalledWith(asked(OSRIC, TAMSIN));
    // Theo opens the game, and the orders stay where they are.
    say({ online: [sam, THEO] });
    expect(choices('Osric')).toBe(true);
  });

  it('asks by itself as soon as you are back, and not while you are idle, when the server takes no orders from you', () => {
    vi.useFakeTimers();
    const { snapshot, data, sam } = fixture([OSRIC]);
    const idle = { user_id: sam, since: '2026-12-26T10:00:00Z', stepped_away: false };
    const { say, sendActivity } = show(snapshot, { ...data, online: [sam], away: [...data.away, idle] });
    vi.advanceTimersByTime(4000);
    expect(sendActivity).not.toHaveBeenCalled();
    expect(button(/^(End .*|Give orders|Take over)$/)).toBeNull();
    say({ away: data.away });
    expect(sendActivity.mock.calls).toEqual([[asked(OSRIC)]]);
    say({ activities: [orders(sam, OSRIC)] });
    expect(choices('Osric')).toBe(true);
  });

  it('gives the friend’s member no order with the input that brings you back from being idle', async () => {
    const { snapshot, data, sam } = fixture([OSRIC]);
    const idle = { user_id: sam, since: '2026-12-26T10:00:00Z', stepped_away: false };
    const { user, say } = show(snapshot, { ...data, online: [sam], away: [...data.away, idle] });
    say({ away: data.away });
    say({ activities: [orders(sam, OSRIC)] });
    expect(choices('Osric')).toBe(true);
    await user.click(button(/^End Osric's turn/) as HTMLElement);
    await user.keyboard('e');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(button(/^End Osric's turn/)).toBeEnabled(), { timeout: RETURN_MS + 1000 });
    await user.keyboard('e');
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  it('sends nothing for a person who plays alone', () => {
    const { snapshot, data, sam } = fixture([OSRIC]);
    if (snapshot.table)
      snapshot.table.members = snapshot.table.members.filter((member) => member.user_id === sam);
    for (const seat of snapshot.game?.seats ?? []) if (seat.member_id === OSRIC) seat.user_id = null;
    const { sendActivity } = show(snapshot, { ...data, online: [sam], away: [] });
    expect(choices('Osric')).toBe(true);
    expect(button('Give orders')).toBeNull();
    expect(sendActivity).not.toHaveBeenCalled();
  });
});

describe('when the connection drops', () => {
  it('takes no order until the snapshot says who has the orders now', async () => {
    const { snapshot, data, sam } = fixture([OSRIC]);
    const { user, say, sendActivity } = show(snapshot, { ...data, activities: [orders(sam, OSRIC)] });
    expect(button(/^End Osric's turn/)).toBeEnabled();
    for (const status of ['reconnecting', 'authenticating']) {
      say({ status });
      expect(button(/^End Osric's turn/)).toBeDisabled();
      await user.keyboard('e');
      expect(screen.queryByRole('alertdialog')).toBeNull();
    }
    sendActivity.mockClear();
    say({ status: 'open', activities: [orders(THEO, OSRIC)] });
    expect(button(/^End /)).toBeNull();
    expect(button('Take over')).toBeEnabled();
    expect(sendActivity).not.toHaveBeenCalled();
  });

  it('asks for the orders again as soon as it is back, when the server has dropped them', () => {
    const { snapshot, data, sam } = fixture([OSRIC]);
    const { say, sendActivity } = show(snapshot, {
      ...data,
      online: [sam],
      activities: [orders(sam, OSRIC)],
    });
    say({ status: 'reconnecting' });
    sendActivity.mockClear();
    say({ status: 'open', activities: [] });
    expect(sendActivity.mock.calls).toEqual([[asked(OSRIC)]]);
  });

  it('gives a person who plays alone their choices back with the snapshot', async () => {
    const { snapshot, sam } = fixture([BRENNA]);
    if (snapshot.table)
      snapshot.table.members = snapshot.table.members.filter((member) => member.user_id === sam);
    const { user, say } = show(snapshot, { online: [sam], away: [], longWaits: [] });
    say({ status: 'reconnecting' });
    expect(button(/^End Brenna's turn/)).toBeDisabled();
    say({ status: 'open' });
    expect(button(/^End Brenna's turn/)).toBeEnabled();
    await user.keyboard('e');
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });
});

describe('on your own turn, when a friend has the orders', () => {
  /** Sam did nothing, or stepped away, or took too long, and Theo has Brenna's orders. */
  const lent = (why: 'idle' | 'stepped away' | 'long wait') => {
    const { snapshot, data, sam } = fixture([BRENNA]);
    const away =
      why === 'long wait'
        ? []
        : [{ user_id: sam, since: '2026-12-26T10:00:00Z', stepped_away: why === 'stepped away' }];
    const longWaits = why === 'long wait' ? [BRENNA] : [];
    return { snapshot, data: { ...data, away: [...data.away, ...away], longWaits } };
  };

  it('takes your choices away and says who gives the orders, until you do something', async () => {
    const { snapshot, data } = lent('idle');
    const { user, say } = show(snapshot, data);
    expect(choices('Brenna')).toBe(true);
    await user.click(button(/^End Brenna's turn/) as HTMLElement);
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    say({ activities: [orders(THEO, BRENNA)] });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(bar().getByText("Theo gives Brenna's orders.")).toBeInTheDocument();
    expect(useTacticalUi.getState().announcement?.text).toBe("Theo gives Brenna's orders.");
    expect(screen.getByRole('region', { name: "Brenna's turn" })).toBeInTheDocument();
    expect(choices('Brenna')).toBe(false);
    expect(button(/^(End .*|Act last|Give orders|Take over)$/)).toBeNull();
    await user.keyboard('e');
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('says who gives the orders of each of your members who act, in place of whom the round waits for', () => {
    const { snapshot, data } = lent('idle');
    const view = snapshot.game?.view.encounter?.tactical;
    if (!view) throw new Error('The battle is over.');
    view.acting = [WREN, BRENNA, OSRIC];
    show(snapshot, { ...data, activities: [orders(THEO, WREN, BRENNA)] });
    expect(bar().getByText("Theo gives Wren's and Brenna's orders.")).toBeInTheDocument();
    expect(bar().queryByText(/^Waiting for/)).toBeNull();
  });

  it('shows your member’s card when the page opens then', () => {
    const { snapshot, data } = lent('idle');
    show(snapshot, { ...data, activities: [orders(THEO, WREN, BRENNA)] });
    expect(screen.getByRole('region', { name: "Brenna's turn" })).toBeInTheDocument();
    expect(choices('Brenna')).toBe(false);
  });

  it('gives no order with the input that brings the choices back', async () => {
    const { snapshot, data } = lent('idle');
    const { user, say } = show(snapshot, { ...data, activities: [orders(THEO, BRENNA)] });
    // The pointer moves, and the click follows as soon as the choices are there.
    say({ away: [], activities: [] });
    expect(choices('Brenna')).toBe(true);
    expect(bar().queryByText(/^Waiting for/)).toBeNull();
    const end = button(/^End Brenna's turn/) as HTMLElement;
    expect(end).toBeDisabled();
    await user.click(end);
    await user.keyboard('e');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(button(/^End Brenna's turn/)).toBeEnabled(), { timeout: RETURN_MS + 1000 });
    // A finger that went down before the choices took a tap lifts on the new button.
    const lift = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
    Object.defineProperty(lift, 'pointerType', { value: 'touch' });
    act(() => void button(/^End Brenna's turn/)?.dispatchEvent(lift));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(useTacticalUi.getState().announcement?.text).toBe('Your turn: Brenna.');
    await user.keyboard('e');
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  it('shows the card of your member who acts next, as the waiting line does', () => {
    const { snapshot, data } = lent('idle');
    const { store, say } = show(snapshot, { ...data, activities: [orders(THEO, WREN, BRENNA)] });
    expect(screen.getByRole('region', { name: "Brenna's turn" })).toBeInTheDocument();
    const game = structuredClone(store.getState().game);
    const view = game?.view.encounter?.tactical;
    if (!game || !view) throw new Error('The battle is over.');
    view.acting = [WREN];
    say({ game });
    expect(bar().getByText("Theo gives Wren's orders.")).toBeInTheDocument();
    expect(screen.getByRole('region', { name: "Wren's turn" })).toBeInTheDocument();
    // The person can still read another card.
    act(() => useTacticalUi.getState().setSelected(BRENNA));
    expect(screen.getByRole('region', { name: "Brenna's turn" })).toBeInTheDocument();
  });

  it.each(['stepped away', 'long wait'] as const)(
    'offers Take over after a %s, when input alone doesn’t bring the choices back',
    async (why) => {
      const { snapshot, data } = lent(why);
      const { user, sendActivity, say } = show(snapshot, data);
      expect(choices('Brenna')).toBe(true);
      act(() => button(/^End Brenna's turn/)?.focus());
      say({ activities: [orders(THEO, BRENNA)] });
      expect(bar().getByText('Waiting for Theo (Brenna).')).toBeInTheDocument();
      expect(choices('Brenna')).toBe(false);
      expect(button('Take over')).toHaveFocus();
      await user.click(button('Take over') as HTMLElement);
      expect(sendActivity.mock.calls).toEqual([[asked(BRENNA), THEO]]);
      say({ away: [], longWaits: [], activities: [] });
      await waitFor(() => expect(button(/^End Brenna's turn/)).toHaveFocus(), { timeout: RETURN_MS + 1000 });
    },
  );

  it('leaves the turn with a slow player who is here until someone presses Give orders', () => {
    const { snapshot, data, ruth } = fixture([OSRIC]);
    const { sam } = fixture([OSRIC]);
    const { sendActivity } = show(snapshot, { ...data, away: [], longWaits: [OSRIC], online: [sam, ruth] });
    expect(choices('Osric')).toBe(false);
    expect(button('Give orders')).toBeInTheDocument();
    expect(sendActivity).not.toHaveBeenCalled();
  });

  it.each([
    ['nobody has', []],
    ['a friend has', [orders(THEO, BRENNA, WREN)]],
  ] as const)(
    'declares nothing with the input that brings you back between rounds, when %s the orders',
    async (_who, activities) => {
      const { snapshot, data, sam } = fixture([], 'tactical-declare');
      for (const option of snapshot.tactical?.options?.members ?? []) option.moves = ['withdrawal'] as never;
      const api = createFakeApi();
      api.declareTactical.mockReturnValue(new Promise(() => undefined));
      const away = [...data.away, { user_id: sam, since: '2026-12-26T10:00:00Z', stepped_away: false }];
      const { user, say } = show(snapshot, { ...data, away, activities }, api);
      act(() => useTacticalUi.getState().setSelected(BRENNA));
      const nothing = () => screen.getAllByRole('button', { name: /^Declare nothing/ })[0] as HTMLElement;
      const start = () => button(/^Start round/) as HTMLElement;
      const tryAll = async () => {
        await user.keyboard('n');
        await user.keyboard('{Control>}{Enter}{/Control}');
        await user.click(nothing());
        await user.click(start());
      };
      await tryAll();
      say({ away: data.away });
      expect(nothing()).toBeDisabled();
      expect(start()).toBeDisabled();
      await tryAll();
      expect(api.declareTactical).not.toHaveBeenCalled();
      expect(screen.queryByRole('alertdialog')).toBeNull();
      await waitFor(() => expect(nothing()).toBeEnabled(), { timeout: RETURN_MS + 1000 });
      await user.keyboard('n');
      expect(api.declareTactical).toHaveBeenCalledOnce();
    },
  );

  it('keeps the choices between rounds, when anyone may change what is declared', () => {
    const { snapshot, data, sam } = fixture([], 'tactical-declare');
    const away = [{ user_id: sam, since: '2026-12-26T10:00:00Z', stepped_away: false }];
    renderWithTable(<Mine />, { snapshot, data: { ...data, away, activities: [orders(THEO, BRENNA)] } });
    expect(screen.getByRole('status')).toHaveTextContent('Brenna');
  });
});

it('moves focus from the board to Take over when someone takes the orders over', () => {
  const { snapshot, data, sam } = fixture([OSRIC]);
  const { say } = show(snapshot, { ...data, activities: [orders(sam, OSRIC)] });
  const canvas = document.body.appendChild(document.createElement('canvas'));
  canvas.tabIndex = 0;
  act(() => useTacticalUi.setState({ board: { canvas } as never }));
  canvas.focus();
  say({ activities: [orders(THEO, OSRIC)] });
  expect(button('Take over')).toHaveFocus();
  canvas.remove();
});

it('names a member whom nobody plays alone, and never the referee', () => {
  const { snapshot, data } = fixture([OSRIC]);
  for (const seat of snapshot.game?.seats ?? []) if (seat.member_id === OSRIC) seat.user_id = null;
  const { say } = show(snapshot, data);
  expect(bar().getByText('Waiting for Osric.')).toBeInTheDocument();
  expect(button('Give orders')).toBeInTheDocument();
  say({ activities: [orders(THEO, OSRIC)] });
  expect(bar().getByText('Waiting for Theo (Osric).')).toBeInTheDocument();
});

it("closes an absent friend's card when you may take their orders", async () => {
  const { snapshot, data } = fixture([BRENNA]);
  const { user, store } = show(snapshot, data);
  const osric = () => screen.getByRole('button', { name: /^Osric(,|$)/ });
  await user.click(osric());
  expect(screen.getByRole('group', { name: 'Osric' })).toBeInTheDocument();
  act(() => {
    const game = structuredClone(store.getState().game);
    const view = game?.view.encounter?.tactical;
    if (!game || !view) throw new Error('The battle is over.');
    view.acting = [BRENNA, OSRIC];
    store.setState({ game });
  });
  expect(screen.queryByRole('group', { name: 'Osric' })).not.toBeInTheDocument();
  expect(osric()).toHaveAttribute('aria-pressed', 'false');
});

it('offers the orders of the member you select while your own member acts too', async () => {
  const { snapshot, data } = fixture([BRENNA, OSRIC]);
  const { user } = show(snapshot, data);
  expect(button('Give orders')).toBeNull();
  await user.click(screen.getByRole('button', { name: /^Osric(,|$)/ }));
  expect(choices('Osric')).toBe(false);
  expect(button('Give orders')).toBeInTheDocument();
});

it('says who has the orders of the member you select while your own member acts too', () => {
  const { snapshot, data } = fixture([BRENNA, OSRIC]);
  show(snapshot, { ...data, activities: [orders(THEO, OSRIC, TAMSIN)] });
  expect(bar().queryByText(/Theo/)).toBeNull();
  act(() => useTacticalUi.getState().setSelected(OSRIC));
  expect(button('Take over')).toBeInTheDocument();
  expect(bar().getByText("Theo gives Osric's orders.")).toBeInTheDocument();
  expect(useTacticalUi.getState().announcement?.text).toBe("Theo gives Osric's orders.");
});

it('lets anyone change what is declared for the friend between rounds, whoever has the orders', () => {
  const { snapshot, data } = fixture([], 'tactical-declare');
  const { store } = renderWithTable(<Mine />, { snapshot, data });
  expect(screen.getByRole('status')).toHaveTextContent('Osric');
  act(() => store.setState({ activities: [orders(THEO, OSRIC)] }));
  expect(screen.getByRole('status')).toHaveTextContent('Osric');
});
