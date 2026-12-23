/**
 * The coin exchange, the notice that the party can't move, and the warning before a sale, drawn from the views
 * osrlib 2.15.0 states. The tests call no engine: they check what the client sends and what it shows.
 */
import { BxvttProblemError } from '@bxvtt/shared/client';
import type { GameEvent } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useTableUi } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { resetDungeonCache } from './hooks';
import { accepted, allowExchange, giveLoad, givePurse, giveValuables, refused, stubCatalog } from './testKit';
import { ActionBar } from '@/ui';
import { TownActions } from './TownActions';
import { TownStage } from './TownStage';
import { useTownUi } from './townUi';

const ADVENTURES = {
  items: [
    {
      id: 'sample:the-drowned-bell',
      source: 'sample',
      info: { name: 'The Drowned Bell', dungeons: [{ id: 'priory', name: "The priory on Corvane's Holm" }] },
      uploaded_by: null,
      uploaded_at: null,
    },
  ],
};

function exchanged(given: object, received: object, who = 'character-0001'): GameEvent {
  return {
    event_type: 'coins_exchanged',
    code: 'town.coins.exchanged',
    visibility: 'player',
    character_id: who,
    given: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0, ...given },
    received: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0, ...received },
  } as unknown as GameEvent;
}

/** A town table where Brenna carries 2,809 coins and can't move, and Osric (the referee's) can't move either. */
function overloadedTown(role: 'player' | 'referee' = 'player'): Snapshot {
  const snapshot = fixtureSnapshot('town', role);
  allowExchange(snapshot);
  givePurse(snapshot, 'Brenna', { gp: 1922, sp: 887 });
  giveLoad(snapshot, 'Brenna', { carried: 2809, rate: 0 });
  givePurse(snapshot, 'Osric', { pp: 2014 });
  giveLoad(snapshot, 'Osric', { carried: 2014, rate: 0 });
  return snapshot;
}

/** The town's stage with the bar that the play screen shows under it. */
function Town() {
  return (
    <>
      <TownStage />
      <ActionBar aria-label="Party actions">
        <TownActions />
      </ActionBar>
    </>
  );
}

function setup(snapshot: Snapshot) {
  const api = createFakeApi();
  stubCatalog(api, ADVENTURES);
  const rendered = renderWithTable(<Town />, { snapshot, api });
  const game = rendered.store.getState().game;
  if (!game) throw new Error('No game.');
  return { ...rendered, game };
}

/** The notice on the town square that the party can't move. */
function notice(): HTMLElement {
  const square = screen.getByText("The party can't move").closest<HTMLElement>('[role="status"]');
  if (square === null) throw new Error('No notice.');
  return square;
}

beforeEach(() => {
  useTownUi.getState().reset();
  resetDungeonCache();
});

describe('the notice that the party can’t move', () => {
  it('names each overloaded member with the numbers, and a button only for members the viewer plays', () => {
    setup(overloadedTown());
    const card = within(notice());
    expect(card.getByText("The party can't move")).toBeInTheDocument();
    const rows = card.getAllByRole('listitem');
    const brenna = rows.find((row) => within(row).queryByText('Brenna'));
    const osric = rows.find((row) => within(row).queryByText('Osric'));
    expect(brenna).toHaveTextContent('2,809 of 1,600 coins');
    expect(osric).toHaveTextContent('2,014 of 1,600 coins');
    expect(
      within(brenna as HTMLElement).getByRole('button', { name: 'Lighten purse for Brenna' }),
    ).toBeEnabled();
    expect(within(osric as HTMLElement).queryByRole('button')).not.toBeInTheDocument();
    expect(
      card.getByText('You can also give coins or gear to a member who can carry more.'),
    ).toBeInTheDocument();
  });

  it('gives a referee the button on every row', () => {
    setup(overloadedTown('referee'));
    const card = within(notice());
    expect(card.getByRole('button', { name: 'Lighten purse for Brenna' })).toBeInTheDocument();
    expect(card.getByRole('button', { name: 'Lighten purse for Osric' })).toBeInTheDocument();
  });

  it('shows no notice when everyone can move', () => {
    const snapshot = fixtureSnapshot('town', 'player');
    giveLoad(snapshot, 'Brenna', { carried: 100, rate: 90 });
    setup(snapshot);
    expect(screen.queryByText("The party can't move")).not.toBeInTheDocument();
  });

  it('names a member without numbers when the view has no encumbrance', () => {
    const snapshot = fixtureSnapshot('town', 'player');
    const brenna = snapshot.game?.view.party[0];
    if (!brenna) throw new Error('No member.');
    brenna.movement_rate_feet = 0;
    setup(snapshot);
    const row = within(notice()).getAllByRole('listitem')[0];
    expect(row).toHaveTextContent('Brenna');
    expect(row).not.toHaveTextContent('coins');
  });

  it('never counts a dead member', () => {
    const snapshot = fixtureSnapshot('town', 'player');
    const brenna = snapshot.game?.view.party[0];
    if (!brenna) throw new Error('No member.');
    Object.assign(brenna, { movement_rate_feet: 0, conditions: ['dead'] });
    setup(snapshot);
    expect(screen.queryByText("The party can't move")).not.toBeInTheDocument();
  });

  it('sends every coin the member carries into the fewest coins with one press', async () => {
    const { api, user, game, store } = setup(overloadedTown());
    api.sendCommand.mockResolvedValue(
      accepted(game, [exchanged({ gp: 1922, sp: 887 }, { pp: 398, gp: 1, ep: 1, sp: 2 })]),
    );
    await user.click(within(notice()).getByRole('button', { name: 'Lighten purse for Brenna' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        store.getState().tableId,
        {
          command_type: 'exchange_coins',
          character_id: 'character-0001',
          coins: { gp: 1922, sp: 887 },
          into: 'fewest',
        },
        game.revision,
      ),
    );
  });

  it('says so, and offers the inventory, when the exchange changes nothing', async () => {
    const { api, user, game } = setup(overloadedTown());
    api.sendCommand.mockResolvedValue(accepted(game, [exchanged({ gp: 1922 }, { gp: 1922 })]));
    const card = within(notice());
    await user.click(card.getByRole('button', { name: 'Lighten purse for Brenna' }));
    expect(await card.findByText("Brenna's coins are already the fewest they can be.")).toBeInTheDocument();
    expect(card.queryByRole('button', { name: 'Lighten purse for Brenna' })).not.toBeInTheDocument();
    await user.click(card.getByRole('button', { name: 'Open inventory for Brenna' }));
    expect(useTableUi.getState().sheetMemberId).toBe('character-0001');
    expect(useTableUi.getState().sheetTab).toBe('inventory');
  });

  it('says the coins are now the fewest when the exchange changed some and the member is still over', async () => {
    const { api, user, game } = setup(overloadedTown());
    api.sendCommand.mockResolvedValue(
      accepted(game, [exchanged({ gp: 1922, sp: 887 }, { pp: 398, gp: 20 })]),
    );
    const card = within(notice());
    await user.click(card.getByRole('button', { name: 'Lighten purse for Brenna' }));
    expect(await card.findByText("Brenna's coins are now the fewest they can be.")).toBeInTheDocument();
    expect(card.getByRole('button', { name: 'Open inventory for Brenna' })).toBeInTheDocument();
    expect(card.queryByRole('button', { name: 'Lighten purse for Brenna' })).not.toBeInTheDocument();
    // The row keeps its place, and the member that wasn't touched keeps its own button state.
    expect(card.getByText('Brenna')).toBeInTheDocument();
  });

  it('drops the row of a member whom the exchange frees', async () => {
    const { api, user, game, store } = setup(overloadedTown('referee'));
    const freed = structuredClone(game);
    const brenna = freed.view.party.find((member) => member.id === 'character-0001');
    if (brenna) brenna.movement_rate_feet = 60;
    api.sendCommand.mockImplementation(() => {
      store.getState().receiveGame(freed);
      return Promise.resolve(accepted(freed, [exchanged({ gp: 1922, sp: 887 }, { pp: 398 })]));
    });
    const card = within(notice());
    await user.click(card.getByRole('button', { name: 'Lighten purse for Brenna' }));
    await waitFor(() => expect(card.queryByText('Brenna')).not.toBeInTheDocument());
    expect(card.getByRole('button', { name: 'Lighten purse for Osric' })).toBeInTheDocument();
  });

  it('moves focus to the next row when a row goes, and to the next heading when the last one does', async () => {
    const { api, user, game, store } = setup(overloadedTown('referee'));
    const free = (name: string) => {
      const next = structuredClone(store.getState().game ?? game);
      const member = next.view.party.find((candidate) => candidate.name === name);
      const id = member?.id ?? '';
      if (member) member.movement_rate_feet = 60;
      store.getState().receiveGame(next);
      return Promise.resolve(accepted(next, [exchanged({ gp: 1 }, { pp: 1 }, id)]));
    };
    api.sendCommand.mockImplementationOnce(() => free('Brenna'));
    api.sendCommand.mockImplementationOnce(() => free('Osric'));
    const card = within(notice());
    await user.click(card.getByRole('button', { name: 'Lighten purse for Brenna' }));
    await waitFor(() => expect(card.getByRole('button', { name: 'Lighten purse for Osric' })).toHaveFocus());
    await user.click(card.getByRole('button', { name: 'Lighten purse for Osric' }));
    await waitFor(() => expect(screen.queryByText("The party can't move")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Town services' })).toHaveFocus());
  });

  it('spins only the row that runs, and disables the others while it does', async () => {
    const { api, user } = setup(overloadedTown('referee'));
    api.sendCommand.mockReturnValue(new Promise(() => undefined));
    const card = within(notice());
    await user.click(card.getByRole('button', { name: 'Lighten purse for Brenna' }));
    const brenna = card.getByRole('button', { name: 'Lighten purse for Brenna' });
    const osric = card.getByRole('button', { name: 'Lighten purse for Osric' });
    expect(brenna).toHaveAttribute('aria-busy', 'true');
    expect(osric).not.toHaveAttribute('aria-busy');
    expect(osric).toHaveAttribute('aria-disabled', 'true');
    expect(osric).toHaveAccessibleDescription('Wait for the other exchange to finish.');
  });

  it('leaves a revision conflict to the notice that the table changed', async () => {
    const { api, user, game } = setup(overloadedTown());
    api.sendCommand.mockRejectedValue(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'revision_conflict',
        detail: 'The game changed.',
      }),
    );
    api.getGame.mockResolvedValue(game as never);
    const card = within(notice());
    await user.click(card.getByRole('button', { name: 'Lighten purse for Brenna' }));
    await waitFor(() => expect(api.getGame).toHaveBeenCalled());
    expect(card.getByRole('button', { name: 'Lighten purse for Brenna' })).toBeEnabled();
    expect(card.queryByText(/fewest they can be/)).not.toBeInTheDocument();
  });

  it('offers only Open inventory when the load is gear and the purse is empty', () => {
    const snapshot = overloadedTown();
    givePurse(snapshot, 'Brenna', {});
    setup(snapshot);
    const card = within(notice());
    expect(card.queryByRole('button', { name: 'Lighten purse for Brenna' })).not.toBeInTheDocument();
    expect(card.getByRole('button', { name: 'Open inventory for Brenna' })).toBeEnabled();
    expect(card.queryByText(/fewest they can be/)).not.toBeInTheDocument();
  });

  it('drops "also" from the hint once no row offers Lighten purse', () => {
    const snapshot = overloadedTown();
    givePurse(snapshot, 'Brenna', {});
    setup(snapshot);
    const card = within(notice());
    expect(card.getByText('Give coins or gear to a member who can carry more.')).toBeInTheDocument();
    expect(card.queryByText(/You can also/)).not.toBeInTheDocument();
  });

  it('keeps "also" in the hint while one row offers Lighten purse', () => {
    const snapshot = overloadedTown();
    givePurse(snapshot, 'Osric', {});
    setup(snapshot);
    expect(within(notice()).getByText(/^You can also give coins or gear/)).toBeInTheDocument();
  });

  it('warns once in the Set out dialog and still lets the party set out', async () => {
    const { user } = setup(overloadedTown());
    await user.click(await screen.findByRole('button', { name: 'Set out' }));
    const dialog = await screen.findByRole('dialog', { name: /^Set out for/ });
    expect(
      within(dialog).getByText("The party can't move in the dungeon while Brenna and Osric carry this much."),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Set out' })).toBeEnabled();
  });

  it('uses the singular verb in the Set out dialog for one member', async () => {
    const snapshot = overloadedTown();
    giveLoad(snapshot, 'Osric', { carried: 100, rate: 90 });
    const { user } = setup(snapshot);
    await user.click(await screen.findByRole('button', { name: 'Set out' }));
    const dialog = await screen.findByRole('dialog', { name: /^Set out for/ });
    expect(within(dialog).getByText(/while Brenna carries this much\.$/)).toBeInTheDocument();
  });
});

describe("the Exchange button in the outfitter's cart", () => {
  /** Opens the outfitter, if it isn't open, and shops for a member, whose coins the cart shows. */
  async function shopFor(user: ReturnType<typeof setup>['user'], name: string): Promise<HTMLElement> {
    const visit = screen.queryByRole('button', { name: "Visit Ostler's store" });
    if (visit !== null) await user.click(visit);
    const group = await screen.findByRole('group', { name: 'Shopping for' });
    await user.click(within(group).getByRole('button', { name: new RegExp(`^${name},`) }));
    const carries = screen.getByText(`${name} carries`).parentElement;
    if (carries === null) throw new Error('No purse row.');
    return carries;
  }

  it('shows for the members a player plays, never for another player’s members', async () => {
    const { user } = setup(overloadedTown());
    const brenna = await shopFor(user, 'Brenna');
    expect(within(brenna).getByRole('button', { name: "Exchange Brenna's coins" })).toBeInTheDocument();
    const wren = await shopFor(user, 'Wren');
    expect(within(wren).getByRole('button', { name: "Exchange Wren's coins" })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Osric,/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: "Exchange Osric's coins" })).not.toBeInTheDocument();
  });

  it('shows on every living member for a referee, and on none who is dead', async () => {
    const snapshot = overloadedTown('referee');
    const tamsin = snapshot.game?.view.party[3];
    if (!tamsin) throw new Error('No member.');
    Object.assign(tamsin, { current_hp: 0, conditions: ['dead'] });
    const { user } = setup(snapshot);
    const osric = await shopFor(user, 'Osric');
    expect(within(osric).getByRole('button', { name: "Exchange Osric's coins" })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Tamsin,/ }));
    expect(screen.queryByRole('button', { name: "Exchange Tamsin's coins" })).not.toBeInTheDocument();
  });

  it('is disabled with the reason when the purse is empty', async () => {
    const snapshot = overloadedTown();
    givePurse(snapshot, 'Wren', {});
    const { user } = setup(snapshot);
    const wren = await shopFor(user, 'Wren');
    const button = within(wren).getByRole('button', { name: "Exchange Wren's coins" });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAccessibleDescription('Wren has no coins.');
  });

  it('is gone from the generated "Other town actions" form', async () => {
    const { user } = setup(overloadedTown());
    await user.click(screen.getByRole('button', { name: 'Visit The Smoked Eel' }));
    expect(screen.queryByText('Exchange coins')).not.toBeInTheDocument();
  });
});

describe('the exchange dialog', () => {
  async function open(snapshot = overloadedTown()) {
    const rendered = setup(snapshot);
    await rendered.user.click(screen.getByRole('button', { name: "Visit Ostler's store" }));
    await rendered.user.click(await screen.findByRole('button', { name: "Exchange Brenna's coins" }));
    const dialog = await screen.findByRole('dialog', { name: "Exchange Brenna's coins" });
    return { ...rendered, dialog: within(dialog) };
  }

  it('starts with the whole purse chosen, into the fewest coins', async () => {
    const { api, user, dialog, game, store } = await open();
    expect(dialog.getByRole('spinbutton', { name: /^Gold \(1,922\)/ })).toHaveValue('1922');
    expect(dialog.getByRole('spinbutton', { name: /^Silver \(887\)/ })).toHaveValue('887');
    expect(dialog.getByRole('combobox', { name: 'Into' })).toHaveTextContent('Fewest coins');
    api.sendCommand.mockResolvedValue(accepted(game, [exchanged({ gp: 1922, sp: 887 }, { pp: 398 })]));
    await user.click(dialog.getByRole('button', { name: 'Exchange' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        store.getState().tableId,
        {
          command_type: 'exchange_coins',
          character_id: 'character-0001',
          coins: { gp: 1922, sp: 887 },
          into: 'fewest',
        },
        game.revision,
      ),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('spins only for its own exchange, not for another command in flight', async () => {
    const { dialog, store } = await open();
    act(() => store.setState({ pendingCommand: 'sell_treasure' }));
    expect(dialog.getByRole('button', { name: 'Exchange' })).not.toHaveAttribute('aria-busy');
    act(() => store.setState({ pendingCommand: 'exchange_coins' }));
    expect(dialog.getByRole('button', { name: 'Exchange' })).toHaveAttribute('aria-busy', 'true');
  });

  it('never sends an exchange with no coins', async () => {
    const { api, user, dialog } = await open();
    await user.clear(dialog.getByRole('spinbutton', { name: /^Gold/ }));
    await user.clear(dialog.getByRole('spinbutton', { name: /^Silver/ }));
    // A typed value commits when the field loses focus.
    await user.tab();
    const button = dialog.getByRole('button', { name: 'Exchange' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAccessibleDescription('Choose at least one coin to exchange.');
    await user.click(button);
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('offers the exact amount after an inexact refusal for one coin, and sends it', async () => {
    const { api, user, dialog, game, store } = await open();
    await user.clear(dialog.getByRole('spinbutton', { name: /^Silver/ }));
    await user.clear(dialog.getByRole('spinbutton', { name: /^Gold/ }));
    await user.type(dialog.getByRole('spinbutton', { name: /^Gold/ }), '13');
    await user.click(dialog.getByRole('combobox', { name: 'Into' }));
    await user.click(await screen.findByRole('option', { name: 'Platinum' }));
    api.sendCommand.mockResolvedValueOnce(
      refused(game, 'town.exchange.inexact', {
        character: 'character-0001',
        into: 'pp',
        remainder_cp: 300,
        coin: 'gp',
        exact_amount: 10,
      }),
    );
    await user.click(dialog.getByRole('button', { name: 'Exchange' }));
    expect(
      await dialog.findByText("13 gp doesn't make a whole number of platinum pieces. 10 gp does."),
    ).toBeInTheDocument();
    expect(dialog.getByText("Couldn't exchange coins")).toBeInTheDocument();
    // The player's choices stay.
    expect(dialog.getByRole('spinbutton', { name: /^Gold/ })).toHaveValue('13');
    api.sendCommand.mockResolvedValueOnce(accepted(game, [exchanged({ gp: 10 }, { pp: 2 })]));
    await user.click(dialog.getByRole('button', { name: 'Exchange 10 gp' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenLastCalledWith(
        store.getState().tableId,
        { command_type: 'exchange_coins', character_id: 'character-0001', coins: { gp: 10 }, into: 'pp' },
        game.revision,
      ),
    );
  });

  it('says a coin is worth less than one of the target, with no button', async () => {
    const { api, user, dialog, game } = await open();
    await user.clear(dialog.getByRole('spinbutton', { name: /^Silver/ }));
    await user.clear(dialog.getByRole('spinbutton', { name: /^Gold/ }));
    await user.type(dialog.getByRole('spinbutton', { name: /^Gold/ }), '4');
    await user.click(dialog.getByRole('combobox', { name: 'Into' }));
    await user.click(await screen.findByRole('option', { name: 'Platinum' }));
    api.sendCommand.mockResolvedValueOnce(
      refused(game, 'town.exchange.inexact', {
        character: 'character-0001',
        into: 'pp',
        remainder_cp: 400,
        coin: 'gp',
        exact_amount: 0,
      }),
    );
    await user.click(dialog.getByRole('button', { name: 'Exchange' }));
    expect(await dialog.findByText('4 gp is worth less than one platinum piece.')).toBeInTheDocument();
    expect(dialog.queryByRole('button', { name: /^Exchange \d/ })).not.toBeInTheDocument();
    expect(dialog.queryByRole('button', { name: 'Use fewest coins' })).not.toBeInTheDocument();
  });

  it('states the leftover for several coins, and Use fewest coins only changes Into', async () => {
    const { api, user, dialog, game } = await open();
    await user.click(dialog.getByRole('combobox', { name: 'Into' }));
    await user.click(await screen.findByRole('option', { name: 'Platinum' }));
    api.sendCommand.mockResolvedValueOnce(
      refused(game, 'town.exchange.inexact', { character: 'character-0001', into: 'pp', remainder_cp: 170 }),
    );
    await user.click(dialog.getByRole('button', { name: 'Exchange' }));
    expect(
      await dialog.findByText(
        "These coins don't make a whole number of platinum pieces. 170 cp would be left over.",
      ),
    ).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Use fewest coins' }));
    expect(dialog.getByRole('combobox', { name: 'Into' })).toHaveTextContent('Fewest coins');
    expect(dialog.queryByText(/left over/)).not.toBeInTheDocument();
    expect(api.sendCommand).toHaveBeenCalledTimes(1);
  });

  it('blocks exchanging the only metal chosen into itself', async () => {
    const { user, dialog } = await open();
    await user.clear(dialog.getByRole('spinbutton', { name: /^Silver/ }));
    await user.click(dialog.getByRole('combobox', { name: 'Into' }));
    await user.click(await screen.findByRole('option', { name: 'Gold' }));
    const button = dialog.getByRole('button', { name: 'Exchange' });
    expect(button).toHaveAccessibleDescription('These coins are already gold pieces.');
  });

  it.each([
    ['items.coins.insufficient', { character: 'character-0001', coin: 'gp' }, /^Brenna doesn't have enough/],
    [
      'session.command.member_incapacitated',
      { character: 'character-0001' },
      /^Brenna can't act right now\./,
    ],
  ])('shows the engine’s refusal %s with the member’s name, never an ID', async (code, params, sentence) => {
    const { api, user, dialog, game } = await open();
    api.sendCommand.mockResolvedValueOnce(refused(game, code, params));
    await user.click(dialog.getByRole('button', { name: 'Exchange' }));
    const banner = await dialog.findByText(sentence);
    expect(banner).toBeInTheDocument();
    expect(screen.getByRole('dialog')).not.toHaveTextContent(/character-\d/);
  });
});

describe('the warning before a sale', () => {
  async function treasure(snapshot: Snapshot) {
    const rendered = setup(snapshot);
    await rendered.user.click(screen.getByRole('button', { name: 'Visit Widow Marl, moneychanger' }));
    await screen.findByRole('complementary', { name: 'Sale' });
    return rendered;
  }

  /** Brenna carries 49 coins and a ring worth 2,000 gp that weighs 10. Wren carries a pearl. */
  function sale(): Snapshot {
    const snapshot = fixtureSnapshot('town', 'player');
    giveLoad(snapshot, 'Brenna', { carried: 49 });
    giveLoad(snapshot, 'Wren', { carried: 100 });
    giveValuables(snapshot, 'Brenna', [
      { id: 'valuable-0001', kind: 'jewellery', name: 'Gold ring', value: 2000, weight: 10 },
    ]);
    giveValuables(snapshot, 'Wren', [
      { id: 'valuable-0002', kind: 'gem', name: 'River pearl', value: 100, weight: 1 },
    ]);
    return snapshot;
  }

  it('names the member under the row that sells the piece', async () => {
    const { user } = await treasure(sale());
    const summary = within(screen.getByRole('complementary', { name: 'Sale' }));
    // Nothing is selected, so only the Everything row can warn.
    expect(summary.getAllByText('Brenna could carry too much to move after this sale.')).toHaveLength(1);
    await user.click(screen.getByRole('checkbox', { name: 'Gold ring' }));
    expect(summary.getAllByText('Brenna could carry too much to move after this sale.')).toHaveLength(2);
  });

  it('warns about the other member only when the selection leaves one under the limit', async () => {
    const { user } = await treasure(sale());
    await user.click(screen.getByRole('checkbox', { name: 'River pearl' }));
    const summary = within(screen.getByRole('complementary', { name: 'Sale' }));
    // The pearl keeps Wren far under the limit, so only the Everything row warns, and only about Brenna.
    expect(summary.getAllByText(/could carry too much/)).toHaveLength(1);
  });

  it('shows no line and no hint when everyone stays under the limit', async () => {
    const snapshot = sale();
    giveValuables(snapshot, 'Brenna', [
      { id: 'valuable-0001', kind: 'jewellery', name: 'Gold ring', value: 100, weight: 10 },
    ]);
    await treasure(snapshot);
    expect(screen.queryByText(/could carry too much/)).not.toBeInTheDocument();
  });

  it('never names a member who is already overloaded', async () => {
    const snapshot = sale();
    giveLoad(snapshot, 'Brenna', { carried: 1700, rate: 0 });
    await treasure(snapshot);
    expect(screen.queryByText(/could carry too much/)).not.toBeInTheDocument();
  });

  it('shows nothing for a view with no encumbrance', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    giveValuables(snapshot, 'Brenna', [
      { id: 'valuable-0001', kind: 'jewellery', name: 'Gold ring', value: 5000, weight: 10 },
    ]);
    await treasure(snapshot);
    expect(screen.queryByText(/could carry too much/)).not.toBeInTheDocument();
  });

  it('keeps both sale buttons as they were', async () => {
    await treasure(sale());
    const summary = within(screen.getByRole('complementary', { name: 'Sale' }));
    expect(summary.getByRole('button', { name: 'Sell everything' })).toBeEnabled();
    expect(summary.getByRole('button', { name: 'Sell selected' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('shows the notice under the sold banner once the sale leaves the party unable to move', async () => {
    const snapshot = sale();
    const { api, user, game } = await treasure(snapshot);
    const after = accepted(game);
    const brenna = after.game.view.party[0];
    if (!brenna) throw new Error('No member.');
    brenna.movement_rate_feet = 0;
    giveLoad({ ...snapshot, game: after.game }, 'Brenna', { carried: 2039, rate: 0 });
    api.sendCommand.mockResolvedValue(after);
    await user.click(screen.getByRole('button', { name: 'Sell everything' }));
    expect(await screen.findByText('Treasure sold')).toBeInTheDocument();
    expect(screen.getByText("The party can't move")).toBeInTheDocument();
  });
});
