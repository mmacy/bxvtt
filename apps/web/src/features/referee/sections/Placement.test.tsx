import { act, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import bell from '../../../../../../adventures/the-drowned-bell.json';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { RefereePanel } from '../RefereePanel';
import { commandResult, refereeApi, restored } from '../testing/helpers';
import { SectionAlone } from '../testing/SectionAlone';
import { QuickActions } from './QuickActions';

type Cell = [number, number];

const KITCHEN: Cell = [3, 16];
const KITCHEN_DOORWAY: Cell = [2, 14];

/**
 * The Drowned Bell with a kitchen that has a repeatable trigger, a quest that fails when the party enters it, and an
 * area on the second level with the kitchen's ID.
 */
function adventure() {
  const document = structuredClone(bell.payload) as unknown as {
    triggers: Array<Record<string, unknown> & { id: string }>;
    quests: Array<Record<string, unknown> & { id: string }>;
    dungeons: Array<{ levels: Array<{ areas: Array<{ id: string; name: string; cells: Cell[] }> }> }>;
  };
  const entered = { pattern_type: 'area_entered', dungeon_id: 'priory', level_number: 1, area_id: 'kitchen' };
  const landing = document.triggers.find((t) => t.id === 'landing');
  const quest = document.quests.find((q) => q.id === 'red_thumbs');
  const below = document.dungeons[0]?.levels[1]?.areas[0];
  if (!landing || !quest || !below) throw new Error('The Drowned Bell changed.');
  below.id = 'kitchen';
  below.name = 'Lower scullery';
  document.triggers.push({
    ...landing,
    id: 'ovens',
    name: 'Ovens',
    when: entered,
    repeatable: true,
    consequences: [{ command_type: 'set_flag', key: 'ovens', value: true }],
    narrative: null,
  });
  quest.failure = { pattern: entered, conditions: [] };
  return document;
}

/** The snapshot with the party on a cell of the first level, before it has met anything in the area. */
function standingAt([x, y]: Cell, change?: (snapshot: Snapshot) => void): Snapshot {
  const snapshot = fixtureSnapshot('exploring', 'referee');
  const referee = snapshot.game?.referee;
  if (!referee) throw new Error('no referee state');
  const { location } = referee.dungeon_state;
  referee.dungeon_state.location = { ...location, level_number: 1, position: [x, y] };
  const quest = referee.quests.red_thumbs;
  if (quest) quest.status = 'active';
  change?.(snapshot);
  return snapshot;
}

/** Renders the quick actions with the party on `from`. A placement lands it on `to`, with the change a test needs. */
function renderActions(
  from: Cell,
  to: Cell,
  change?: (snapshot: Snapshot) => void,
  ui = <SectionAlone section={QuickActions} />,
) {
  const api = refereeApi();
  api.getAdventureDocument.mockResolvedValue(adventure() as unknown as Record<string, unknown>);
  api.sendCommand.mockResolvedValue(commandResult(standingAt(to, change)));
  return { ...renderWithTable(ui, { snapshot: standingAt(from), api }), api };
}

async function placeInKitchen(user: UserEvent) {
  await user.click(screen.getByRole('button', { name: /Place the party/ }));
  await user.click(await screen.findByRole('combobox', { name: 'Area' }));
  await user.click(await screen.findByRole('option', { name: /^Kitchen/ }));
  await user.click(screen.getByRole('button', { name: 'Place party' }));
}

const arrival = () => screen.findByRole('group', { name: 'Arrival actions' });

describe('placing the party in an area', () => {
  it('offers only the monsters when the party came from elsewhere, so no trigger fires twice', async () => {
    const { user } = renderActions([14, 22], KITCHEN);
    await placeInKitchen(user);
    const panel = await arrival();
    expect(panel).toHaveTextContent("The room's monsters appear when the party moves inside it");
    expect(
      within(panel)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Spawn 2 fire beetles']);
  }, 15_000);

  it('offers every follow-up when the party was already in the area, because nothing ran', async () => {
    const { user } = renderActions(KITCHEN_DOORWAY, KITCHEN);
    await placeInKitchen(user);
    const panel = await arrival();
    expect(panel).toHaveTextContent('The party was already in the kitchen, so nothing happened on arrival.');
    for (const name of ['Spawn 2 fire beetles', 'Fire trigger', /^Fail/])
      expect(within(panel).getByRole('button', { name })).toBeVisible();
  }, 15_000);

  it.each([
    ['once the party has met the monsters', 'priory:1:kitchen', KITCHEN],
    ['when a trigger moved the party on', null, [14, 22] as Cell],
  ])(
    'shows no panel %s',
    async (_, met, to) => {
      const { user, api } = renderActions([14, 22], to, (snapshot) => {
        if (snapshot.game?.referee) snapshot.game.referee.dungeon_state.entry_checked_area = met;
      });
      await placeInKitchen(user);
      await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
      expect(await screen.findByRole('button', { name: 'Close' })).toBeVisible();
      expect(screen.queryByRole('group', { name: 'Arrival actions' })).toBeNull();
    },
    15_000,
  );

  it('places the party on the level you choose when two levels have an area with the same ID', async () => {
    const { user, api } = renderActions([14, 22], KITCHEN);
    await user.click(screen.getByRole('button', { name: /Place the party/ }));
    await user.click(await screen.findByRole('combobox', { name: 'Area' }));
    await user.keyboard('scullery');
    await user.click(await screen.findByRole('option', { name: /^Lower scullery/ }));
    await user.click(screen.getByRole('button', { name: 'Place party' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
    expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({ location: { level_number: 2 } });
  }, 15_000);

  it('shows the line for a failed quest however long the result is', async () => {
    const { user, api } = renderActions([14, 22], KITCHEN);
    const flags = [1, 2, 3, 4, 5, 6].map((n) => ({
      event_type: 'flag_set',
      code: 'session.flag.set',
      visibility: 'referee' as const,
      key: `flag_${n}`,
      value: true,
    }));
    const failed = {
      event_type: 'quest_failed',
      code: 'session.quest.failed',
      visibility: 'player' as const,
      quest_id: 'red_thumbs',
      name: 'The Red Thumbs',
      narrative: null,
      speaker: null,
    };
    api.sendCommand.mockResolvedValue(
      commandResult(standingAt(KITCHEN), { events: [...flags, failed] as never }),
    );
    await placeInKitchen(user);
    expect(await screen.findByText('Quest failed: The Red Thumbs.')).toBeVisible();
    expect(screen.getByText('2 more events.')).toBeVisible();
  }, 15_000);
});

describe('placing the party in town', () => {
  const openTown = async (user: UserEvent) => {
    await user.click(screen.getByRole('button', { name: /Place the party/ }));
    await user.click(await screen.findByRole('radio', { name: 'Town' }));
  };
  const inTown = async (
    change: (snapshot: Snapshot) => void,
    ui = <SectionAlone section={QuickActions} />,
  ) => {
    const api = refereeApi();
    api.getAdventureDocument.mockResolvedValue(adventure() as unknown as Record<string, unknown>);
    api.sendCommand.mockResolvedValue(commandResult(standingAt(KITCHEN, change)));
    const rendered = renderWithTable(ui, { snapshot: standingAt(KITCHEN, change), api });
    if (ui.type === RefereePanel)
      await rendered.user.click(screen.getByRole('tab', { name: 'Quick actions' }));
    await openTown(rendered.user);
    return { ...rendered, api };
  };
  const place = (user: UserEvent) => user.click(screen.getByRole('button', { name: 'Place party' }));
  const open = (snapshot: Snapshot, party_fallen = false) => {
    if (snapshot.game) Object.assign(snapshot.game.view, { expedition_open: true, party_fallen });
  };

  it('ends the expedition only when the referee says so', async () => {
    const { user, api } = await inTown(open);
    const box = screen.getByRole('checkbox', { name: 'End the expedition' });
    expect(box).not.toBeChecked();
    await place(user);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    await user.click(box);
    await place(user);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(2));
    expect(api.sendCommand.mock.calls.map(([, command]) => command)).toEqual([
      { command_type: 'place_party', location: { kind: 'town' } },
      { command_type: 'place_party', location: { kind: 'town' }, ends_expedition: true },
    ]);
  }, 15_000);

  it('forgets the choice and the result when the party sets out again with the form open', async () => {
    const { user, api, store } = await inTown(open);
    /** Moves the game on, as a command from someone else does. */
    const now = (kind: 'town' | 'dungeon', expedition_open: boolean) =>
      act(() => {
        const { game } = store.getState();
        if (!game) throw new Error('No game.');
        const location = { ...game.view.location, kind } as typeof game.view.location;
        store.setState({ game: { ...game, view: { ...game.view, location, expedition_open } } });
      });
    api.sendCommand.mockImplementation(() =>
      Promise.resolve(
        commandResult(
          standingAt(KITCHEN, (snapshot) => {
            if (!snapshot.game) return;
            Object.assign(snapshot.game.view, { expedition_open: false });
            Object.assign(snapshot.game.view.location, { kind: 'town' });
          }),
        ),
      ),
    );
    await user.click(screen.getByRole('checkbox', { name: 'End the expedition' }));
    await place(user);
    expect(await screen.findByRole('status')).toHaveTextContent('done');
    now('town', false);
    expect(screen.getByRole('status')).toHaveTextContent('done');
    now('dungeon', true);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'End the expedition' })).not.toBeChecked();
    await place(user);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(2));
    expect(api.sendCommand.mock.lastCall?.[1]).toEqual({
      command_type: 'place_party',
      location: { kind: 'town' },
    });
  }, 15_000);

  it('forgets the choice when a restored save opens another game with its own open expedition', async () => {
    const { user, api, store } = await inTown(open, <RefereePanel />);
    await user.click(screen.getByRole('checkbox', { name: 'End the expedition' }));
    screen.getByRole('checkbox', { name: 'End the expedition' }).focus();
    act(() => {
      const { game } = store.getState();
      if (!game) throw new Error('No game.');
      store.setState({ game: restored(game) });
    });
    // The form closes, and focus stays in the panel.
    expect(screen.queryByRole('button', { name: 'Place party' })).toBeNull();
    expect(screen.getByRole('tabpanel', { name: 'Quick actions' })).toHaveFocus();
    await openTown(user);
    expect(screen.getByRole('checkbox', { name: 'End the expedition' })).not.toBeChecked();
    await place(user);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(api.sendCommand.mock.lastCall?.[1]).toEqual({
      command_type: 'place_party',
      location: { kind: 'town' },
    });
  }, 15_000);

  it('forgets the choice when the referee picks another place', async () => {
    const { user } = await inTown(open);
    await user.click(screen.getByRole('checkbox', { name: 'End the expedition' }));
    await user.click(screen.getByRole('radio', { name: 'Area' }));
    await user.click(screen.getByRole('radio', { name: 'Town' }));
    expect(screen.getByRole('checkbox', { name: 'End the expedition' })).not.toBeChecked();
  }, 15_000);

  it('offers no end of an expedition that is over, or of a fallen party', async () => {
    const over = await inTown(() => {});
    expect(screen.queryByRole('checkbox', { name: 'End the expedition' })).toBeNull();
    over.unmount();
    await inTown((snapshot) => open(snapshot, true));
    expect(screen.queryByRole('checkbox', { name: 'End the expedition' })).toBeNull();
  }, 15_000);

  it('rescues a fallen party with no warning about a finished game', async () => {
    const { user, api } = await inTown((snapshot) => {
      if (snapshot.game) snapshot.game.mode = 'game_over';
    });
    await place(user);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
    expect(screen.queryByRole('alertdialog')).toBeNull();
  }, 15_000);
});

describe('Place party here in the key', () => {
  it('offers only the monsters after the party arrives from elsewhere', async () => {
    const { user } = renderActions([14, 22], KITCHEN, undefined, <RefereePanel />);
    await user.click(screen.getByRole('tab', { name: 'Adventure key' }));
    await user.click(await screen.findByRole('button', { name: /^6\s*Kitchen/ }));
    await user.click(await screen.findByRole('button', { name: 'Place party here' }));
    const panel = await arrival();
    expect(within(panel).queryByRole('button', { name: 'Fire trigger' })).toBeNull();
    expect(within(panel).getByRole('button', { name: 'Spawn 2 fire beetles' })).toBeVisible();
  }, 15_000);
});
