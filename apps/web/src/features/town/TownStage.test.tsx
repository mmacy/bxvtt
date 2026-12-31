import { BxvttProblemError } from '@bxvtt/shared/client';
import type { GameEvent } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { ShortcutLayer, useRegisteredShortcuts } from '@/app';
import { beforeEach, describe, expect, it } from 'vitest';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { osrlibDefaultRuleset, type GameState } from '@bxvtt/shared/protocol';
import { useGameMode } from '@/app';
import { useSquareOnArrival } from './hooks';
import {
  accepted,
  allowExchange,
  allowRetainers,
  givePurse,
  giveValuables,
  makeCaster,
  offer,
  partyWithPackItem,
  refused,
  stubCatalog,
} from './testKit';
import { useTableUi } from '@/app';
import { ActionBar } from '@/ui';
import { resetDungeonCache, TownPeople } from '@/features/explore';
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

/** The accessible names of the general cards' buttons. */
const CARD = {
  outfitter: 'Buy at the outfitter',
  treasure: 'Sell at the treasure buyer',
  exchange: 'Exchange at the money changer',
  temple: 'Heal at the temple',
  hire: 'Hire at the hiring hall',
} as const;

/** The accessible names of the buttons of the places in town, in order. */
function cardNames(): string[] {
  return screen
    .queryAllByRole('button', { name: / at / })
    .map((button) => button.getAttribute('aria-label') ?? '');
}

/** Puts a person with two uses and some gulls in the town. */
function withPeople(snapshot: Snapshot): void {
  if (!snapshot.game) throw new Error('No game.');
  const feature = { kind: 'custom', cell: null, area_id: null, trap_state: null, emptied: false };
  const use = { rejections: [], member_rejections: {}, price: null };
  snapshot.game.view.town_features = [
    {
      ...feature,
      id: 'feature:1',
      description: 'The harbourmaster counts boats.',
      uses: [
        { ...use, id: 'use:1', label: 'Ask about the boats' },
        {
          ...use,
          id: 'use:2',
          label: 'Pay for the key',
          price: { value_cp: 250, items: [] },
          rejections: [
            { code: 'exploration.feature.cannot_pay', params: { refusal: 'She laughs at the purse.' } },
          ],
        },
      ],
    },
    { ...feature, id: 'feature:2', description: 'Gulls stand on the wall.', uses: [] },
  ] as unknown as GameState['view']['town_features'];
  snapshot.game.commands.push({
    command_type: 'use_feature',
    kind: 'play',
    class: 'party',
    member_field: null,
  } as GameState['commands'][number]);
}

/** Lists the town's shortcuts by label, as the shortcut help does. */
function TownShortcutList() {
  const shortcuts = useRegisteredShortcuts().filter(
    (shortcut) => shortcut.group === 'Town' && shortcut.enabled !== false,
  );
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
    expect(screen.getByRole('heading', { name: 'Outfitter' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set out' })).toBeInTheDocument();
    for (const name of ['Quests and journal', 'Recently in town', 'Leave town'])
      expect(screen.queryByRole('heading', { name })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Party purses' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  });

  it('has a general card for each kind of service in a town whose author named no place', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    allowExchange(snapshot);
    allowRetainers(snapshot);
    const { user } = setup(snapshot);
    expect(cardNames()).toEqual([CARD.outfitter, CARD.treasure, CARD.exchange, CARD.temple, CARD.hire]);
    const card = servicesCard();
    expect(within(card).getByRole('button', { name: CARD.temple })).toHaveTextContent('Heal');
    expect(within(card).queryAllByText(/\./)).toEqual([]);
    // The page is headed by the card's name and takes focus. Its Town square button returns focus to the card.
    await user.click(within(card).getByRole('button', { name: CARD.temple }));
    expect(screen.getByRole('heading', { level: 2, name: 'Temple' })).toHaveFocus();
    expect(screen.queryByRole('heading', { name: 'Town services' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to the town square' }));
    expect(screen.getByRole('button', { name: CARD.temple })).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Back to the town square' })).not.toBeInTheDocument();
  });

  it("has the author's places with their names and texts, and each opens its page under its own name", async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    offer(snapshot, [
      { kind: 'temple', name: 'Chapel of the Reed', description: 'A bell and a cold floor.' },
      { kind: 'outfitter', name: "Pell's counter", description: '' },
      { kind: 'temple', name: 'Shrine of the Heron', description: '' },
    ]);
    const { user } = setup(snapshot);
    expect(cardNames()).toEqual([
      'Heal at Chapel of the Reed',
      "Buy at Pell's counter",
      'Heal at Shrine of the Heron',
    ]);
    expect(within(servicesCard()).getByText('A bell and a cold floor.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Heal at Shrine of the Heron' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Shrine of the Heron' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Back to the town square' }));
    expect(screen.getByRole('button', { name: 'Heal at Shrine of the Heron' })).toHaveFocus();
  });

  it('has no control for a kind of service that the town lacks', () => {
    const snapshot = fixtureSnapshot('town', 'player');
    allowExchange(snapshot);
    const game = allowRetainers(snapshot);
    offer(snapshot, [{ kind: 'temple', name: 'Chapel of the Reed', description: '' }]);
    givePurse(snapshot, 'Wren', { cp: 9000 });
    giveValuables(snapshot, 'Wren', [{ id: 'valuable-0001', kind: 'gem', name: 'agate', value: 50 }]);
    game.view.town_healing_funds_gp = 0;
    renderWithTable(
      <>
        <ShortcutLayer />
        <Town />
        <TownShortcutList />
      </>,
      { snapshot, api: stubbed() },
    );
    expect(cardNames()).toEqual(['Heal at Chapel of the Reed']);
    expect(screen.queryByRole('button', { name: 'Go to the outfitter' })).not.toBeInTheDocument();
    const shortcuts = within(screen.getByRole('list', { name: 'Town shortcuts' }));
    expect(shortcuts.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Heal',
      'Rest',
      'Set out',
    ]);
    act(() => useTownUi.getState().setSection('temple'));
    expect(screen.queryByRole('button', { name: 'Sell treasure' })).not.toBeInTheDocument();
    // A page of the town that a shortcut can't open doesn't open some other way.
    act(() => useTownUi.getState().setSection('outfitter'));
    expect(screen.getByText('Town services')).toBeInTheDocument();
    // The party can still pay and dismiss its retainers, with nobody to look for.
    act(() => useTownUi.getState().setSection('retainers'));
    expect(screen.getByRole('heading', { level: 2, name: 'Retainers' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Look for retainers' })).not.toBeInTheDocument();
  });

  it("opens the exchange at the money changer's card, for any member the viewer orders who has coins", async () => {
    const snapshot = fixtureSnapshot('town', 'referee');
    allowExchange(snapshot);
    for (const member of snapshot.game?.view.party ?? []) givePurse(snapshot, member.name, {});
    givePurse(snapshot, 'Osric', { gp: 12 });
    givePurse(snapshot, 'Wren', { sp: 40 });
    const { user, api } = setup(snapshot);
    await user.click(screen.getByRole('button', { name: CARD.exchange }));
    const dialog = await screen.findByRole('dialog');
    const members = within(within(dialog).getByRole('group', { name: 'Member' }));
    await user.click(members.getByRole('button', { name: /^Osric.*12 gp$/ }));
    expect(within(dialog).getByRole('spinbutton', { name: /^Gold/ })).toHaveValue('12');
    await user.click(members.getByRole('button', { name: /^Wren.*40 sp$/ }));
    api.sendCommand.mockResolvedValueOnce(accepted(snapshot.game as GameState, []));
    await user.click(within(dialog).getByRole('button', { name: 'Exchange' }));
    expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({
      command_type: 'exchange_coins',
      coins: { sp: 40 },
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: CARD.exchange })).toHaveFocus();
  });

  it('keeps the exchange with the member it opened for when a friend spends their coins', async () => {
    const snapshot = fixtureSnapshot('town', 'referee');
    allowExchange(snapshot);
    for (const member of snapshot.game?.view.party ?? []) givePurse(snapshot, member.name, {});
    givePurse(snapshot, 'Wren', { sp: 40 });
    givePurse(snapshot, 'Osric', { gp: 12 });
    const { user, store } = setup(snapshot);
    await user.click(screen.getByRole('button', { name: CARD.exchange }));
    expect(await screen.findByRole('dialog', { name: "Exchange Wren's coins" })).toBeInTheDocument();
    const spent = structuredClone(snapshot);
    givePurse(spent, 'Wren', {});
    act(() => store.setState({ game: spent.game }));
    const dialog = screen.getByRole('dialog', { name: "Exchange Wren's coins" });
    await user.click(within(dialog).getByRole('button', { name: /^Osric/ }));
    expect(within(dialog).getByRole('spinbutton', { name: /^Gold/ })).toHaveValue('12');
  });

  it("compares the cart's total with what the whole party can pay", async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    if (!snapshot.game) throw new Error('No game.');
    snapshot.game.view.town_healing_funds_gp = 11;
    const { user } = setup(snapshot);
    await user.click(screen.getByRole('button', { name: CARD.outfitter }));
    await user.click(await screen.findByRole('button', { name: 'Add Sword to the cart' }));
    expect(screen.getByText('The party can pay 11 gp.')).toBeInTheDocument();
    const buy = screen.getByRole('button', { name: 'Buy for Brenna' });
    expect(buy).not.toHaveAttribute('aria-disabled', 'true');
    await user.click(screen.getByRole('button', { name: 'Add Torches (6) to the cart' }));
    await user.click(screen.getByRole('button', { name: 'Add one lot of torches' }));
    expect(buy).toHaveAttribute('aria-disabled', 'true');
    // The line beside the total is the reason, and nothing says it again.
    expect(buy).toHaveAccessibleDescription('The party can pay 11 gp.');
    expect(screen.getAllByText(/11 gp/)).toHaveLength(1);
  });

  it('goes back to the square on Escape, from the page and from an empty search, and keeps the search', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    const api = stubbed();
    const { user } = renderWithTable(
      <>
        <ShortcutLayer />
        <Town />
      </>,
      { snapshot, api },
    );
    await user.click(screen.getByRole('button', { name: CARD.temple }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: CARD.temple })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: CARD.outfitter }));
    const search = await screen.findByRole('searchbox');
    await user.type(search, 'rope');
    await user.keyboard('{Escape}');
    expect(search).toHaveValue('');
    expect(screen.queryByText('Town services')).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.getByText('Town services')).toBeInTheDocument();
  });

  it('opens the exchange with its own key, only where somebody exchanges coins', async () => {
    const page = (snapshot: Snapshot) =>
      renderWithTable(
        <>
          <ShortcutLayer />
          <Town />
          <TownShortcutList />
        </>,
        { snapshot, api: stubbed() },
      );
    const without = page(fixtureSnapshot('town', 'player'));
    expect(screen.queryByText('Exchange', { selector: 'li' })).not.toBeInTheDocument();
    without.unmount();
    const snapshot = fixtureSnapshot('town', 'referee');
    allowExchange(snapshot);
    for (const member of snapshot.game?.view.party ?? []) givePurse(snapshot, member.name, {});
    givePurse(snapshot, 'Wren', { sp: 40 });
    const { user } = page(snapshot);
    expect(screen.getByText('Exchange', { selector: 'li' })).toBeInTheDocument();
    await user.keyboard('x');
    expect(await screen.findByRole('dialog', { name: "Exchange Wren's coins" })).toBeInTheDocument();
  });

  it('lists the people of the town under its text, with their uses as buttons, and says what a use did', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    withPeople(snapshot);
    const api = stubbed();
    const { user } = renderWithTable(<TownPeople />, { snapshot, api });
    const people = screen.getByRole('region', { name: 'People and places' });
    const [harbourmaster, gulls] = within(people).getAllByRole('listitem');
    if (!harbourmaster || !gulls) throw new Error('No people.');
    expect(
      within(harbourmaster)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Ask about the boats', 'Pay for the key, 2 gp and 5 sp']);
    const pay = within(harbourmaster).getByRole('button', { name: /^Pay for the key/ });
    expect(pay).toHaveAttribute('aria-disabled', 'true');
    expect(pay).toHaveAccessibleDescription(/She laughs at the purse\./);
    expect(within(gulls).queryByRole('button')).not.toBeInTheDocument();
    const game = snapshot.game as GameState;
    // The answer takes the asked use away, and focus goes to the use that is left.
    const [asked] = game.view.town_features;
    const left = { ...asked, uses: asked?.uses.slice(1) ?? [] } as (typeof game.view.town_features)[number];
    api.sendCommand.mockResolvedValueOnce(accepted(game, [], { town_features: [left] }));
    await user.click(within(harbourmaster).getByRole('button', { name: 'Ask about the boats' }));
    expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({
      command_type: 'use_feature',
      feature_id: 'feature:1',
      use_id: 'use:1',
    });
    await waitFor(() => expect(screen.getByRole('button', { name: /^Pay for the key/ })).toHaveFocus());
  });

  it("heads a page with the town's own name when the stored card belongs to another town", () => {
    useTownUi.getState().setSection('temple', 7);
    setup();
    expect(screen.getByRole('heading', { level: 2, name: 'Temple' })).toBeInTheDocument();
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
    await user.click(screen.getByRole('button', { name: CARD.temple }));
    const send = screen.getByRole('button', { name: 'Send' });
    send.focus();
    setCommands(commands.filter((command) => command.command_type !== 'purchase_healing'));
    expect(screen.getByRole('heading', { name: 'Town services' })).toBeInTheDocument();
    expect(send).toHaveFocus();
    setCommands(commands);
    expect(screen.getByRole('heading', { level: 2, name: 'Temple' })).toBeInTheDocument();
    expect(send).toHaveFocus();
  });

  it('opens no page for a service whose command is not legal', () => {
    const snapshot = fixtureSnapshot('town', 'player');
    if (!snapshot.game) throw new Error('No game.');
    snapshot.game.commands = snapshot.game.commands.filter(
      (command) => command.command_type !== 'purchase_equipment' && command.command_type !== 'sell_treasure',
    );
    setup(snapshot);
    expect(screen.getByRole('button', { name: CARD.temple })).toBeEnabled();
    for (const name of [CARD.outfitter, CARD.treasure]) {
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
  it('gives Set out the focus once the dungeons have loaded, when the dialog opened before', async () => {
    const api = stubbed();
    let answer: (list: typeof ADVENTURES) => void = () => {};
    api.listAdventures.mockReturnValue(new Promise((resolve) => (answer = resolve)) as never);
    const { user } = renderWithTable(<Town />, { snapshot: fixtureSnapshot('town', 'player'), api });
    await user.click(await screen.findByRole('button', { name: 'Set out' }));
    const dialog = await screen.findByRole('dialog', { name: 'Set out?' });
    const button = within(dialog).getByRole('button', { name: 'Set out' });
    expect(button).toBeDisabled();
    expect(dialog).toHaveFocus();
    await act(async () => answer(ADVENTURES));
    expect(button).toHaveFocus();
  });

  it('leaves the focus on the control that the person moved to while the dungeons loaded', async () => {
    const api = stubbed();
    let answer: (list: typeof ADVENTURES) => void = () => {};
    api.listAdventures.mockReturnValue(new Promise((resolve) => (answer = resolve)) as never);
    const { user } = renderWithTable(<Town />, { snapshot: fixtureSnapshot('town', 'player'), api });
    await user.click(await screen.findByRole('button', { name: 'Set out' }));
    const cancel = within(await screen.findByRole('dialog', { name: 'Set out?' })).getByRole('button', {
      name: 'Cancel',
    });
    cancel.focus();
    await act(async () => answer(ADVENTURES));
    expect(cancel).toHaveFocus();
  });

  it('keeps the focus in the dialog when the dungeons fail to load, and gives it to Set out after a retry', async () => {
    const api = stubbed();
    api.listAdventures.mockRejectedValue(new Error('No answer.'));
    const { user } = renderWithTable(<Town />, { snapshot: fixtureSnapshot('town', 'player'), api });
    await user.click(await screen.findByRole('button', { name: 'Set out' }));
    const dialog = await screen.findByRole('dialog', { name: 'Set out?' });
    const again = await within(dialog).findByRole('button', { name: 'Try again' });
    expect(dialog).toHaveFocus();
    await user.tab({ shift: true });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    api.listAdventures.mockResolvedValue(ADVENTURES as never);
    await user.click(again);
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Set out' })).toHaveFocus());
  });

  it('asks for the dungeons again after a list that had none', async () => {
    const api = stubbed();
    const none = ADVENTURES.items.map((item) => ({ ...item, info: { ...item.info, dungeons: [] } }));
    api.listAdventures.mockResolvedValueOnce({ items: none } as never);
    const snapshot = fixtureSnapshot('town', 'player');
    const first = renderWithTable(<Town />, { snapshot, api });
    await waitFor(() => expect(api.listAdventures).toHaveBeenCalled());
    await act(async () => {});
    first.unmount();
    const { user } = renderWithTable(<Town />, { snapshot, api });
    await user.click(await screen.findByRole('button', { name: 'Set out' }));
    expect(
      await screen.findByRole('dialog', { name: "Set out for the priory on Corvane's Holm?" }),
    ).toBeInTheDocument();
  });

  it('names the dungeon, lists what the party might want, and sends enter_dungeon', async () => {
    const { api, user, store } = setup();
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    api.sendCommand.mockResolvedValue(accepted(game));
    await user.click(await screen.findByRole('button', { name: 'Set out' }));
    const dialog = await screen.findByRole('dialog', { name: "Set out for the priory on Corvane's Holm?" });
    expect(within(dialog).getByText('Nobody carries a tinder box.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Set out' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        store.getState().tableId,
        { command_type: 'enter_dungeon', dungeon_id: 'priory' },
        game.revision,
      ),
    );
  });

  it('is off with the reason of the game while the last expedition is open, whoever reads it', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    const game = snapshot.game;
    if (!game) throw new Error('No game.');
    game.view.expedition_open = true;
    game.view.town_enter_dungeon_rejections = [{ code: 'town.expedition.open', params: {} }];
    // Someone who may not move the party still reads what stops it.
    snapshot.table.settings = {
      ...snapshot.table.settings,
      party_control: 'caller',
      caller_user_id: 'usr_none',
    };
    const { api } = setup(snapshot);
    const set = await screen.findByRole('button', { name: 'Set out' });
    expect(set).toHaveAttribute('aria-disabled', 'true');
    expect(set).toHaveAccessibleDescription("The expedition isn't over.");
    expect(api.sendCommand).not.toHaveBeenCalled();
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
    expect(within(dialog).getByText('Osric goes hungry on the first day out of town.')).toBeInTheDocument();
    expect(
      within(dialog).getByText('Everyone goes thirsty on the first day out of town.'),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText('Rations')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Go to the outfitter' }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Outfitter' })).toHaveFocus());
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
  it('shows the shares before buying and keeps the cart until the friend agrees', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    snapshot.table = { ...snapshot.table, kind: 'no_referee' };
    const friend = snapshot.table.members.find((member) => member.user_id !== snapshot.user.id);
    const { api, user, store } = setup(snapshot);
    const { game, tableId } = store.getState();
    if (!game || friend === undefined) throw new Error('No game.');
    const buyer = 'character-0001';
    const payment = {
      payers: [buyer, 'character-0002'],
      payments_cp: [300, 700],
      item_ids: [[], []],
      rejections: [],
    };
    const command = { command_type: 'purchase_equipment' as const, character_id: buyer, item_ids: ['sword'] };
    const question = { id: 'orq_1', player_id: friend.user_id, user_id: snapshot.user.id };
    api.previewPayment.mockResolvedValue(payment);
    const pending = { ...accepted(game), accepted: false, game, revision: game.revision };
    api.sendCommand.mockResolvedValue({ ...pending, pending_payment: question.id });
    await user.click(screen.getByRole('button', { name: CARD.outfitter }));
    await user.click(await screen.findByRole('button', { name: 'Add Sword to the cart' }));
    expect(await screen.findByText('Brenna pays 3 gp and Wren pays 7 gp.')).toBeInTheDocument();
    expect(api.previewPayment).toHaveBeenCalledWith(tableId, command);
    expect(api.sendCommand).not.toHaveBeenCalled();
    const buy = screen.getByRole('button', { name: 'Buy for Brenna' });
    await user.click(buy);
    // The connection drops, but the new snapshot still asks the friend.
    await act(async () => {
      store.getState().setStatus('reconnecting');
      store.getState().setStatus('open');
      store.getState().receive({
        ...snapshot,
        order_questions: [{ ...question, command, payment, asked_at: '2026-12-23T12:00:00Z' }],
      });
    });
    expect(store.getState().pendingCommand).toBe('purchase_equipment');
    act(() =>
      store.getState().receive({
        type: 'order_questions',
        questions: [],
        ended: { ...question, payment: true, reason: 'refused', rejections: [] },
      }),
    );
    await waitFor(() => expect(store.getState().pendingCommand).toBeNull());
    expect(useTownUi.getState().carts[buyer]).toEqual({ sword: 1 });
    expect(screen.queryByRole('region', { name: "Brenna's purchase" })).toBeNull();
    const next = { ...question, id: 'orq_2' };
    // A quick answer can reach this browser before the request returns.
    api.sendCommand.mockImplementationOnce(async () => {
      useTownUi.getState().setLots(buyer, 'rope', 1);
      store.getState().receive({
        type: 'order_questions',
        questions: [],
        ended: { ...next, payment: true, reason: 'answered', rejections: [], payment_result: accepted(game) },
      });
      return { ...pending, pending_payment: next.id };
    });
    await user.click(buy);
    expect(api.sendCommand).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole('region', { name: "Brenna's purchase" })).toBeInTheDocument();
    expect(useTownUi.getState().carts[buyer]).toEqual({ rope: 1 });
  });

  it.each(['snapshot', 'closed connection'])(
    'releases the cart after a %s before the purchase request returns',
    async (event) => {
      const snapshot = fixtureSnapshot('town', 'player');
      snapshot.table = { ...snapshot.table, kind: 'no_referee' };
      const { api, user, store } = setup(snapshot);
      const game = store.getState().game;
      if (!game) throw new Error('No game.');
      api.previewPayment.mockResolvedValue({
        payers: ['character-0002'],
        payments_cp: [1000],
        item_ids: [[]],
        rejections: [],
      });
      api.sendCommand.mockImplementationOnce(async () => {
        if (event === 'closed connection') store.getState().setStatus('closed');
        else store.getState().receive({ ...snapshot, order_questions: [] });
        return {
          ...accepted(game),
          accepted: false,
          game,
          revision: game.revision,
          pending_payment: 'orq_1',
        };
      });
      await user.click(screen.getByRole('button', { name: CARD.outfitter }));
      await user.click(await screen.findByRole('button', { name: 'Add Sword to the cart' }));
      await screen.findByText('Wren pays 10 gp.');
      await user.click(screen.getByRole('button', { name: 'Buy for Brenna' }));
      expect(api.sendCommand).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(store.getState().pendingCommand).toBeNull());
      expect(useTownUi.getState().carts['character-0001']).toEqual({ sword: 1 });
    },
  );

  it('shows every coin a shopper carries, because a price can be paid from any of them', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    for (const member of snapshot.game?.view.party ?? []) givePurse(snapshot, member.name, { pp: 22 });
    const { user } = setup(snapshot);
    await user.click(screen.getByRole('button', { name: CARD.outfitter }));
    const shopping = await screen.findByRole('group', { name: 'Shopping for' });
    const [first] = within(shopping).getAllByRole('button');
    expect(first).toHaveTextContent('22 pp');
    expect(first).not.toHaveTextContent('0 gp');
  });

  it('shows no purse on the receipt when the buyer paid nothing', async () => {
    const { api, user, store } = setup();
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    await user.click(screen.getByRole('button', { name: CARD.outfitter }));
    await user.click(await screen.findByRole('button', { name: 'Add Sword to the cart' }));
    const bought = event({
      event_type: 'item_acquired',
      code: 'exploration.item.acquired',
      character_id: 'character-0001',
      item_ids: ['sword'],
      coins_gp_value: 0,
      coins: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 },
      origin: 'purchase',
    });
    // Another member's coin paid, so Brenna's purse is as it was.
    api.sendCommand.mockResolvedValue(accepted(game, [bought]));
    await user.click(screen.getByRole('button', { name: 'Buy for Brenna' }));
    expect(api.previewPayment).not.toHaveBeenCalled();
    expect(await screen.findByRole('region', { name: "Brenna's purchase" })).toBeInTheDocument();
    expect(screen.queryByText('→')).not.toBeInTheDocument();
  });

  it("names the town's own store on the way there from the dialog", async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    offer(snapshot, [{ kind: 'outfitter', name: "Pell's counter", description: '' }]);
    const game = snapshot.game as GameState;
    for (const member of game.view.party) member.inventory = { ...member.inventory, items: [] } as never;
    const { user } = setup(snapshot);
    // Each line of the checklist on the square goes there too, by the same words.
    expect(screen.getAllByRole('button', { name: "Go to Pell's counter" }).length).toBeGreaterThan(1);
    await user.click(await screen.findByRole('button', { name: 'Set out' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: "Go to Pell's counter" }));
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 2, name: "Pell's counter" })).toHaveFocus(),
    );
  });

  it('buys several lots in one command and offers to equip a weapon', async () => {
    const { api, user, store } = setup();
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    await user.click(screen.getByRole('button', { name: CARD.outfitter }));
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
    await user.click(screen.getByRole('button', { name: CARD.outfitter }));
    await user.click(await screen.findByRole('button', { name: 'Add Leather to the cart' }));
    api.sendCommand.mockResolvedValue(refused(game, 'items.purchase.insufficient_funds', { cost_gp: 20 }));
    await user.click(screen.getByRole('button', { name: 'Buy for Brenna' }));
    expect(await screen.findByText("The party doesn't have 20 gp.")).toBeInTheDocument();
    expect(useTownUi.getState().carts['character-0001']).toEqual({ leather: 1 });
  });

  it('copies one cart to the other members the viewer shops for, and shops for each in turn', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: CARD.outfitter }));
    await user.click(await screen.findByRole('button', { name: 'Add Rope (50’) to the cart' }));
    await user.click(screen.getByRole('button', { name: 'Copy to your other characters' }));
    expect(useTownUi.getState().carts['character-0002']).toEqual({ rope: 1 });
    expect(screen.getByRole('button', { name: 'Buy all carts (2)' })).toBeInTheDocument();
  });

  it('keeps each cart while the viewer visits another part of town', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: CARD.outfitter }));
    await user.click(await screen.findByRole('button', { name: 'Add Rope (50’) to the cart' }));
    await user.click(screen.getByRole('button', { name: 'Back to the town square' }));
    await user.click(screen.getByRole('button', { name: CARD.temple }));
    await user.click(screen.getByRole('button', { name: 'Back to the town square' }));
    await user.click(screen.getByRole('button', { name: CARD.outfitter }));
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
    await user.click(screen.getByRole('button', { name: CARD.outfitter }));
    await user.click(await screen.findByRole('button', { name: 'Add Rope (50’) to the cart' }));
    await user.click(screen.getByRole('button', { name: 'Copy to your other characters' }));
    await user.click(screen.getByRole('button', { name: /^Buy all carts/ }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(4), { timeout: 3000 });
    const ids = api.sendCommand.mock.calls.map((call) => (call[1] as { character_id?: string }).character_id);
    expect(ids).toEqual(['character-0001', 'character-0002', 'character-0003', 'character-0004']);
  });

  it('keeps the refusal of a cart that follows a purchase, which changed what the party has', async () => {
    const { api, user, store } = setup();
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    await user.click(screen.getByRole('button', { name: CARD.outfitter }));
    await user.click(await screen.findByRole('button', { name: 'Add Rope (50’) to the cart' }));
    await user.click(screen.getByRole('button', { name: 'Copy to your other characters' }));
    // Brenna's rope takes coins from Wren too, and then the party can't pay for Wren's.
    const party = structuredClone(game.view.party);
    for (const member of party)
      Object.assign(member.inventory, { purse: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 3 } });
    api.sendCommand.mockResolvedValueOnce(accepted(game, [], { party }));
    api.sendCommand.mockImplementationOnce(async () =>
      refused(store.getState().game ?? game, 'items.purchase.insufficient_funds', { cost_gp: 1 }),
    );
    await user.click(screen.getByRole('button', { name: /^Buy all carts/ }));
    expect(
      await screen.findByText("The party doesn't have 1 gp.", {}, { timeout: 3000 }),
    ).toBeInTheDocument();
  });

  it('copies a cart only to members who can shop, and says who it skipped', async () => {
    const snapshot = fixtureSnapshot('town', 'referee');
    const osric = snapshot.game?.view.party.find((member) => member.name === 'Osric');
    if (!osric) throw new Error('No Osric.');
    osric.conditions = ['dead'];
    osric.current_hp = 0;
    const { user } = setup(snapshot);
    await user.click(screen.getByRole('button', { name: CARD.outfitter }));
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
    await user.click(screen.getByRole('button', { name: CARD.outfitter }));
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
    await user.click(screen.getByRole('button', { name: CARD.outfitter }));
    await user.click(await screen.findByRole('button', { name: 'Add Rope (50’) to the cart' }));
    api.sendCommand.mockResolvedValue(refused(game, 'items.purchase.insufficient_funds', { cost_gp: 1 }));
    await user.click(screen.getByRole('button', { name: 'Buy for Brenna' }));
    expect(await screen.findByText("The party doesn't have 1 gp.")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Wren,/ }));
    expect(screen.queryByText("The party doesn't have 1 gp.")).not.toBeInTheDocument();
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
    expect(await screen.findByText("The party doesn't have 1 gp.")).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: "Wren's purchase" })).not.toBeInTheDocument();
  });

  it('keeps focus on the item as it goes into the cart and comes out again', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: CARD.outfitter }));
    await user.click(await screen.findByRole('button', { name: 'Add Sword to the cart' }));
    expect(screen.getByRole('button', { name: 'Add one sword' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Remove one sword' }));
    expect(screen.getByRole('button', { name: 'Add Sword to the cart' })).toHaveFocus();
  });

  it("offers only the viewer's own members as buyers", async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: CARD.outfitter }));
    const group = await screen.findByRole('group', { name: 'Shopping for' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual([expect.stringContaining('Brenna'), expect.stringContaining('Wren')]);
  });

  it('filters by search and type', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: CARD.outfitter }));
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
    await user.click(screen.getByRole('button', { name: CARD.temple }));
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
    await user.click(screen.getByRole('button', { name: CARD.temple }));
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
    expect(screen.getByText('The whole party shares the fees.')).toBeInTheDocument();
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
    await user.click(screen.getByRole('button', { name: CARD.temple }));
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
    await user.click(screen.getByRole('button', { name: CARD.treasure }));
    expect(await screen.findByText('Treasure buyer')).toBeInTheDocument();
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
    await user.click(screen.getByRole('button', { name: CARD.treasure }));
    expect(await screen.findByText('No gems or jewellery to sell')).toBeInTheDocument();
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
        expect.objectContaining({ textContent: 'Buy' }),
        expect.objectContaining({ textContent: 'Sell' }),
        expect.objectContaining({ textContent: 'Rest' }),
      ]),
    );
    await user.keyboard('t');
    expect(screen.getByRole('heading', { name: 'Town services' })).toBeInTheDocument();
    // A shortcut opens the page under the name the town's text gives the place.
    await user.keyboard('m');
    expect(screen.getByRole('heading', { level: 2, name: 'Treasure buyer' })).toHaveFocus();
    await user.keyboard('o');
    expect(screen.getByRole('heading', { level: 2, name: 'Outfitter' })).toHaveFocus();
    // No card opened the page, so focus returns to the Town services heading.
    await user.click(screen.getByRole('button', { name: 'Back to the town square' }));
    expect(screen.getByRole('heading', { name: 'Town services' })).toHaveFocus();
    await user.keyboard('o');
    expect(screen.getByRole('heading', { level: 2, name: 'Outfitter' })).toHaveFocus();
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

  it('warns on the town square with a button that names the length of the rest', async () => {
    const snapshot = withMage();
    const { api, user, store } = setup(snapshot);
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    expect(await screen.findAllByText('Spells to prepare')).toHaveLength(1);
    // The banner is the one place that says it.
    expect(screen.getAllByText(REST)).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Rest 8 hours' })).toHaveLength(1);
    expect(screen.queryByText('Ready')).not.toBeInTheDocument();
    api.sendCommand.mockResolvedValue(accepted(game));
    await user.click(screen.getAllByRole('button', { name: 'Rest 8 hours' })[0] as HTMLElement);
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
    expect(screen.queryByRole('button', { name: 'Rest 8 hours' })).not.toBeInTheDocument();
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
    expect(within(dialog).getByText('Nobody carries a tinder box.')).toBeInTheDocument();
  });

  it('says nothing about a new first-level cleric', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    makeCaster(snapshot, 'Tamsin', 'cleric');
    setup(snapshot);
    await screen.findByRole('heading', { name: 'Health and supplies' });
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
    await user.click(screen.getByRole('button', { name: CARD.temple }));
    const dear = buy('raise dead');
    expect(dear).toHaveAttribute('aria-disabled', 'true');
    expect(dear).toHaveAccessibleDescription('The party can pay 150 gp.');
    await user.click(dear);
    expect(api.sendCommand).not.toHaveBeenCalled();
    // One line has the sum for every service.
    expect(screen.getAllByText(/The party can pay 150 gp/)).toHaveLength(1);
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
    await user.click(screen.getByRole('button', { name: CARD.temple }));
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
    await user.click(screen.getByRole('button', { name: CARD.temple }));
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
    await user.click(screen.getByRole('button', { name: CARD.temple }));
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
    await user.click(screen.getByRole('button', { name: CARD.temple }));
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
    await user.click(screen.getByRole('button', { name: CARD.temple }));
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
    await user.click(screen.getByRole('button', { name: CARD.temple }));
    await user.click(await screen.findByRole('button', { name: /^Osric/ }));
    await user.click(screen.getByRole('button', { name: 'Buy cure light wounds for Osric' }));
    expect(await screen.findByText("Couldn't treat Osric")).toBeInTheDocument();
    expect(api.sendCommand).toHaveBeenCalled();
  });

  it('names the friend who acted first, and nothing else, when a purchase comes too late', async () => {
    const snapshot = withDeadOsric();
    snapshot.table = { ...snapshot.table, kind: 'no_referee' };
    const friend = snapshot.table.members.find((member) => member.user_id !== snapshot.user.id);
    const { api, user, store } = setup(snapshot);
    const game = store.getState().game;
    if (!game || friend === undefined) throw new Error('No game.');
    api.getGame.mockResolvedValue(game);
    api.sendCommand.mockRejectedValue(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'revision_conflict',
        detail: '',
        acted_first: { user_id: friend.user_id, seq: 1 },
      } as never),
    );
    await user.click(screen.getByRole('button', { name: CARD.temple }));
    await user.click(await screen.findByRole('button', { name: /^Osric/ }));
    await user.click(screen.getByRole('button', { name: 'Buy cure light wounds for Osric' }));
    expect((await screen.findAllByText(`${friend.name} acted first.`)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/^Couldn't treat/)).toBeNull();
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
    await user.click(screen.getByRole('button', { name: CARD.temple }));
    const temple = await screen.findByRole('group', { name: 'Patient' });
    for (const button of chooserButtons(temple)) {
      expect(words(button.getAttribute('aria-label') ?? '')).toContain(words(button.textContent ?? ''));
    }
    expect(chooserButtons(temple).map((button) => button.getAttribute('aria-label'))).toContain(
      'Osric, yours, dead',
    );
    await user.click(screen.getByRole('button', { name: 'Back to the town square' }));
    await user.click(screen.getByRole('button', { name: CARD.outfitter }));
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
    await user.click(screen.getByRole('button', { name: CARD.temple }));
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
    await user.click(screen.getByRole('button', { name: CARD.temple }));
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
    act(() => useTownUi.getState().setSection('outfitter', 0));
    expect(await screen.findByRole('button', { name: 'Back to the town square' })).toBeInTheDocument();
    // Someone else sets out while the viewer has the dialog open.
    act(() => useTownUi.getState().setLeaveOpen(true));
    const game = store.getState().game as GameState;
    act(() => store.getState().receiveGame({ ...game, mode: 'exploring', revision: game.revision + 1 }));
    expect(screen.getByText('The dungeon')).toBeInTheDocument();
    act(() => store.getState().receiveGame({ ...game, mode: 'town', revision: game.revision + 2 }));
    expect(useTownUi.getState()).toMatchObject({ section: 'square', originCard: null });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByText('Town services')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back to the town square' })).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });
});
