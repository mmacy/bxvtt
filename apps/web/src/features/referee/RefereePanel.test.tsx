import type { PartyLocation } from '@bxvtt/shared/bxapi';
import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useAdventureKeyRequest, type TableStore } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { giveLoad } from '../town/testKit';
import { RefereePanel } from './RefereePanel';
import { commandResult, refereeApi, restored } from './testing/helpers';
import { QuickActions } from './sections/QuickActions';
import { SectionAlone } from './testing/SectionAlone';

describe('RefereePanel', () => {
  it('shows the key for where the party stands', async () => {
    const api = refereeApi();
    renderWithTable(<RefereePanel />, { snapshot: fixtureSnapshot('exploring', 'referee'), api });
    expect(await screen.findAllByText('Gatehouse stair')).not.toHaveLength(0);
    expect(await screen.findByText(/A flight of worn steps runs down/)).toBeInTheDocument();
    expect(screen.getAllByText('Wandering monsters: 1 in 6 every 2 turns')).not.toHaveLength(0);
  });

  it('names things in words, and shows IDs and cells only with Show IDs on', async () => {
    const api = refereeApi();
    const { user } = renderWithTable(<RefereePanel />, {
      snapshot: fixtureSnapshot('exploring', 'referee'),
      api,
    });
    expect(await screen.findByText(/The statue is Saint Corvane/)).toBeInTheDocument();
    expect(screen.queryByText('fallen_statue')).not.toBeInTheDocument();
    expect(screen.queryByText(/cell \d+, \d+/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Show IDs' }));
    expect(screen.getByText('fallen_statue')).toBeInTheDocument();
    expect(screen.getAllByText(/cell \d+, \d+/).length).toBeGreaterThan(0);
  });

  it("starts every form again for a restored save, and keeps the referee's unsaved notes", async () => {
    const api = refereeApi();
    const { user, store } = renderWithTable(<RefereePanel />, {
      snapshot: fixtureSnapshot('exploring', 'referee'),
      api,
    });
    await user.click(screen.getByRole('tab', { name: 'Private notes' }));
    await user.type(await screen.findByRole('textbox', { name: 'Private notes' }), 'The abbot lies.');
    await user.click(screen.getByRole('tab', { name: 'All commands' }));
    const search = await screen.findByRole('searchbox');
    await user.type(search, 'flag');
    act(() => {
      const { game } = store.getState();
      if (!game) throw new Error('No game.');
      store.setState({ game: restored(game) });
    });
    expect(await screen.findByRole('searchbox')).toHaveValue('');
    await user.click(screen.getByRole('tab', { name: 'Private notes' }));
    expect(screen.getByRole('textbox', { name: 'Private notes' })).toHaveValue('The abbot lies.');
  });

  it('shows nothing of the referee view with the lens off', () => {
    const api = refereeApi();
    renderWithTable(<RefereePanel />, {
      snapshot: fixtureSnapshot('exploring', 'referee'),
      api,
      preferences: { refereeLens: false },
    });
    expect(screen.queryByText(/A flight of worn steps/)).not.toBeInTheDocument();
    expect(api.getAdventureDocument).not.toHaveBeenCalled();
  });

  it('shows nothing of the referee view to a player', () => {
    const api = refereeApi();
    renderWithTable(<RefereePanel />, { snapshot: fixtureSnapshot('exploring', 'player'), api });
    expect(screen.queryByText(/A flight of worn steps/)).not.toBeInTheDocument();
    expect(api.getAdventureDocument).not.toHaveBeenCalled();
  });

  it('shows each monster of the encounter with its hit points, and ends it on terms', async () => {
    const api = refereeApi();
    const snapshot = fixtureSnapshot('encounter', 'referee');
    api.sendCommand.mockResolvedValue(commandResult(snapshot));
    const { user, store } = renderWithTable(<RefereePanel />, { snapshot, api });
    const encounter = await screen.findByRole('region', { name: 'Active encounter' });
    expect(within(encounter).getByText('3 of 3 goblins')).toBeInTheDocument();
    expect(within(encounter).getAllByText(/^Goblin \d$/)).toHaveLength(3);
    await user.click(within(encounter).getByRole('radio', { name: /came to terms/i }));
    await user.click(within(encounter).getByRole('button', { name: 'End encounter' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        store.getState().tableId,
        { command_type: 'end_encounter', outcome: 'parley', resolve_area: true },
        snapshot.game?.revision,
      ),
    );
  });

  it('gives coins through the quick action and confirms it in place', async () => {
    const api = refereeApi();
    const snapshot = fixtureSnapshot('exploring', 'referee');
    api.sendCommand.mockResolvedValue(
      commandResult(snapshot, {
        events: [
          {
            event_type: 'item_acquired',
            code: 'exploration.item.acquired',
            visibility: 'player',
            character_id: 'character-0002',
            item_ids: [],
            coins_gp_value: 25,
            coins: { pp: 0, gp: 25, ep: 0, sp: 0, cp: 0 },
            origin: 'grant',
          } as never,
        ],
      }),
    );
    const { user } = renderWithTable(<RefereePanel />, { snapshot, api });
    await user.click(screen.getByRole('tab', { name: 'Quick actions' }));
    await user.click(screen.getByRole('button', { name: /Give or take coins/ }));
    await user.click(await screen.findByRole('combobox', { name: /Receiver/ }));
    await user.click(await screen.findByRole('option', { name: /^Wren/ }));
    const gold = screen.getByRole('spinbutton', { name: 'Gold pieces' });
    await user.clear(gold);
    await user.type(gold, '25');
    await user.click(screen.getByRole('button', { name: 'Grant coins' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        {
          command_type: 'grant_coins',
          character_id: 'character-0002',
          coins: { pp: 0, gp: 25, ep: 0, sp: 0, cp: 0 },
          // The hidden roll's coin keeps its default, which bxapi doesn't read beside `coins`.
          denomination: 'gp',
        },
        expect.any(Number),
      ),
    );
    expect(await screen.findByText(/Wren/, { selector: '[role=status] p' })).toHaveTextContent(
      '25 gold pieces',
    );
  });

  it('reveals a hidden objective from the story state', async () => {
    const api = refereeApi();
    const snapshot = fixtureSnapshot('exploring', 'referee');
    api.sendCommand.mockResolvedValue(commandResult(snapshot));
    const { user } = renderWithTable(<RefereePanel />, { snapshot, api });
    await user.click(screen.getByRole('tab', { name: 'Quests, flags, gates, and triggers' }));
    const objective = (await screen.findByText('Learn where the brothers hid the Hand')).closest('li');
    if (!objective) throw new Error('no objective row');
    expect(within(objective).getByText('Hidden')).toBeInTheDocument();
    await user.click(within(objective).getByRole('button', { name: 'Reveal' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'reveal_objective', quest_id: 'saints_hand', objective_id: 'learn_where' },
        expect.any(Number),
      ),
    );
  });
});

describe('the quick actions', () => {
  it('warns before a grant of coins that could leave the receiver unable to move', async () => {
    const api = refereeApi();
    const snapshot = fixtureSnapshot('exploring', 'referee');
    giveLoad(snapshot, 'Wren', { carried: 1500 });
    const { user } = renderWithTable(<SectionAlone section={QuickActions} />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: /Give or take coins/ }));
    await user.click(await screen.findByRole('combobox', { name: /Receiver/ }));
    await user.click(await screen.findByRole('option', { name: /^Wren/ }));
    const gold = screen.getByRole('spinbutton', { name: 'Gold pieces' });
    await user.clear(gold);
    await user.type(gold, '100');
    await user.tab();
    expect(screen.queryByText(/could carry too much to move/)).not.toBeInTheDocument();
    await user.clear(gold);
    await user.type(gold, '101');
    await user.tab();
    expect(screen.getByText('Wren could carry too much to move with these coins.')).toBeInTheDocument();
    // The grant is still allowed.
    expect(screen.getByRole('button', { name: 'Grant coins' })).toBeEnabled();
  });

  it('shows bxapi’s refusal next to the form', async () => {
    const api = refereeApi();
    const snapshot = fixtureSnapshot('exploring', 'referee');
    api.sendCommand.mockResolvedValue(
      commandResult(snapshot, {
        accepted: false,
        rejections: [{ code: 'session.command.no_door', params: { x: 0, y: 0 } }],
      }),
    );
    const { user } = renderWithTable(<SectionAlone section={QuickActions} />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: /Change a door/ }));
    await user.click(await screen.findByRole('combobox', { name: /Dungeon/ }));
    await user.click(await screen.findByRole('option', { name: /Corvane/ }));
    for (const [name, value] of [
      ['Level', '1'],
      ['Column', '0'],
      ['Row', '0'],
    ] as const) {
      const box = screen.getByRole('spinbutton', { name: new RegExp(`^${name}`) });
      await user.clear(box);
      await user.type(box, value);
    }
    await user.click(screen.getByRole('combobox', { name: /Side of the cell/ }));
    await user.click(await screen.findByRole('option', { name: 'North' }));
    await user.click(screen.getAllByRole('radio', { name: 'Yes' })[0] as HTMLElement);
    await user.click(screen.getByRole('button', { name: 'Set door' }));
    expect(await screen.findByText('Action not allowed')).toBeInTheDocument();
    expect(api.sendCommand).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ command_type: 'set_door_state', x: 0, y: 0, direction: 'north', open: true }),
      expect.any(Number),
    );
  });

  it('asks for missing fields before it sends anything', async () => {
    const api = refereeApi();
    const { user } = renderWithTable(<SectionAlone section={QuickActions} />, {
      snapshot: fixtureSnapshot('exploring', 'referee'),
      api,
    });
    await user.click(screen.getByRole('button', { name: /Add a journal entry/ }));
    await user.click(await screen.findByRole('button', { name: 'Add entry' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Fix 1 highlighted field.');
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('says why a command is unavailable in the current mode, from the command catalog', async () => {
    const api = refereeApi();
    const snapshot = fixtureSnapshot('town', 'referee');
    const { user } = renderWithTable(<SectionAlone section={QuickActions} />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: /Spawn an NPC party/ }));
    const spawn = await screen.findByRole('button', { name: 'Spawn party' });
    const sentence = 'You can spawn an NPC party only while exploring.';
    await waitFor(() => expect(spawn).toHaveAttribute('aria-disabled', 'true'));
    await waitFor(() => expect(spawn).toHaveAccessibleDescription(sentence));
    expect(screen.getAllByText(sentence).length).toBeGreaterThan(0);
    await user.click(spawn);
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('keeps a command form usable and says nothing about modes while the command is legal', async () => {
    const api = refereeApi();
    const { user } = renderWithTable(<SectionAlone section={QuickActions} />, {
      snapshot: fixtureSnapshot('exploring', 'referee'),
      api,
    });
    await user.click(screen.getByRole('button', { name: /Spawn an NPC party/ }));
    const spawn = await screen.findByRole('button', { name: 'Spawn party' });
    expect(spawn).not.toHaveAttribute('aria-disabled', 'true');
    expect(spawn).not.toHaveAccessibleDescription(/only while exploring/);
  });

  it('disables Place party with the catalog reason while an encounter is open', async () => {
    const api = refereeApi();
    const { user } = renderWithTable(<SectionAlone section={QuickActions} />, {
      snapshot: fixtureSnapshot('encounter', 'referee'),
      api,
    });
    await user.click(screen.getByRole('button', { name: /Place the party/ }));
    const place = await screen.findByRole('button', { name: 'Place party' });
    await waitFor(() => expect(place).toHaveAttribute('aria-disabled', 'true'));
    await waitFor(() => expect(place).toHaveAccessibleDescription(/^You can place the party only in town/));
    // The reason is on the button alone, not repeated in a line above the form.
    expect(screen.queryByText(/^You can place the party only in town/, { selector: 'p' })).toBeNull();
    await user.click(place);
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('disables Award XP for every living member when no one is alive', async () => {
    const snapshot = fixtureSnapshot('exploring', 'referee');
    for (const member of snapshot.game?.view.party ?? []) member.current_hp = 0;
    const { user } = renderWithTable(<SectionAlone section={QuickActions} />, {
      snapshot,
      api: refereeApi(),
    });
    await user.click(screen.getByRole('button', { name: /Award experience/ }));
    const award = await screen.findByRole('button', { name: 'Award XP' });
    expect(award).toHaveAttribute('aria-disabled', 'true');
    expect(award).toHaveAccessibleDescription('No one in the party is alive.');
  });

  it('keeps Spawn party off until the count and distance are filled in', async () => {
    const api = refereeApi();
    const { user } = renderWithTable(<SectionAlone section={QuickActions} />, {
      snapshot: fixtureSnapshot('exploring', 'referee'),
      api,
    });
    await user.click(screen.getByRole('button', { name: /Spawn an NPC party/ }));
    const spawn = await screen.findByRole('button', { name: 'Spawn party' });
    expect(spawn).not.toHaveAttribute('aria-disabled', 'true');
    await user.clear(screen.getByRole('spinbutton'));
    await user.tab();
    await waitFor(() => expect(spawn).toHaveAttribute('aria-disabled', 'true'));
    expect(spawn).toHaveAccessibleDescription('Enter how far away the adventurers appear.');
  });
});

/** Puts the party at a place, as a new game state from the server would. */
function movePartyTo(store: TableStore, location: Partial<PartyLocation>) {
  act(() => {
    store.setState((state) => {
      const game = state.game;
      if (!game) return {};
      return { game: { ...game, view: { ...game.view, location: { ...game.view.location, ...location } } } };
    });
  });
}

describe('the mark on the Now tab', () => {
  const MARKED = 'Current location, party moved';

  it('shows when the party moves to another place while another tab is open, and clears when Now opens', async () => {
    const { user, store } = renderWithTable(<RefereePanel />, {
      snapshot: fixtureSnapshot('exploring', 'referee'),
      api: refereeApi(),
    });
    await user.click(screen.getByRole('tab', { name: 'Quick actions' }));
    expect(screen.queryByRole('tab', { name: MARKED })).toBeNull();
    movePartyTo(store, { position: [30, 30] });
    const now = screen.getByRole('tab', { name: MARKED });
    expect(now).toHaveAttribute('aria-selected', 'false');
    // Another step on open ground, and the tab is still marked once.
    movePartyTo(store, { position: [30, 31] });
    expect(screen.getAllByRole('tab', { name: MARKED })).toHaveLength(1);
    // Opening any other tab keeps the mark. Opening Now clears it.
    await user.click(screen.getByRole('tab', { name: 'Adventure key' }));
    expect(screen.getByRole('tab', { name: MARKED })).toBeInTheDocument();
    await user.click(now);
    expect(screen.queryByRole('tab', { name: MARKED })).toBeNull();
    expect(screen.getByRole('tab', { name: 'Current location' })).toHaveAttribute('aria-selected', 'true');
  });

  it('stays off while Now is open, and for a step inside the same place', async () => {
    const { user, store } = renderWithTable(<RefereePanel />, {
      snapshot: fixtureSnapshot('exploring', 'referee'),
      api: refereeApi(),
    });
    movePartyTo(store, { position: [30, 30] });
    expect(screen.queryByRole('tab', { name: MARKED })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Quick actions' }));
    movePartyTo(store, { position: [30, 31] });
    expect(screen.queryByRole('tab', { name: MARKED })).toBeNull();
  });

  it('shows when the party goes back to town', async () => {
    const { user, store } = renderWithTable(<RefereePanel />, {
      snapshot: fixtureSnapshot('exploring', 'referee'),
      api: refereeApi(),
    });
    await user.click(screen.getByRole('tab', { name: 'Quick actions' }));
    movePartyTo(store, { kind: 'town', dungeon_id: null, level_number: null, position: null });
    expect(screen.getByRole('tab', { name: MARKED })).toBeInTheDocument();
  });

  it('keeps the mark when a request to show a room turns the panel to the Key, and adds none of its own', async () => {
    const { user, store } = renderWithTable(<RefereePanel />, {
      snapshot: fixtureSnapshot('exploring', 'referee'),
      api: refereeApi(),
    });
    const show = () =>
      act(() =>
        useAdventureKeyRequest.getState().show({ dungeonId: 'priory', levelNumber: 1, areaId: 'chapel' }),
      );
    try {
      // A request alone turns to the Key and marks nothing.
      show();
      expect(screen.getByRole('tab', { name: 'Adventure key' })).toHaveAttribute('aria-selected', 'true');
      expect(screen.queryByRole('tab', { name: MARKED })).toBeNull();
      // The party moves while another tab is open, and a later request leaves the mark on Now.
      await user.click(screen.getByRole('tab', { name: 'Quick actions' }));
      movePartyTo(store, { position: [30, 30] });
      show();
      expect(screen.getByRole('tab', { name: 'Adventure key' })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('tab', { name: MARKED })).toHaveAttribute('aria-selected', 'false');
    } finally {
      act(() => useAdventureKeyRequest.getState().done());
    }
  });
});
