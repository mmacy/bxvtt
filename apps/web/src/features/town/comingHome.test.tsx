/** The town in a game with no referee: the return's card, the town's actions, what comes before setting out, and friends. */
import type { FeedEntry, GameState } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { travelView } from '@/app/testing/views';
import { ActionBar } from '@/ui';
import { resetDungeonCache } from '@/features/explore';
import { useMapFeedback } from '@/features/explore/feedback';
import { SetOutCard } from './SetOutCard';
import { accepted, gameEntry, giveValuables, makeCaster, offer, refused, stubCatalog } from './testKit';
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

/** The player's town as a game with no referee, where anyone moves the party. */
function home(): Snapshot {
  const snapshot = fixtureSnapshot('town', 'player');
  snapshot.table = {
    ...snapshot.table,
    kind: 'no_referee',
    members: snapshot.table.members.map((member) => ({ ...member, role: 'player' as const })),
    settings: { ...snapshot.table.settings, party_control: 'anyone', caller_user_id: null },
  };
  return snapshot;
}

function gameOf(snapshot: Snapshot): GameState {
  if (!snapshot.game) throw new Error('No game.');
  return snapshot.game;
}

function member(snapshot: Snapshot, name: string) {
  const found = gameOf(snapshot).view.party.find((candidate) => candidate.name === name);
  if (!found) throw new Error(`No member named ${name}.`);
  return found;
}

/** Adds an entry of the game on screen to the feed, with these events. */
function record(snapshot: Snapshot, seq: number, command: string, events: unknown[], dead?: string[]): void {
  const entry = gameEntry(seq, command, events);
  if (entry.kind !== 'game') throw new Error('Not a game entry.');
  entry.session_id = gameOf(snapshot).session_id;
  if (dead !== undefined)
    entry.dead_on_arrival = dead.map((name) => ({ id: member(snapshot, name).id, name }));
  snapshot.feed.entries.push(entry);
}

const entered = (location_kind: 'town' | 'dungeon') => ({
  event_type: 'location_entered',
  code: 'session.location.entered',
  visibility: 'player',
  location_kind,
  name: 'Somewhere',
});

/** Adds the party's return to the feed, with these events after the arrival. */
function comeHome(snapshot: Snapshot, events: unknown[], dead: string[] = []): void {
  record(snapshot, 950, 'travel_to_town', [entered('town'), ...events], dead);
}

const AWARD = {
  event_type: 'adventure_xp_award',
  code: 'session.xp.awarded',
  visibility: 'player',
  treasure_xp: 900,
  monster_xp: 45,
  share: 236,
  survivors: ['character-0001', 'character-0002'],
};
const GAINED = {
  event_type: 'xp_awarded',
  code: 'character.xp.awarded',
  visibility: 'player',
  character_id: 'character-0002',
  award: 236,
  modified_award: 247,
  gained: 247,
};

const gained = (character_id: string, gain: number) => ({ ...GAINED, character_id, gained: gain });
const leveled = (character_id: string) => ({
  event_type: 'leveled_up',
  code: 'character.leveled_up',
  visibility: 'player',
  character_id,
  new_level: 4,
  hp_gained: 5,
  gain: { level: 4, hit_points_gained: 5 },
});

function setup(snapshot: Snapshot) {
  const api = createFakeApi();
  stubCatalog(api, ADVENTURES);
  const rendered = renderWithTable(
    <>
      <TownStage />
      <ActionBar aria-label="Party actions">
        <TownActions />
      </ActionBar>
    </>,
    { snapshot, api },
  );
  return { ...rendered, game: gameOf(snapshot) };
}

function returnCard(): HTMLElement {
  return screen.getByRole('region', { name: 'Back in Hollin Ferry' });
}

beforeEach(() => {
  localStorage.clear();
  useTownUi.getState().reset();
  resetDungeonCache();
});

describe("the return's card", () => {
  it('has the experience by its source, who gained it, and the fallen, and leaves who is hurt to the checklist', () => {
    const snapshot = home();
    comeHome(snapshot, [AWARD, GAINED], ['Osric']);
    Object.assign(member(snapshot, 'Osric'), { conditions: ['dead'], current_hp: 0 });
    const brenna = member(snapshot, 'Brenna');
    brenna.current_hp = brenna.max_hp - 1;
    setup(snapshot);
    const card = returnCard();
    expect(within(card).getByText('From treasure').nextSibling).toHaveTextContent('900');
    expect(within(card).getByText('From monsters').nextSibling).toHaveTextContent('45');
    expect(within(card).getByText('Wren').closest('li')).toHaveTextContent(/^Wren[^0-9]*\+247$/);
    expect(within(card).getByText('Dead on arrival')).toBeInTheDocument();
    expect(within(card).getByText('Osric')).toBeInTheDocument();
    expect(within(card).queryByText(/hurt/)).not.toBeInTheDocument();
    // The card names Osric, so the checklist doesn't name him again.
    expect(screen.getByText('Brenna is hurt.')).toBeInTheDocument();
  });

  it('names the dead of the arrival after one of them has left the party, and nobody when the entry says nothing', () => {
    const snapshot = home();
    comeHome(snapshot, [AWARD, GAINED], ['Osric']);
    const { view } = gameOf(snapshot);
    view.party = view.party.filter((each) => each.name !== 'Osric');
    const first = setup(snapshot);
    expect(within(returnCard()).getByText('Osric')).toBeInTheDocument();
    first.unmount();
    const old = home();
    record(old, 950, 'travel_to_town', [entered('town'), AWARD, GAINED]);
    Object.assign(member(old, 'Osric'), { conditions: ['dead'], current_hp: 0 });
    setup(old);
    expect(within(returnCard()).queryByText('Dead on arrival')).not.toBeInTheDocument();
  });

  it('names the town with no way back in a game with a map, where the party can enter a town for the first time', () => {
    const snapshot = home();
    comeHome(snapshot, [AWARD, GAINED]);
    gameOf(snapshot).view.travel = travelView('0404', { town_id: 'hollin' });
    setup(snapshot);
    expect(screen.getByRole('region', { name: 'In Hollin Ferry' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Back in Hollin Ferry' })).not.toBeInTheDocument();
  });

  it('has one gain for each survivor, and leaves what a trigger grants in the same command to the story', () => {
    const snapshot = home();
    comeHome(snapshot, [
      { ...AWARD, treasure_xp: 400, share: 200 },
      gained('character-0001', 160),
      gained('character-0002', 200),
      gained('character-0001', 2239),
      leveled('character-0001'),
      gained('character-0002', 3500),
      leveled('character-0002'),
    ]);
    setup(snapshot);
    const card = returnCard();
    expect(
      within(card)
        .getAllByText(/^\+/)
        .map((gain) => gain.textContent),
    ).toEqual(['+160', '+200']);
    expect(card).not.toHaveTextContent(/level/i);
  });

  it('gives nobody a gain from an award too small to divide', () => {
    const snapshot = home();
    comeHome(snapshot, [
      { ...AWARD, treasure_xp: 1, monster_xp: 0, share: 0 },
      gained('character-0001', 2399),
      gained('character-0002', 3000),
    ]);
    setup(snapshot);
    expect(within(returnCard()).queryByText(/^\+/)).not.toBeInTheDocument();
  });

  it('never shows the award of an expedition before the one that is open', () => {
    const snapshot = home();
    record(
      snapshot,
      950,
      'travel_to_town',
      [entered('town'), AWARD, GAINED, entered('dungeon'), entered('town')],
      [],
    );
    setup(snapshot);
    expect(screen.queryByRole('region', { name: 'Back in Hollin Ferry' })).not.toBeInTheDocument();
  });

  it('comes again with the award when the expedition ends later, with no time and nobody dead', async () => {
    const snapshot = home();
    comeHome(snapshot, [], ['Osric']);
    const first = setup(snapshot);
    await first.user.click(within(returnCard()).getByRole('button', { name: 'Close' }));
    first.unmount();
    record(snapshot, 960, 'end_expedition', [AWARD, GAINED]);
    setup(snapshot);
    const card = screen.getByRole('region', { name: 'Expedition experience' });
    expect(within(card).queryByText('Experience')).not.toBeInTheDocument();
    expect(within(card).getByText('From treasure')).toBeInTheDocument();
    expect(within(card).queryByText('Dead on arrival')).not.toBeInTheDocument();
  });

  it('has the award of a restored game, which has no arrival', () => {
    const snapshot = home();
    record(snapshot, 960, 'end_expedition', [AWARD, GAINED]);
    setup(snapshot);
    const card = screen.getByRole('region', { name: 'Expedition experience' });
    expect(within(card).getByText('+247')).toBeInTheDocument();
  });

  it('leaves out a source that brought nothing, and has no card for a return that brought nothing at all', () => {
    const snapshot = home();
    comeHome(snapshot, [{ ...AWARD, monster_xp: 0 }, GAINED]);
    const first = setup(snapshot);
    expect(within(returnCard()).queryByText('From monsters')).not.toBeInTheDocument();
    first.unmount();
    const empty = home();
    comeHome(empty, []);
    setup(empty);
    expect(screen.queryByRole('region', { name: 'Back in Hollin Ferry' })).not.toBeInTheDocument();
  });

  it('stays closed once the reader closes it, and keeps focus on the square', async () => {
    const snapshot = home();
    comeHome(snapshot, [AWARD]);
    const first = setup(snapshot);
    await first.user.click(within(returnCard()).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: 'Back in Hollin Ferry' })).not.toBeInTheDocument();
    await waitFor(() => expect(document.body).not.toHaveFocus());
    first.unmount();
    setup(snapshot);
    expect(screen.queryByRole('region', { name: 'Back in Hollin Ferry' })).not.toBeInTheDocument();
  });

  it('goes when the party has set out since, and never shows a return from another game', () => {
    const snapshot = home();
    comeHome(snapshot, [AWARD]);
    record(snapshot, 951, 'enter_dungeon', [entered('dungeon')]);
    const first = setup(snapshot);
    expect(screen.queryByRole('region', { name: 'Back in Hollin Ferry' })).not.toBeInTheDocument();
    first.unmount();
    const other = home();
    other.feed.entries.push(gameEntry(950, 'travel_to_town', [AWARD]));
    setup(other);
    expect(screen.queryByRole('region', { name: 'Back in Hollin Ferry' })).not.toBeInTheDocument();
  });
});

describe('the temple for a party that is home hurt', () => {
  it('opens on the first member the temple can treat, and offers the sale where the party is short', async () => {
    const snapshot = home();
    const { view } = gameOf(snapshot);
    view.town_healing_funds_gp = 5;
    const refusal = { code: 'town.healing.no_effect', params: { reason: 'full_hp' } };
    view.town_healing_rejections = Object.fromEntries(
      view.party.map((patient) => [
        patient.id,
        Object.fromEntries(
          Object.keys(view.town_healing_prices ?? {}).map((service) => [
            service,
            patient.name === 'Wren' && service === 'cure_light_wounds' ? [] : [refusal],
          ]),
        ),
      ]),
    ) as typeof view.town_healing_rejections;
    view.town_healing_mode_rejections = {};
    member(snapshot, 'Wren').current_hp = 1;
    giveValuables(snapshot, 'Brenna', [{ id: 'gem-1', kind: 'gem', name: 'Ruby', value: 50 }]);
    const { user } = setup(snapshot);
    await user.click(screen.getByRole('button', { name: 'Go to the temple' }));
    const patients = await screen.findByRole('group', { name: 'Patient' });
    const [brenna, wren] = within(patients).getAllByRole('button');
    // The patients keep the marching order.
    expect(brenna).toHaveTextContent('Brenna');
    expect(brenna).toHaveAttribute('aria-pressed', 'false');
    expect(wren).toHaveTextContent('Wren');
    expect(wren).toHaveAttribute('aria-pressed', 'true');
    const cure = screen.getByRole('button', { name: 'Buy cure light wounds for Wren' });
    expect(cure).toHaveAttribute('aria-disabled', 'true');
    expect(cure).toHaveAccessibleDescription('The party can pay 5 gp.');
    await user.click(screen.getByRole('button', { name: 'Sell treasure' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Treasure buyer' })).toHaveFocus();
  });

  it('offers no sale to a party with nothing to sell', async () => {
    const snapshot = home();
    gameOf(snapshot).view.town_healing_funds_gp = 5;
    member(snapshot, 'Wren').current_hp = 1;
    const { user } = setup(snapshot);
    await user.click(screen.getByRole('button', { name: 'Go to the temple' }));
    await screen.findByRole('group', { name: 'Patient' });
    expect(screen.queryByRole('button', { name: 'Sell treasure' })).not.toBeInTheDocument();
  });
});

describe('spells before setting out', () => {
  async function openSetOut(snapshot: Snapshot) {
    const rendered = setup(snapshot);
    await rendered.user.click(screen.getByRole('button', { name: 'Set out' }));
    const dialog = await screen.findByRole('dialog', { name: /^Set out for/ });
    return { ...rendered, dialog };
  }

  /** Accepts every command, and lets the caster prepare once the party has slept. */
  function play(api: ReturnType<typeof createFakeApi>, store: ReturnType<typeof setup>['store']) {
    api.sendCommand.mockImplementation((_table, command) => {
      const now = store.getState().game;
      if (!now) throw new Error('No game.');
      const party = structuredClone(now.view.party);
      if (command.command_type === 'rest')
        for (const caster of party)
          Object.assign(caster, { needs_sleep_to_prepare: false, can_prepare_now: true });
      return Promise.resolve(accepted(now, [], { party }));
    });
  }

  it('rests, prepares the only spell, and sets out, in that order', async () => {
    const snapshot = home();
    makeCaster(snapshot, 'Wren', 'magic_user', { book: 1 });
    gameOf(snapshot).view.spell_levels = { sleep: 1 };
    const { api, store, user, dialog } = await openSetOut(snapshot);
    play(api, store);
    expect(within(dialog).getByRole('checkbox', { name: 'Prepare spells first' })).toBeChecked();
    expect(within(dialog).getByText('The party rests overnight.')).toBeInTheDocument();
    expect(within(dialog).getByText(/^Wren prepares /)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Set out' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(3));
    expect(api.sendCommand.mock.calls.map((call) => call[1])).toEqual([
      { command_type: 'rest', kind: 'night' },
      { command_type: 'prepare_spells', character_id: 'character-0002', selections: [{ spell_id: 'sleep' }] },
      { command_type: 'enter_dungeon', dungeon_id: 'priory' },
    ]);
  });

  it('only sets out when the reader turns that off', async () => {
    const snapshot = home();
    makeCaster(snapshot, 'Wren', 'magic_user', { book: 1 });
    const { api, store, user, dialog } = await openSetOut(snapshot);
    play(api, store);
    await user.click(within(dialog).getByRole('checkbox', { name: 'Prepare spells first' }));
    await user.click(within(dialog).getByRole('button', { name: 'Set out' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({
      command_type: 'enter_dungeon',
      dungeon_id: 'priory',
    });
  });

  it('keeps the party in town, with the reason, when a step is refused', async () => {
    const snapshot = home();
    makeCaster(snapshot, 'Wren', 'magic_user', { book: 1 });
    const { api, game, user, dialog } = await openSetOut(snapshot);
    api.sendCommand.mockResolvedValue(refused(game, 'session.command.wrong_mode', { mode: 'exploring' }));
    await user.click(within(dialog).getByRole('button', { name: 'Set out' }));
    expect(await within(dialog).findByText("Can't set out")).toBeInTheDocument();
    expect(api.sendCommand).toHaveBeenCalledTimes(1);
  });

  describe('in a game with a map', () => {
    /** The town on its hex of the map. */
    function onMap(
      rejections: Array<{ code: string; params: Record<string, string | number> }> = [],
    ): Snapshot {
      const snapshot = home();
      const game = gameOf(snapshot);
      game.view.travel = travelView('0404', { town_id: 'alder', set_out_rejections: rejections });
      game.commands.push({ command_type: 'set_out', kind: 'play', class: 'party', member_field: null });
      return snapshot;
    }
    async function openOnMap(snapshot: Snapshot) {
      const rendered = setup(snapshot);
      await rendered.user.click(screen.getByRole('button', { name: 'Set out' }));
      return { ...rendered, dialog: await screen.findByRole('dialog', { name: 'Set out?' }) };
    }
    const types = (api: ReturnType<typeof createFakeApi>) =>
      api.sendCommand.mock.calls.map(([, command]) => command);

    it('sets out onto the map with no dungeon to choose', async () => {
      const { api, store, user, dialog } = await openOnMap(onMap());
      play(api, store);
      expect(within(dialog).queryByRole('radio')).toBeNull();
      expect(dialog).not.toHaveTextContent('priory');
      await user.click(within(dialog).getByRole('button', { name: 'Set out' }));
      await waitFor(() => expect(types(api)).toEqual([{ command_type: 'set_out' }]));
    });

    it('checks again after the rest, and sends nothing for a party that has a reason to stay', async () => {
      const snapshot = onMap();
      makeCaster(snapshot, 'Wren', 'magic_user', { book: 1 });
      gameOf(snapshot).view.spell_levels = { sleep: 1 };
      const { api, store, user, dialog } = await openOnMap(snapshot);
      play(api, store);
      const answer = api.sendCommand.getMockImplementation();
      api.sendCommand.mockImplementation((table, command, ...rest) => {
        const game = store.getState().game;
        if (command.command_type === 'prepare_spells' && game?.view.travel)
          game.view.travel.set_out_rejections = [{ code: 'travel.party.immobile', params: {} }];
        if (answer === undefined) throw new Error('No answer.');
        return answer(table, command, ...rest);
      });
      await user.click(within(dialog).getByRole('button', { name: 'Set out' }));
      const button = within(dialog).getByRole('button', { name: 'Set out' });
      await waitFor(() => expect(button).toHaveAttribute('aria-disabled', 'true'));
      expect(button).toHaveAccessibleDescription(/./);
      expect(within(dialog).queryByRole('alert')).toBeNull();
      expect(within(dialog).queryByText("Can't set out")).toBeNull();
      expect(types(api).map(({ command_type }) => command_type)).toEqual(['rest', 'prepare_spells']);
    });

    it('sends nothing once the party has another caller, and says who may lead it', async () => {
      const snapshot = onMap();
      makeCaster(snapshot, 'Wren', 'magic_user', { book: 1 });
      gameOf(snapshot).view.spell_levels = { sleep: 1 };
      snapshot.table.kind = 'refereed';
      snapshot.table.settings.party_control = 'caller';
      snapshot.table.settings.caller_user_id = snapshot.user.id;
      const { api, store, user, dialog } = await openOnMap(snapshot);
      play(api, store);
      const answer = api.sendCommand.getMockImplementation();
      api.sendCommand.mockImplementation(async (table, command, ...rest) => {
        if (answer === undefined) throw new Error('No answer.');
        const result = await answer(table, command, ...rest);
        const open = store.getState().table;
        if (command.command_type === 'prepare_spells' && open !== null)
          store.setState({ table: { ...open, settings: { ...open.settings, caller_user_id: null } } });
        return result;
      });
      await user.click(within(dialog).getByRole('button', { name: 'Set out' }));
      const button = within(dialog).getByRole('button', { name: 'Set out' });
      await waitFor(() => expect(button).toHaveAccessibleDescription('The party has no caller.'));
      expect(within(dialog).queryByRole('alert')).toBeNull();
      expect(types(api).map(({ command_type }) => command_type)).toEqual(['rest', 'prepare_spells']);
    });

    it('sends nothing once a friend has led the party out, and says that the party left', async () => {
      const snapshot = onMap();
      makeCaster(snapshot, 'Wren', 'magic_user', { book: 1 });
      gameOf(snapshot).view.spell_levels = { sleep: 1 };
      const { api, store, user, dialog } = await openOnMap(snapshot);
      play(api, store);
      const answer = api.sendCommand.getMockImplementation();
      api.sendCommand.mockImplementation(async (table, command, ...rest) => {
        if (answer === undefined) throw new Error('No answer.');
        const result = await answer(table, command, ...rest);
        if (command.command_type !== 'prepare_spells') return result;
        const game = { ...result.game, revision: result.game.revision + 1, mode: 'traveling' };
        game.view = { ...game.view, mode: 'traveling', location: { kind: 'wilderness' } };
        return { ...result, game };
      });
      await user.click(within(dialog).getByRole('button', { name: 'Set out' }));
      await waitFor(() => expect(types(api)).toHaveLength(2));
      await waitFor(() =>
        expect(JSON.stringify(useMapFeedback.getState())).toContain('The party leaves town.'),
      );
      expect(types(api).map(({ command_type }) => command_type)).toEqual(['rest', 'prepare_spells']);
    });

    it('shows the map from the town, for reading', async () => {
      const { user } = setup(onMap());
      await user.click(screen.getByRole('button', { name: 'Map' }));
      const dialog = await screen.findByRole('dialog', { name: 'The marsh' });
      const map = await within(dialog).findByRole('application');
      await waitFor(() => expect(map).toHaveFocus());
      expect(within(dialog).getAllByRole('button', { name: 'Close' })).toHaveLength(1);
    });
  });

  it('sets out once a caster with a choice has prepared', async () => {
    const snapshot = home();
    makeCaster(snapshot, 'Wren', 'magic_user', { book: 2, slots: [1] });
    gameOf(snapshot).view.spell_levels = { sleep: 1, 'spell-1': 1 };
    const { api, store, user, dialog } = await openSetOut(snapshot);
    play(api, store);
    await user.click(within(dialog).getByRole('button', { name: 'Set out' }));
    const chooser = await screen.findByRole('dialog', { name: /Wren/ });
    const [add] = within(chooser).getAllByRole('button', { name: /^(Add|Increase|One more|More)/ });
    if (!add) throw new Error('No button that adds a spell.');
    await user.click(add);
    await user.click(within(chooser).getByRole('button', { name: 'Prepare spells' }));
    await waitFor(() =>
      expect(api.sendCommand.mock.calls.map((call) => call[1].command_type)).toEqual([
        'rest',
        'prepare_spells',
        'enter_dungeon',
      ]),
    );
  });

  it('asks a caster with a choice after the rest, and stays in town when the reader closes that', async () => {
    const snapshot = home();
    makeCaster(snapshot, 'Wren', 'magic_user', { book: 2, slots: [1] });
    const { api, store, user, dialog } = await openSetOut(snapshot);
    play(api, store);
    expect(within(dialog).getByText('Wren chooses spells after the rest.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Set out' }));
    const chooser = await screen.findByRole('dialog', { name: /Wren/ });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(chooser).not.toBeInTheDocument());
    expect(api.sendCommand.mock.calls.map((call) => call[1].command_type)).toEqual(['rest']);
    expect(screen.getByRole('dialog', { name: /^Set out for/ })).toBeInTheDocument();
  });
});

describe('friends in town', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('says in the dialog which place a friend has open', async () => {
    const snapshot = home();
    offer(snapshot, [{ kind: 'outfitter', name: "Pell's counter", description: '' }]);
    const { user, store } = setup(snapshot);
    const friend = snapshot.table.members.find((other) => other.user_id !== snapshot.user.id);
    if (!friend) throw new Error('No friend.');
    act(() =>
      store.setState({
        activities: [
          { user_id: friend.user_id, activity: { kind: 'town_place', place: 'outfitter', service: 0 } },
        ],
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Set out' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(`${friend.name} is in Pell's counter.`)).toBeInTheDocument();
  });

  it('has a plain name for a place that the town names after a person or not at all', async () => {
    const snapshot = home();
    offer(snapshot, [
      { kind: 'temple', name: 'Chapel of the Reed', description: '' },
      { kind: 'treasure_buyer', name: 'Ada Marl, gem buyer', description: '' },
    ]);
    const { user, store } = setup(snapshot);
    const friend = snapshot.table.members.find((other) => other.user_id !== snapshot.user.id);
    if (!friend) throw new Error('No friend.');
    const open = (place: 'treasure' | 'temple' | 'retainers', service: number | null) =>
      act(() =>
        store.setState({
          activities: [{ user_id: friend.user_id, activity: { kind: 'town_place', place, service } }],
        }),
      );
    await user.click(screen.getByRole('button', { name: 'Set out' }));
    const dialog = await screen.findByRole('dialog');
    open('treasure', 1);
    expect(within(dialog).getByText(`${friend.name} is at Ada Marl, gem buyer.`)).toBeInTheDocument();
    open('temple', null);
    expect(within(dialog).getByText(`${friend.name} is in the temple.`)).toBeInTheDocument();
    open('retainers', null);
    expect(within(dialog).queryByText(new RegExp(`^${friend.name} is in`))).not.toBeInTheDocument();
  });

  it('tells the others which place is open, again every 5 seconds, and when it closes', () => {
    vi.useFakeTimers();
    const snapshot = home();
    offer(snapshot, [{ kind: 'outfitter', name: "Pell's counter", description: '' }]);
    const { store } = setup(snapshot);
    const sendActivity = vi.fn();
    act(() => store.setState({ sendActivity }));
    act(() => useTownUi.getState().setSection('outfitter', 0));
    const open = { kind: 'town_place', place: 'outfitter', service: 0 };
    expect(sendActivity.mock.calls).toEqual([[open]]);
    act(() => vi.advanceTimersByTime(5000));
    expect(sendActivity.mock.calls).toEqual([[open], [open]]);
    act(() => useTownUi.getState().setSection('square'));
    expect(sendActivity.mock.calls.at(-1)).toEqual([null]);
  });

  it('says on a map who led the party out of which town, on the hex and in the dungeon after it', async () => {
    const snapshot = home();
    gameOf(snapshot).view.travel = travelView('0404', { town_id: 'alder' });
    const { store } = renderWithTable(<SetOutCard />, { snapshot });
    const friend = snapshot.table.members.find((other) => other.user_id !== snapshot.user.id);
    if (!friend) throw new Error('No friend.');
    act(() => useTownUi.getState().setSection('outfitter', 0));
    const game = gameOf(snapshot);
    const entry = {
      ...gameEntry(990, 'set_out', []),
      user_id: friend.user_id,
      session_id: game.session_id,
      names: { members: {}, groups: {}, monsters: {}, items: {}, towns: { '0404': 'Alder' } },
    } as FeedEntry;
    const move = (mode: string, kind: 'wilderness' | 'dungeon', revision: number) =>
      act(() =>
        store.getState().receiveGame({
          ...game,
          mode,
          revision: game.revision + revision,
          view: { ...game.view, mode, location: { ...game.view.location, kind } },
        }),
      );
    act(() => store.setState((state) => ({ feed: [...state.feed, entry] })));
    move('traveling', 'wilderness', 1);
    const text = `${friend.name} leads the party out of Alder.`;
    expect(await screen.findByText(text)).toBeInTheDocument();
    move('exploring', 'dungeon', 2);
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('says who set out while the reader was in a shop, and that the cart was not bought', async () => {
    const snapshot = home();
    const api = createFakeApi();
    stubCatalog(api, ADVENTURES);
    const { store, user } = renderWithTable(<SetOutCard />, { snapshot, api });
    const friend = snapshot.table.members.find((other) => other.user_id !== snapshot.user.id);
    if (!friend) throw new Error('No friend.');
    act(() => {
      useTownUi.getState().setSection('outfitter', 0);
      useTownUi.setState({ carts: { 'character-0001': { rope: 1 } } });
    });
    const dungeon = gameOf(fixtureSnapshot('exploring', 'player'));
    const entry = { ...gameEntry(990, 'enter_dungeon', []), user_id: friend.user_id };
    const game = gameOf(snapshot);
    act(() => {
      store.setState((state) => ({ feed: [...state.feed, entry] }));
      store.getState().receiveGame({ ...dungeon, session_id: game.session_id, revision: game.revision + 1 });
    });
    expect(await screen.findByText(new RegExp(`^${friend.name} set out for `))).toHaveTextContent(
      "You don't buy the items in your cart.",
    );
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText(/set out for/)).not.toBeInTheDocument();
  });
});
