import type { GameEvent } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { ShortcutLayer, useRegisteredShortcuts } from '@/app';
import { beforeEach, describe, expect, it } from 'vitest';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { osrlibDefaultRuleset, type GameState } from '@bxvtt/shared/protocol';
import { useGameMode } from '@/app';
import { resetDungeonCache, useSquareOnArrival } from './hooks';
import {
  addRetainer,
  accepted,
  givePurse,
  giveValuables,
  makeCaster,
  partyWithPackItem,
  refused,
  stubCatalog,
} from './testKit';
import { useTableUi } from '@/app';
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

function event(fields: Record<string, unknown>): GameEvent {
  return { visibility: 'player', ...fields } as unknown as GameEvent;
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

/** An API with the town's catalog and adventure. */
function stubbed() {
  const api = createFakeApi();
  stubCatalog(api, ADVENTURES);
  return api;
}

function setup(snapshot: Snapshot = fixtureSnapshot('town', 'player')) {
  const api = createFakeApi();
  stubCatalog(api, ADVENTURES);
  return { ...renderWithTable(<Town />, { snapshot, api }), api, snapshot };
}

/** The Town services card: the panel that holds its title. */
function servicesCard(): HTMLElement {
  const card = screen.getByText('Town services').closest('section');
  if (!card) throw new Error('No services card.');
  return card;
}

/** The accessible names of the fixture town's **Visit** buttons, by the page each opens. */
const VISIT = {
  outfitter: "Visit Ostler's store",
  temple: 'Visit Temple of the Lantern',
  treasure: 'Visit Widow Marl, moneychanger',
  rest: 'Visit The Smoked Eel',
} as const;

/** The accessible names of the **Visit** buttons on the square, in order. */
function visitNames(): string[] {
  return screen
    .queryAllByRole('button', { name: /^Visit / })
    .map((button) => button.getAttribute('aria-label') ?? '');
}

/** Lists the town's shortcuts by label, as the shortcut help does. */
function TownShortcutList() {
  const shortcuts = useRegisteredShortcuts().filter((shortcut) => shortcut.group === 'Town');
  return (
    <ul aria-label="Town shortcuts">
      {shortcuts.map((shortcut) => (
        <li key={shortcut.id}>{shortcut.label}</li>
      ))}
    </ul>
  );
}

beforeEach(() => {
  useTownUi.getState().reset();
  resetDungeonCache();
});

describe('the town square', () => {
  it('leaves the game clock to the top bar', () => {
    setup();
    expect(screen.queryByText(/^Day \d+, \d\d:\d\d$/)).not.toBeInTheDocument();
  });

  it('shows the town and what it offers in one column, and nothing that another part of the screen has', () => {
    setup();
    expect(screen.getByRole('heading', { name: "Ostler's store" })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set out' })).toBeInTheDocument();
    for (const name of ['Quests and journal', 'Recently in town', 'Leave town'])
      expect(screen.queryByRole('heading', { name })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Party purses' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  });

  it('gives each line of the text a card with a Visit button named after the place', async () => {
    const { user } = setup();
    const card = servicesCard();
    expect(within(card).queryByText(/places$/)).not.toBeInTheDocument();
    expect(visitNames()).toEqual([VISIT.outfitter, VISIT.temple, VISIT.treasure, VISIT.rest]);
    expect(within(card).getByRole('button', { name: VISIT.outfitter })).toHaveTextContent('Visit');
    // The page is headed by the card's name and takes focus. Its Town square button returns focus to the card.
    await user.click(within(card).getByRole('button', { name: VISIT.rest }));
    expect(screen.getByRole('heading', { level: 2, name: 'The Smoked Eel' })).toHaveFocus();
    expect(screen.queryByRole('heading', { name: 'Town services' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to the town square' }));
    expect(screen.getByRole('button', { name: VISIT.rest })).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Back to the town square' })).not.toBeInTheDocument();
  });

  it('shows a card for each service the party can use when the text names no place', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    if (!snapshot.game) throw new Error('No game.');
    snapshot.game.view.town_services = [];
    const { user } = setup(snapshot);
    expect(visitNames()).toEqual([
      'Visit the outfitter',
      'Visit the temple',
      'Visit the treasure buyers',
      'Visit the inn',
    ]);
    const card = servicesCard();
    expect(within(card).getByRole('heading', { name: 'Inn' })).toBeInTheDocument();
    expect(within(card).getByText('Rest')).toBeInTheDocument();
    expect(within(card).getByText('Gold for gems and jewellery')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Visit the inn' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Inn' })).toHaveFocus();
  });

  it("offers every service the party can use when the town's text names only a smith", () => {
    const snapshot = fixtureSnapshot('town', 'player');
    if (!snapshot.game) throw new Error('No game.');
    snapshot.game.view.town_services = ["Hob Tanner's smithy and store: weapons, armour, and gear"];
    setup(snapshot);
    expect(visitNames()).toEqual([
      "Visit Hob Tanner's smithy and store",
      'Visit the temple',
      'Visit the treasure buyers',
      'Visit the inn',
    ]);
  });

  it('gives a shop that also buys gems a button for each, and focus goes back to the one that was used', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    if (!snapshot.game) throw new Error('No game.');
    snapshot.game.view.town_services = [
      "Pell's counter: rope, lamp oil, and other gear for sale, and the owner buys gems",
    ];
    const { user } = setup(snapshot);
    expect(visitNames()).toEqual(['Visit the temple', 'Visit the inn']);
    expect(screen.getByRole('button', { name: "Buy at Pell's counter" })).toHaveTextContent('Buy');
    await user.click(screen.getByRole('button', { name: "Sell at Pell's counter" }));
    expect(screen.getByRole('heading', { level: 2, name: "Pell's counter" })).toHaveFocus();
    expect(useTownUi.getState().section).toBe('treasure');
    await user.click(screen.getByRole('button', { name: 'Back to the town square' }));
    expect(screen.getByRole('button', { name: "Sell at Pell's counter" })).toHaveFocus();
  });

  it("keeps the card of a place it can't open with the reason, and gives a line about no place no card", () => {
    const snapshot = fixtureSnapshot('town', 'player');
    if (!snapshot.game) throw new Error('No game.');
    snapshot.game.view.town_services = [
      "Hob Tanner's smithy and store: weapons, armour, and gear",
      'Shrine of Saint Corvane: healing',
      'Guild hall',
    ];
    snapshot.game.view.town_healing_prices = {};
    setup(snapshot);
    const card = servicesCard();
    expect(within(card).queryByText('Guild hall')).not.toBeInTheDocument();
    expect(visitNames()).toEqual([
      "Visit Hob Tanner's smithy and store",
      'Visit Shrine of Saint Corvane',
      'Visit the treasure buyers',
      'Visit the inn',
    ]);
    const shrine = within(card).getByRole('button', { name: 'Visit Shrine of Saint Corvane' });
    expect(shrine).toHaveAttribute('aria-disabled', 'true');
    expect(shrine).toHaveAccessibleDescription('Hollin Ferry has no temple that offers healing.');
  });

  it("sets an author's sentences as text on the card and on the place's page, under the kind of place", async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    if (!snapshot.game) throw new Error('No game.');
    const loft = 'Rope and lamps hang from the beams. Ede sells gear at the hatch.';
    snapshot.game.view.town_services = [loft];
    const { user } = setup(snapshot);
    const card = servicesCard();
    expect(within(card).getByRole('heading', { name: 'Outfitter' })).toBeInTheDocument();
    expect(within(card).getByText(loft, { selector: 'p' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Visit the outfitter' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Outfitter' })).toHaveFocus();
    expect(screen.getByText(loft, { selector: 'p' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to the town square' }));
    expect(screen.getByRole('button', { name: 'Visit the outfitter' })).toHaveFocus();
  });

  it('gives two temples a card each, and each opens the temple under its own name', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    if (!snapshot.game) throw new Error('No game.');
    snapshot.game.view.town_services = ['Temple of the Lantern: healing', 'Shrine of the Shepherd: cures'];
    const { user } = setup(snapshot);
    expect(visitNames()).toEqual([
      'Visit Temple of the Lantern',
      'Visit Shrine of the Shepherd',
      'Visit the outfitter',
      'Visit the treasure buyers',
      'Visit the inn',
    ]);
    await user.click(screen.getByRole('button', { name: 'Visit Shrine of the Shepherd' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Shrine of the Shepherd' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Back to the town square' }));
    expect(screen.getByRole('button', { name: 'Visit Shrine of the Shepherd' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Visit Temple of the Lantern' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Temple of the Lantern' })).toHaveFocus();
  });

  it("heads a page with the town's own name when the stored card name belongs to another town", () => {
    useTownUi.getState().setSection('temple', 'Chapel of the Drowned', 1);
    setup();
    expect(screen.getByRole('heading', { level: 2, name: 'Temple of the Lantern' })).toBeInTheDocument();
  });

  it('leaves focus in the dock when a page closes and reopens because its service changed', async () => {
    const api = createFakeApi();
    stubCatalog(api, ADVENTURES);
    const snapshot = fixtureSnapshot('town', 'player');
    const { user, store } = renderWithTable(
      <>
        <TownStage />
        <button type="button">Send</button>
      </>,
      { snapshot, api },
    );
    const commands = store.getState().game?.commands ?? [];
    const setCommands = (next: typeof commands) =>
      act(() => {
        store.setState((state) => (state.game ? { game: { ...state.game, commands: next } } : {}));
      });
    await user.click(screen.getByRole('button', { name: VISIT.temple }));
    const send = screen.getByRole('button', { name: 'Send' });
    send.focus();
    setCommands(commands.filter((command) => command.command_type !== 'purchase_healing'));
    expect(screen.getByRole('heading', { name: 'Town services' })).toBeInTheDocument();
    expect(send).toHaveFocus();
    setCommands(commands);
    expect(screen.getByRole('heading', { level: 2, name: 'Temple of the Lantern' })).toBeInTheDocument();
    expect(send).toHaveFocus();
  });

  it('opens no page for a service whose command is not legal', () => {
    const snapshot = fixtureSnapshot('town', 'player');
    if (!snapshot.game) throw new Error('No game.');
    snapshot.game.commands = snapshot.game.commands.filter(
      (command) => command.command_type !== 'purchase_equipment' && command.command_type !== 'sell_treasure',
    );
    setup(snapshot);
    expect(screen.getByRole('button', { name: VISIT.temple })).toBeEnabled();
    for (const name of [VISIT.outfitter, VISIT.treasure]) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true');
    }
  });

  it('says who the caller is to someone who may not lead the party out', async () => {
    const snapshot = fixtureSnapshot('town', 'referee');
    if (!snapshot.game) throw new Error('No game.');
    // Ruth is the referee and may act, so look at the same table as a player who is not the caller.
    const player = fixtureSnapshot('town', 'player');
    if (!player.game) throw new Error('No game.');
    player.game.caller_user_id = snapshot.user.id;
    const settings = player.table.settings;
    player.table = { ...player.table, settings: { ...settings, caller_user_id: snapshot.user.id } };
    setup(player);
    const reason = 'Ruth is the caller.';
    const button = screen.getByRole('button', { name: 'Set out' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAccessibleDescription(reason);
  });
});

describe('leaving town', () => {
  it('names the dungeon, lists what the party might want, and sends enter_dungeon', async () => {
    const { api, user, store } = setup();
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    api.sendCommand.mockResolvedValue(accepted(game));
    await user.click(await screen.findByRole('button', { name: 'Set out' }));
    const dialog = await screen.findByRole('dialog', { name: "Set out for the priory on Corvane's Holm?" });
    expect(within(dialog).getByText('Tinder box')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Set out' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        store.getState().tableId,
        { command_type: 'enter_dungeon', dungeon_id: 'priory' },
        game.revision,
      ),
    );
  });

  it('with the hunger rule on, says who goes hungry and that everyone goes thirsty, and the leave list names the rows', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    const game = snapshot.game as GameState;
    game.view.party = partyWithPackItem(game, 'character-0001', {
      id: 'rations_standard',
      name: 'Rations',
      itemType: 'gear',
    });
    game.view.supplies = {
      light_burning_rounds: 0,
      light_permanent: false,
      light_reserve_rounds: 0,
      light_reserve_usable: false,
      torches: 0,
      oil_flasks: 0,
      lanterns: 0,
      rations: 3,
      rations_standard: 3,
      rations_iron: 0,
      food_days: 0,
      food_days_shared: 0,
      food_short_first_ids: ['character-0003'],
      waterskins: 0,
      water_short_ids: ['character-0001', 'character-0002', 'character-0003', 'character-0004'],
    };
    game.ruleset = { ...osrlibDefaultRuleset(), deprivation_penalties: true };
    const { user } = setup(snapshot);
    expect(screen.getByText('Osric goes hungry on the first day out of town.')).toBeInTheDocument();
    expect(screen.getByText(': too few')).toBeInTheDocument();
    expect(screen.getByText('Everyone goes thirsty on the first day out of town.')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Set out' }));
    const dialog = await screen.findByRole('dialog', { name: "Set out for the priory on Corvane's Holm?" });
    expect(within(dialog).getByText('Rations')).toBeInTheDocument();
    expect(within(dialog).getByText('Waterskin')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Go to the outfitter' }));
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 2, name: "Ostler's store" })).toHaveFocus(),
    );
  });

  it('with the hunger rule off, keeps the rations line and adds no waterskin line', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    const game = snapshot.game as GameState;
    game.view.party = partyWithPackItem(game, 'character-0001', {
      id: 'rations_standard',
      name: 'Rations',
      itemType: 'gear',
    });
    game.view.supplies = {
      light_burning_rounds: 0,
      light_permanent: false,
      light_reserve_rounds: 0,
      light_reserve_usable: false,
      torches: 0,
      oil_flasks: 0,
      lanterns: 0,
      rations: 1,
      rations_standard: 1,
      rations_iron: 0,
      food_days: 0,
      food_days_shared: 0,
      food_short_first_ids: ['character-0003'],
      waterskins: 0,
      water_short_ids: ['character-0003'],
    };
    game.ruleset = { ...osrlibDefaultRuleset(), deprivation_penalties: false };
    const { user } = setup(snapshot);
    expect(screen.getByText('Brenna carries rations.')).toBeInTheDocument();
    expect(screen.queryByText('Waterskin')).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Set out' }));
    const dialog = await screen.findByRole('dialog', { name: "Set out for the priory on Corvane's Holm?" });
    expect(within(dialog).queryByText(/Rations/)).toBeNull();
    expect(within(dialog).queryByText(/waterskin/)).toBeNull();
  });

  it('sets out for the dungeon that the reader picks in the dialog', async () => {
    const api = createFakeApi();
    stubCatalog(api, {
      items: [
        {
          ...ADVENTURES.items[0],
          info: {
            name: 'The Drowned Bell',
            dungeons: [
              { id: 'priory', name: "The priory on Corvane's Holm" },
              { id: 'barrow', name: 'The barrow' },
            ],
          },
        },
      ],
    });
    const { user, store } = renderWithTable(<Town />, {
      snapshot: fixtureSnapshot('town', 'player'),
      api,
    });
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    api.sendCommand.mockResolvedValue(accepted(game));
    await user.click(screen.getByRole('button', { name: 'Set out' }));
    await user.click(await screen.findByRole('radio', { name: 'The barrow' }));
    const dialog = screen.getByRole('dialog', { name: 'Set out for the barrow?' });
    await user.click(within(dialog).getByRole('button', { name: 'Set out' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        store.getState().tableId,
        { command_type: 'enter_dungeon', dungeon_id: 'barrow' },
        game.revision,
      ),
    );
  });

  it('opens on **Set out**, so G and Enter leave town', async () => {
    const { api, user, store } = renderWithTable(
      <>
        <ShortcutLayer />
        <Town />
      </>,
      { snapshot: fixtureSnapshot('town', 'player'), api: stubbed() },
    );
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    api.sendCommand.mockResolvedValue(accepted(game));
    await screen.findByRole('button', { name: 'Set out' });
    await user.keyboard('g');
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Set out' })).toHaveFocus());
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Set out' })).not.toHaveAttribute('aria-disabled'),
    );
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({
        command_type: 'enter_dungeon',
        dungeon_id: 'priory',
      }),
    );
  });

  it("shows bxapi's refusal inside the dialog", async () => {
    const { api, user, store } = setup();
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    api.sendCommand.mockResolvedValue(refused(game, 'session.command.wrong_mode', { mode: 'exploring' }));
    await user.click(await screen.findByRole('button', { name: 'Set out' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Set out' }));
    expect(await within(dialog).findByText("Can't set out")).toBeInTheDocument();
  });
});

describe('the outfitter', () => {
  it('shows every coin a shopper carries, because a price can be paid from any of them', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    for (const member of snapshot.game?.view.party ?? []) givePurse(snapshot, member.name, { pp: 22 });
    const { user } = setup(snapshot);
    await user.click(screen.getByRole('button', { name: VISIT.outfitter }));
    const shopping = await screen.findByRole('group', { name: 'Shopping for' });
    const [first] = within(shopping).getAllByRole('button');
    expect(first).toHaveTextContent('22 pp');
    expect(first).not.toHaveTextContent('0 gp');
  });

  it('buys several lots in one command and offers to equip a weapon', async () => {
    const { api, user, store } = setup();
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    await user.click(screen.getByRole('button', { name: VISIT.outfitter }));
    expect(await screen.findByRole('button', { name: 'Add Torches (6) to the cart' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add Torches (6) to the cart' }));
    await user.click(screen.getByRole('button', { name: 'Add one lot of torches' }));
    await user.click(screen.getByRole('button', { name: 'Add Sword to the cart' }));
    const cart = screen.getByRole('list', { name: 'Cart' });
    expect(within(cart).getByText('Comes as 12 torches')).toBeInTheDocument();
    expect(screen.getByText('12 gp')).toBeInTheDocument();

    api.sendCommand.mockResolvedValue(
      accepted(
        game,
        [
          event({
            event_type: 'item_acquired',
            code: 'exploration.item.acquired',
            character_id: 'character-0001',
            item_ids: ['sword', 'torch', 'torch'],
            coins_gp_value: 0,
            coins: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 },
            origin: 'purchase',
          }),
        ],
        {
          party: partyWithPackItem(game, 'character-0001', {
            id: 'sword',
            name: 'Sword',
            itemType: 'weapon',
          }),
        },
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Buy for Brenna' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        store.getState().tableId,
        {
          command_type: 'purchase_equipment',
          character_id: 'character-0001',
          item_ids: ['sword', 'torch', 'torch'],
        },
        game.revision,
      ),
    );
    expect(await screen.findByRole('region', { name: "Brenna's purchase" })).toBeInTheDocument();
    api.sendCommand.mockResolvedValue(
      refused(game, 'items.equip.weapon_not_allowed', { class: 'cleric', item: 'sword' }),
    );
    await user.click(screen.getByRole('button', { name: 'Wield Sword' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenLastCalledWith(
        store.getState().tableId,
        { command_type: 'equip_item', character_id: 'character-0001', item_id: 'sword' },
        game.revision + 1,
      ),
    );
    expect(await screen.findByText(/can't wield/i, { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText(/^Brenna buys /)).toBeInTheDocument();
    expect(useTownUi.getState().carts['character-0001']).toEqual({});
  });

  it('shows the refusal next to the cart and keeps the cart', async () => {
    const { api, user, store } = setup();
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    await user.click(screen.getByRole('button', { name: VISIT.outfitter }));
    await user.click(await screen.findByRole('button', { name: 'Add Leather to the cart' }));
    api.sendCommand.mockResolvedValue(refused(game, 'items.purchase.insufficient_funds', { cost_gp: 20 }));
    await user.click(screen.getByRole('button', { name: 'Buy for Brenna' }));
    expect(await screen.findByText("Brenna doesn't have 20 gp.")).toBeInTheDocument();
    expect(useTownUi.getState().carts['character-0001']).toEqual({ leather: 1 });
  });

  it('lets the employer give a retainer the coins that a purchase lacks, and goes back to the purchase', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    const hob = addRetainer(snapshot, 'Brenna', { id: 'character-0005', name: 'Hob' });
    const game = snapshot.game;
    const brenna = game?.view.party.find((member) => member.name === 'Brenna');
    if (!game || !brenna) throw new Error('No game.');
    const coins = (gp: number) => ({ pp: 0, gp, ep: 0, sp: 0, cp: 0 });
    Object.assign(hob.inventory, { purse: coins(0) });
    Object.assign(brenna.inventory, { purse: coins(12) });
    const api = createFakeApi();
    stubCatalog(api, ADVENTURES);
    const { user } = renderWithTable(<TownStage />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: VISIT.outfitter }));
    await user.click(screen.getByRole('button', { name: /^Hob, / }));
    await user.click(await screen.findByRole('button', { name: 'Add Leather to the cart' }));
    api.sendCommand.mockResolvedValue(refused(game, 'items.purchase.insufficient_funds', { cost_gp: 20 }));
    await user.click(screen.getByRole('button', { name: 'Buy for Hob' }));
    await user.click(await screen.findByRole('button', { name: 'Give coins' }));
    const dialog = screen.getByRole('dialog', { name: "Give from Brenna's pack" });
    // Brenna has less than the purchase costs, so the dialog starts with all of it.
    expect(within(dialog).getByRole('spinbutton', { name: /^Gold/ })).toHaveValue('12');
    const party = structuredClone(game.view.party);
    for (const member of party)
      if (member.id === hob.id) Object.assign(member.inventory, { purse: coins(12) });
    api.sendCommand.mockResolvedValue(accepted(game, [], { party }));
    await user.click(within(dialog).getByRole('button', { name: 'Give' }));
    expect(api.sendCommand.mock.calls.at(-1)?.[1]).toEqual({
      command_type: 'give_items',
      character_id: brenna.id,
      recipient_id: hob.id,
      item_ids: [],
      coins: { gp: 12 },
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByText("Hob doesn't have 20 gp.")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Buy for Hob' })).toHaveFocus());
  });

  it('copies one cart to the other members the viewer shops for, and shops for each in turn', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: VISIT.outfitter }));
    await user.click(await screen.findByRole('button', { name: 'Add Rope (50’) to the cart' }));
    await user.click(screen.getByRole('button', { name: 'Copy to your other characters' }));
    expect(useTownUi.getState().carts['character-0002']).toEqual({ rope: 1 });
    expect(screen.getByRole('button', { name: 'Buy all carts (2)' })).toBeInTheDocument();
  });

  it('keeps each cart while the viewer visits another part of town', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: VISIT.outfitter }));
    await user.click(await screen.findByRole('button', { name: 'Add Rope (50’) to the cart' }));
    await user.click(screen.getByRole('button', { name: 'Back to the town square' }));
    await user.click(screen.getByRole('button', { name: VISIT.temple }));
    await user.click(screen.getByRole('button', { name: 'Back to the town square' }));
    await user.click(screen.getByRole('button', { name: VISIT.outfitter }));
    expect(await screen.findByRole('list', { name: 'Cart' })).toHaveTextContent('Rope (50’)');
  });

  it('buys every cart in turn and names the member whose purchase was refused', async () => {
    const snapshot = fixtureSnapshot('town', 'referee');
    const { api, user, store } = setup(snapshot);
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    api.sendCommand
      .mockResolvedValueOnce(accepted(game))
      .mockResolvedValueOnce(refused(game, 'items.purchase.insufficient_funds', { cost_gp: 20 }));
    await user.click(screen.getByRole('button', { name: VISIT.outfitter }));
    await user.click(await screen.findByRole('button', { name: 'Add Rope (50’) to the cart' }));
    await user.click(screen.getByRole('button', { name: 'Copy to your other characters' }));
    await user.click(screen.getByRole('button', { name: /^Buy all carts/ }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(4), { timeout: 3000 });
    const ids = api.sendCommand.mock.calls.map((call) => (call[1] as { character_id?: string }).character_id);
    expect(ids).toEqual(['character-0001', 'character-0002', 'character-0003', 'character-0004']);
  });

  it('copies a cart only to members who can shop, and says who it skipped', async () => {
    const snapshot = fixtureSnapshot('town', 'referee');
    const osric = snapshot.game?.view.party.find((member) => member.name === 'Osric');
    if (!osric) throw new Error('No Osric.');
    osric.conditions = ['dead'];
    osric.current_hp = 0;
    const { user } = setup(snapshot);
    await user.click(screen.getByRole('button', { name: VISIT.outfitter }));
    await user.click(await screen.findByRole('button', { name: 'Add Rope (50’) to the cart' }));
    await user.click(screen.getByRole('button', { name: 'Copy to your other characters' }));
    expect(screen.getByText('Skips Osric, who is dead.')).toBeInTheDocument();
    expect(useTownUi.getState().carts['character-0003']).toBeUndefined();
    expect(useTownUi.getState().carts['character-0004']).toEqual({ rope: 1 });
  });

  it('opens on the first member who can shop, with a dead member off and the reason', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    const brenna = snapshot.game?.view.party.find((member) => member.name === 'Brenna');
    if (!brenna) throw new Error('No Brenna.');
    Object.assign(brenna, { conditions: ['dead'], current_hp: 0 });
    // The store keeps the choice from before the member died.
    useTownUi.getState().setBuyerId(brenna.id);
    const { user } = setup(snapshot);
    await user.click(screen.getByRole('button', { name: VISIT.outfitter }));
    const group = await screen.findByRole('group', { name: 'Shopping for' });
    const dead = within(group).getByRole('button', { name: /^Brenna,/ });
    expect(dead).toHaveAttribute('aria-disabled', 'true');
    expect(dead).toHaveAccessibleDescription('Brenna is dead.');
    expect(within(group).getByRole('button', { name: /^Wren,/ })).toHaveAttribute('aria-pressed', 'true');
    await user.click(dead);
    expect(screen.getByRole('button', { name: 'Buy for Wren' })).toBeInTheDocument();
  });

  it('drops a refusal when the viewer shops for someone else, and when a later purchase goes through', async () => {
    const { api, user, store } = setup();
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    const bought = (id: string) =>
      event({
        event_type: 'items_purchased',
        code: 'items.purchase.bought',
        character_id: id,
        item_ids: ['rope'],
      });
    await user.click(screen.getByRole('button', { name: VISIT.outfitter }));
    await user.click(await screen.findByRole('button', { name: 'Add Rope (50’) to the cart' }));
    api.sendCommand.mockResolvedValue(refused(game, 'items.purchase.insufficient_funds', { cost_gp: 1 }));
    await user.click(screen.getByRole('button', { name: 'Buy for Brenna' }));
    expect(await screen.findByText("Brenna doesn't have 1 gp.")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Wren,/ }));
    expect(screen.queryByText("Brenna doesn't have 1 gp.")).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Add Rope (50’) to the cart' }));
    api.sendCommand.mockResolvedValue(accepted(game, [bought('character-0002')]));
    await user.click(screen.getByRole('button', { name: 'Buy for Wren' }));
    const receipt = await screen.findByRole('region', { name: "Wren's purchase" });
    expect(within(receipt).queryByRole('heading')).not.toBeInTheDocument();
    expect(screen.queryByText(/doesn't have/)).not.toBeInTheDocument();
    // A refusal for the same person takes the receipt with it.
    await user.click(await screen.findByRole('button', { name: 'Add Rope (50’) to the cart' }));
    api.sendCommand.mockResolvedValue(
      refused(store.getState().game ?? game, 'items.purchase.insufficient_funds', { cost_gp: 1 }),
    );
    await user.click(screen.getByRole('button', { name: 'Buy for Wren' }));
    expect(await screen.findByText("Wren doesn't have 1 gp.")).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: "Wren's purchase" })).not.toBeInTheDocument();
  });

  it('keeps focus on the item as it goes into the cart and comes out again', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: VISIT.outfitter }));
    await user.click(await screen.findByRole('button', { name: 'Add Sword to the cart' }));
    expect(screen.getByRole('button', { name: 'Add one sword' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Remove one sword' }));
    expect(screen.getByRole('button', { name: 'Add Sword to the cart' })).toHaveFocus();
  });

  it("offers only the viewer's own members as buyers", async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: VISIT.outfitter }));
    const group = await screen.findByRole('group', { name: 'Shopping for' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual([expect.stringContaining('Brenna'), expect.stringContaining('Wren')]);
  });

  it('filters by search and type', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: VISIT.outfitter }));
    await screen.findByRole('button', { name: 'Add Sword to the cart' });
    expect(screen.getByRole('button', { name: /^Sword, 1d8, melee, show details$/ })).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: 'Search equipment' }), 'rope');
    expect(screen.queryByRole('button', { name: 'Add Sword to the cart' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add Rope (50’) to the cart' })).toBeInTheDocument();
  });
});

describe('the temple', () => {
  function hurtParty(snapshot: Snapshot) {
    const party = snapshot.game?.view.party ?? [];
    const [, wren, osric] = party;
    if (!wren || !osric) throw new Error('The fixture party changed.');
    wren.current_hp = 1;
    osric.conditions = ['dead'];
    osric.current_hp = 0;
  }

  it('lists the members in marching order, and prices from the town', async () => {
    const snapshot = fixtureSnapshot('town', 'referee');
    hurtParty(snapshot);
    const { user } = setup(snapshot);
    await user.click(screen.getByRole('button', { name: VISIT.temple }));
    const group = await screen.findByRole('group', { name: 'Patient' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((button) => button.textContent?.slice(0, 5)),
    ).toEqual(['Brenn', 'Wren ', 'Osric', 'Tamsi']);
    expect(screen.getByText('20 gp')).toBeInTheDocument();
    expect(screen.getByText('1,000 gp')).toBeInTheDocument();
  });

  it('sends the service for the chosen patient and explains who pays', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    hurtParty(snapshot);
    const { api, user, store } = setup(snapshot);
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    await user.click(screen.getByRole('button', { name: VISIT.temple }));
    api.sendCommand.mockResolvedValue(
      accepted(game, [
        event({
          event_type: 'healing_purchased',
          code: 'town.healing.purchased',
          character_id: 'character-0002',
          service: 'cure_light_wounds',
          cost_gp: 20,
          payers: ['character-0002'],
          payments_gp: [20],
        }),
      ]),
    );
    expect(screen.getByText(/The whole party shares temple fees/)).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: /^Wren/ }));
    await user.click(screen.getByRole('button', { name: 'Buy cure light wounds for Wren' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        store.getState().tableId,
        { command_type: 'purchase_healing', character_id: 'character-0002', service: 'cure_light_wounds' },
        game.revision,
      ),
    );
    expect(
      await screen.findByText('Wren buys cure light wounds at the temple for 20 gp.'),
    ).toBeInTheDocument();
  });

  it("disables a service for a member the viewer can't act for, with the reason", async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    hurtParty(snapshot);
    const { user } = setup(snapshot);
    await user.click(screen.getByRole('button', { name: VISIT.temple }));
    await user.click(await screen.findByRole('button', { name: /^Osric/ }));
    const button = screen.getByRole('button', { name: 'Buy raise dead for Osric' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAccessibleDescription('Ruth plays Osric.');
    // Each button gives the reason, so no paragraph under the services repeats it.
    expect(screen.queryByText('Ruth plays Osric.', { selector: 'p' })).not.toBeInTheDocument();
  });
});

describe('the treasure buyers', () => {
  it('sells the selected pieces with their instance IDs', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    giveValuables(snapshot, 'Brenna', [
      { id: 'valuable-0001', kind: 'gem', name: 'A river pearl', value: 100 },
      { id: 'valuable-0002', kind: 'jewellery', name: "The abbot's seal ring", value: 900 },
    ]);
    const { api, user, store } = setup(snapshot);
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    await user.click(screen.getByRole('button', { name: VISIT.treasure }));
    expect(await screen.findByText('Widow Marl, moneychanger')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: "The abbot's seal ring" }));
    expect(screen.getByText('1 for 900 gp')).toBeInTheDocument();
    expect(screen.getByText('2 for 1,000 gp')).toBeInTheDocument();
    api.sendCommand.mockResolvedValue(
      accepted(game, [
        event({
          event_type: 'treasure_sold',
          code: 'town.treasure.sold',
          character_id: 'character-0001',
          instance_ids: ['valuable-0002'],
          gp_value: 900,
        }),
      ]),
    );
    await user.click(screen.getByRole('button', { name: 'Sell selected' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        store.getState().tableId,
        { command_type: 'sell_treasure', item_ids: ['valuable-0002'] },
        game.revision,
      ),
    );
    expect(await screen.findByText('Brenna sells a valuable for 900 gp.')).toBeInTheDocument();
  });

  it('says so when nobody carries treasure', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: VISIT.treasure }));
    expect(await screen.findByText('No gems or jewellery to sell')).toBeInTheDocument();
  });
});

describe('rest and preparation', () => {
  it('sends the chosen rest and says what it did while the story is out of sight', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    if (!snapshot.game) throw new Error('No game.');
    snapshot.game.view.hour = 8;
    const { api, user, store } = setup(snapshot);
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    api.rules.mockImplementation(async () => {
      throw new Error('not stubbed');
    });
    await user.click(screen.getByRole('button', { name: VISIT.rest }));
    api.sendCommand.mockResolvedValue(
      accepted(game, [event({ event_type: 'rested', code: 'exploration.rest.rested', kind: 'night' })], {
        clock_rounds: 2880,
        hour: 16,
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Rest for a night' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        store.getState().tableId,
        { command_type: 'rest', kind: 'night' },
        game.revision,
      ),
    );
    // The story is out of sight here, so a notice says it.
    expect((await screen.findAllByText(/The party rests/)).length).toBeGreaterThan(0);
  });

  it('names each rest by what it is for, without a length that bxapi does not state', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: VISIT.rest }));
    expect(await screen.findByText('Spell casters can prepare spells.')).toBeInTheDocument();
    expect(
      screen.getByText('Spell casters can prepare spells. The party recovers hit points.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/of game time$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/six turns|10 minutes\./)).not.toBeInTheDocument();
  });

  it('offers no spells to a 1st-level cleric, whose spell levels have no slots yet', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: VISIT.rest }));
    expect(await screen.findByRole('button', { name: 'Open sheet for Osric' })).toBeInTheDocument();
    expect(screen.queryByText(/none memorized/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Open spells/ })).not.toBeInTheDocument();
  });

  it('opens the character sheet from the party list', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: VISIT.rest }));
    await user.click(screen.getByRole('button', { name: 'Open sheet for Wren' }));
    const { useTableUi } = await import('@/app');
    expect(useTableUi.getState().sheetMemberId).toBe('character-0002');
  });
});

describe('the rest panel caster line', () => {
  it('writes the level and class as the sheet does', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    makeCaster(snapshot, 'Tamsin', 'magic_user', { book: 1, className: 'Magic-User' });
    const { user } = setup(snapshot);
    await user.click(screen.getByRole('button', { name: VISIT.rest }));
    expect(
      await screen.findByText('Level 1 Magic-User, 1 in spell book, none memorized'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open spells for Tamsin' }));
    const { useTableUi } = await import('@/app');
    expect(useTableUi.getState().sheetTab).toBe('spells');
  });
});

describe('shortcuts', () => {
  it('opens a page with its key and ignores a key for a service that is not legal', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    if (!snapshot.game) throw new Error('No game.');
    snapshot.game.commands = snapshot.game.commands.filter(
      (command) => command.command_type !== 'purchase_healing',
    );
    const api = createFakeApi();
    stubCatalog(api, ADVENTURES);
    const { user } = renderWithTable(
      <>
        <ShortcutLayer />
        <TownStage />
        <TownShortcutList />
      </>,
      { snapshot, api },
    );
    expect(within(screen.getByRole('list', { name: 'Town shortcuts' })).getAllByRole('listitem')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ textContent: 'Visit the store' }),
        expect.objectContaining({ textContent: 'Visit the moneychanger' }),
        expect.objectContaining({ textContent: 'Visit the inn' }),
      ]),
    );
    await user.keyboard('t');
    expect(screen.getByRole('heading', { name: 'Town services' })).toBeInTheDocument();
    // A shortcut opens the page under the name the town's text gives the place.
    await user.keyboard('m');
    expect(screen.getByRole('heading', { level: 2, name: 'Widow Marl, moneychanger' })).toHaveFocus();
    await user.keyboard('{Shift>}r{/Shift}');
    expect(screen.getByRole('heading', { level: 2, name: 'The Smoked Eel' })).toHaveFocus();
    // No card opened the page, so focus returns to the Town services heading.
    await user.click(screen.getByRole('button', { name: 'Back to the town square' }));
    expect(screen.getByRole('heading', { name: 'Town services' })).toHaveFocus();
    await user.keyboard('o');
    expect(screen.getByRole('heading', { level: 2, name: "Ostler's store" })).toHaveFocus();
    await user.keyboard('g');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});

describe('spells to prepare', () => {
  const REST = "Tamsin needs a night's rest before preparing spells.";

  function withMage() {
    const snapshot = fixtureSnapshot('town', 'player');
    makeCaster(snapshot, 'Tamsin', 'magic_user', { book: 1 });
    return snapshot;
  }

  it('warns on the town square with a button that rests for a night', async () => {
    const snapshot = withMage();
    const { api, user, store } = setup(snapshot);
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    expect(await screen.findAllByText('Spells to prepare')).toHaveLength(1);
    // The banner is the one place that says it.
    expect(screen.getAllByText(REST)).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Rest for a night' })).toHaveLength(1);
    expect(screen.queryByText('Ready')).not.toBeInTheDocument();
    api.sendCommand.mockResolvedValue(accepted(game));
    await user.click(screen.getAllByRole('button', { name: 'Rest for a night' })[0] as HTMLElement);
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        store.getState().tableId,
        { command_type: 'rest', kind: 'night' },
        game.revision,
      ),
    );
  });

  it('changes to "can prepare" once the view says so, and opens the Spells tab', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    // Sam plays Wren.
    makeCaster(snapshot, 'Wren', 'magic_user', { book: 1, slept: true });
    const { user } = setup(snapshot);
    expect((await screen.findAllByText('Wren can prepare spells.')).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole('button', { name: 'Rest for a night' })).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: "Open Wren's spells" })[0] as HTMLElement);
    expect(useTableUi.getState().sheetMemberId).toBe('character-0002');
    expect(useTableUi.getState().sheetTab).toBe('spells');
  });

  it("names another player's caster as a reminder, without a button for spells only they can prepare", async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    // Ruth plays Tamsin, so Sam reads the reminder and gets no button for her spells.
    makeCaster(snapshot, 'Tamsin', 'magic_user', { book: 1, slept: true });
    setup(snapshot);
    expect((await screen.findAllByText('Tamsin can prepare spells.')).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole('button', { name: "Open Tamsin's spells" })).not.toBeInTheDocument();
  });

  it('offers a referee a button for every caster', async () => {
    const snapshot = fixtureSnapshot('town', 'referee');
    makeCaster(snapshot, 'Wren', 'magic_user', { book: 1, slept: true });
    setup(snapshot);
    expect(
      (await screen.findAllByRole('button', { name: "Open Wren's spells" })).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('lists it with the other advice in the set-out dialog', async () => {
    const { user } = setup(withMage());
    await screen.findAllByText(REST);
    await user.click(screen.getAllByRole('button', { name: 'Set out' })[0] as HTMLElement);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(REST)).toBeInTheDocument();
    expect(within(dialog).getByText('Tinder box')).toBeInTheDocument();
  });

  it('says nothing about a new first-level cleric', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    makeCaster(snapshot, 'Tamsin', 'cleric');
    setup(snapshot);
    await screen.findByRole('heading', { name: 'Ready for the dungeon?' });
    expect(screen.queryByText('Spells to prepare')).not.toBeInTheDocument();
    expect(screen.queryByText(/before preparing spells/)).not.toBeInTheDocument();
  });
});

describe('the temple and what the party can pay', () => {
  /** The service buttons for Brenna, who the fixture's referee treats first. */
  const buy = (service: string) => screen.getByRole('button', { name: `Buy ${service} for Brenna` });

  it('disables a service that costs more than the party can pay, and keeps the rest and a free one enabled', async () => {
    const snapshot = fixtureSnapshot('town', 'referee');
    const view = snapshot.game?.view;
    if (!view) throw new Error('No view.');
    view.town_healing_prices = { ...view.town_healing_prices, cure_disease: 0 };
    view.town_healing_funds_gp = 150;
    const { api, user } = setup(snapshot);
    await user.click(screen.getByRole('button', { name: VISIT.temple }));
    const dear = buy('raise dead');
    expect(dear).toHaveAttribute('aria-disabled', 'true');
    expect(dear).toHaveAccessibleDescription('The party has 150 gp.');
    await user.click(dear);
    expect(api.sendCommand).not.toHaveBeenCalled();
    // The reason is the one place that says it, so no sentence repeats it under the service.
    expect(screen.queryByText(/The party has 150 gp/, { selector: 'p' })).not.toBeInTheDocument();
    expect(buy('neutralize poison')).not.toHaveAttribute('aria-disabled');
    const free = buy('cure disease');
    expect(free).not.toHaveAttribute('aria-disabled');
    expect(screen.getByText('Free')).toBeInTheDocument();
  });

  it("leaves the decision to bxapi when the view doesn't state the party's funds", async () => {
    const snapshot = fixtureSnapshot('town', 'referee');
    const view = snapshot.game?.view;
    if (!view) throw new Error('No view.');
    view.town_healing_funds_gp = null;
    const { user } = setup(snapshot);
    await user.click(screen.getByRole('button', { name: VISIT.temple }));
    expect(buy('raise dead')).not.toHaveAttribute('aria-disabled');
  });
});

/** A `town.healing.no_effect` rejection, as the view lists it. */
function noEffect(character: string, item: string, reason: string) {
  return { code: 'town.healing.no_effect', params: { character, item, reason } };
}

describe('the temple and what the engine would refuse', () => {
  /** A referee's view two days after Osric died, with Brenna hurt and Wren paralysed. */
  function withAnswers() {
    const snapshot = fixtureSnapshot('town', 'referee');
    const view = snapshot.game?.view;
    const osric = view?.party.find((member) => member.name === 'Osric');
    const brenna = view?.party.find((member) => member.name === 'Brenna');
    const wren = view?.party.find((member) => member.name === 'Wren');
    if (!view || !osric || !brenna || !wren) throw new Error('The fixture party changed.');
    wren.conditions = ['paralyzed'];
    osric.conditions = ['dead'];
    osric.current_hp = 0;
    brenna.current_hp = 1;
    const services = Object.keys(view.town_healing_prices);
    view.town_healing_funds_gp = 5000;
    view.town_healing_rejections = {
      [osric.id]: Object.fromEntries(
        services.map((s) => [s, s === 'raise_dead' ? [] : [noEffect(osric.id, s, 'dead')]]),
      ),
      [brenna.id]: Object.fromEntries(
        services.map((s) => [
          s,
          s === 'cure_light_wounds' || s === 'cure_serious_wounds'
            ? []
            : [noEffect(brenna.id, s, 'not_dead')],
        ]),
      ),
    };
    view.town_healing_caster_levels = {
      [osric.id]: { raise_dead: 8 },
      [brenna.id]: { cure_light_wounds: 2, cure_serious_wounds: 4 },
    };
    view.town_healing_mode_names = {
      cure_light_wounds: { heal: 'Heal a living subject', cure_paralysis: 'Cure paralysis' },
    };
    view.town_healing_mode_rejections = {
      [osric.id]: {
        cure_light_wounds: {
          heal: [noEffect(osric.id, 'cure_light_wounds', 'dead')],
          cure_paralysis: [noEffect(osric.id, 'cure_light_wounds', 'dead')],
        },
      },
      [wren.id]: {
        cure_light_wounds: {
          heal: [noEffect(wren.id, 'cure_light_wounds', 'full_hit_points')],
          cure_paralysis: [],
        },
      },
      [brenna.id]: {
        cure_light_wounds: {
          heal: [],
          cure_paralysis: [noEffect(brenna.id, 'cure_light_wounds', 'not_paralysed')],
        },
      },
    };
    return { snapshot, osric, brenna, wren };
  }

  it('lists the services in one order for everyone, and disables what would do nothing with the reason', async () => {
    const { snapshot } = withAnswers();
    const { user } = setup(snapshot);
    await user.click(screen.getByRole('button', { name: VISIT.temple }));
    await user.click(await screen.findByRole('button', { name: /^Brenna/ }));
    const names = screen
      .getAllByRole('button', { name: /^Buy .* for Brenna$/ })
      .map((button) => button.getAttribute('aria-label'));
    expect(names).toEqual([
      'Buy cure light wounds for Brenna',
      'Buy cure paralysis for Brenna',
      'Buy cure serious wounds for Brenna',
      'Buy cure disease for Brenna',
      'Buy neutralize poison for Brenna',
      'Buy remove curse for Brenna',
      'Buy raise dead for Brenna',
    ]);
    const paralysis = screen.getByRole('button', { name: 'Buy cure paralysis for Brenna' });
    expect(paralysis).toHaveAttribute('aria-disabled', 'true');
    expect(paralysis).toHaveAccessibleDescription("Brenna isn't paralysed.");
    expect(screen.getByText('Uses the cure light wounds spell.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Buy raise dead for Brenna' })).toHaveAccessibleDescription(
      "Brenna isn't dead.",
    );
    expect(screen.getByRole('button', { name: 'Buy cure light wounds for Brenna' })).not.toHaveAttribute(
      'aria-disabled',
    );
  });

  it('sends raise dead with the cleric level from the view, and has no level field', async () => {
    const { snapshot, osric } = withAnswers();
    const { api, user, store } = setup(snapshot);
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    api.sendCommand.mockResolvedValue(accepted(game, []));
    await user.click(screen.getByRole('button', { name: VISIT.temple }));
    await user.click(await screen.findByRole('button', { name: /^Osric/ }));
    expect(screen.queryByText(/Cleric level/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Buy raise dead for Osric' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        store.getState().tableId,
        { command_type: 'purchase_healing', character_id: osric.id, service: 'raise_dead', caster_level: 8 },
        game.revision,
      ),
    );
  });

  it('sends the paralysis cure as a usage of cure light wounds, with no cleric level', async () => {
    const { snapshot, wren } = withAnswers();
    const { api, user, store } = setup(snapshot);
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    api.sendCommand.mockResolvedValue(accepted(game, []));
    await user.click(screen.getByRole('button', { name: VISIT.temple }));
    await user.click(await screen.findByRole('button', { name: /^Wren/ }));
    await user.click(screen.getByRole('button', { name: 'Buy cure paralysis for Wren' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        store.getState().tableId,
        {
          command_type: 'purchase_healing',
          character_id: wren.id,
          service: 'cure_light_wounds',
          spell_mode: 'cure_paralysis',
        },
        game.revision,
      ),
    );
    expect(await screen.findByText('Cure paralysis for Wren')).toBeInTheDocument();
  });
});

describe('the temple and a dead member in a stored view', () => {
  function withDeadOsric() {
    const snapshot = fixtureSnapshot('town', 'referee');
    const osric = snapshot.game?.view.party.find((member) => member.name === 'Osric');
    if (!osric) throw new Error('No Osric.');
    osric.conditions = ['dead'];
    osric.current_hp = 0;
    return snapshot;
  }

  it('names the button "Osric, yours, dead" for the referee who plays him', async () => {
    const { user } = setup(withDeadOsric());
    await user.click(screen.getByRole('button', { name: VISIT.temple }));
    const group = await screen.findByRole('group', { name: 'Patient' });
    expect(within(group).getByRole('button', { name: 'Osric, yours, dead' })).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: /^Brenna, \d+ of \d+ hp$/ })).toBeInTheDocument();
    expect(
      within(within(group).getByRole('button', { name: /^Osric/ })).getByText('Yours'),
    ).toBeInTheDocument();
  });

  it("shows bxapi's refusal when the view doesn't say what the temple can do", async () => {
    const { api, user, store } = setup(withDeadOsric());
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    api.sendCommand.mockResolvedValue(
      refused(game, 'town.healing.no_effect', {
        item: 'cure_light_wounds',
        character: 'character-0003',
        reason: 'dead',
      }),
    );
    await user.click(screen.getByRole('button', { name: VISIT.temple }));
    await user.click(await screen.findByRole('button', { name: /^Osric/ }));
    await user.click(screen.getByRole('button', { name: 'Buy cure light wounds for Osric' }));
    expect(await screen.findByText("Couldn't treat Osric")).toBeInTheDocument();
    expect(api.sendCommand).toHaveBeenCalled();
  });
});

/** Lower case, with every run of punctuation and spaces as one space, as axe compares a name with its text. */
function words(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

describe('member choosers name what they show', () => {
  function chooserButtons(group: HTMLElement) {
    return within(group).getAllByRole('button');
  }

  it('keeps every visible word, in order, in the accessible name of every state', async () => {
    const snapshot = fixtureSnapshot('town', 'referee');
    const party = snapshot.game?.view.party ?? [];
    const [brenna, wren, osric, tamsin] = party;
    if (!brenna || !wren || !osric || !tamsin) throw new Error('The fixture party changed.');
    wren.current_hp = 1;
    osric.conditions = ['dead'];
    osric.current_hp = 0;
    tamsin.conditions = ['poisoned'];
    tamsin.current_hp = 2;
    const { user } = setup(snapshot);
    await user.click(screen.getByRole('button', { name: VISIT.temple }));
    const temple = await screen.findByRole('group', { name: 'Patient' });
    for (const button of chooserButtons(temple)) {
      expect(words(button.getAttribute('aria-label') ?? '')).toContain(words(button.textContent ?? ''));
    }
    expect(chooserButtons(temple).map((button) => button.getAttribute('aria-label'))).toContain(
      'Osric, yours, dead',
    );
    await user.click(screen.getByRole('button', { name: 'Back to the town square' }));
    await user.click(screen.getByRole('button', { name: VISIT.outfitter }));
    const shopping = await screen.findByRole('group', { name: 'Shopping for' });
    await user.click(await screen.findByRole('button', { name: 'Add Rope (50’) to the cart' }));
    for (const button of chooserButtons(shopping)) {
      expect(words(button.getAttribute('aria-label') ?? '')).toContain(words(button.textContent ?? ''));
    }
    expect(chooserButtons(shopping)[0]?.textContent).toContain('1 in cart');
  });
});

describe('town tokens', () => {
  it("wear the color of the player in the member's seat", async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    const { user } = setup(snapshot);
    await user.click(screen.getByRole('button', { name: VISIT.temple }));
    const sam = snapshot.table.members.find((member) => member.name === 'Sam');
    const ruth = snapshot.table.members.find((member) => member.name === 'Ruth');
    if (!sam || !ruth) throw new Error('The fixture table changed.');
    const probe = document.createElement('div');
    const colorOf = (hex: string) => {
      probe.style.setProperty('--token-color', hex);
      return probe.style.getPropertyValue('--token-color');
    };
    const patients = await screen.findByRole('group', { name: 'Patient' });
    const colorFor = (name: string) =>
      (
        within(patients)
          .getByRole('button', { name: new RegExp(`^${name},`) })
          .querySelector('[style*="--token-color"]') as HTMLElement | null
      )?.style.getPropertyValue('--token-color');
    expect(colorFor('Brenna')).toBe(colorOf(sam.color));
    expect(colorFor('Osric')).toBe(colorOf(ruth.color));
  });
});

describe('which characters are yours', () => {
  it("marks Sam's members as yours in the temple chooser", async () => {
    const { user } = setup(fixtureSnapshot('town', 'player'));
    await user.click(screen.getByRole('button', { name: VISIT.temple }));
    const group = await screen.findByRole('group', { name: 'Patient' });
    expect(within(group).getByRole('button', { name: /^Wren, yours, / })).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: /^Osric, / })).not.toHaveAccessibleName(/yours/);
  });
});

describe('returning to town', () => {
  function Host() {
    useSquareOnArrival();
    return useGameMode() === 'town' ? <TownStage /> : <p>The dungeon</p>;
  }

  it('lands on the square whatever page the party left from, and leaves focus alone', async () => {
    const api = createFakeApi();
    stubCatalog(api, ADVENTURES);
    const { store } = renderWithTable(<Host />, { snapshot: fixtureSnapshot('town', 'player'), api });
    act(() => useTownUi.getState().setSection('outfitter', "Ostler's store", 0));
    expect(await screen.findByRole('button', { name: 'Back to the town square' })).toBeInTheDocument();
    // Someone else sets out while the viewer has the dialog open.
    act(() => useTownUi.getState().setLeaveOpen(true));
    const game = store.getState().game as GameState;
    act(() => store.getState().receiveGame({ ...game, mode: 'exploring', revision: game.revision + 1 }));
    expect(screen.getByText('The dungeon')).toBeInTheDocument();
    act(() => store.getState().receiveGame({ ...game, mode: 'town', revision: game.revision + 2 }));
    expect(useTownUi.getState()).toMatchObject({ section: 'square', placeName: null, originCard: null });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByText('Town services')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back to the town square' })).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });
});
