import type { EdgeView, Rejection } from '@bxvtt/shared/bxapi';
import type { CommandResult } from '@bxvtt/shared/protocol';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useCombatStage, useMapBus } from '@/app';
import { ActionBar } from '@/ui';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { addFeatureAtParty, addPileAtParty, partyCell, setRoomTrap } from '@/app/testing/views';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { ExploreActions } from './ExploreActions';
import { useMapFeedback } from './feedback';
import { MapStage } from './MapStage';
import { RECEDE_MS, ScenePanel } from './ScenePanel';

/** An edge's empty rejection maps. */
const NO_MAPS = { listen_rejections: {}, pick_lock_rejections: {} };

/** The action bar as the shell renders it, which the bar's buttons need for arrow-key navigation. */
function Bar() {
  return (
    <ActionBar aria-label="Party actions">
      <ExploreActions />
    </ActionBar>
  );
}

function exploring(role: 'player' | 'referee' = 'player') {
  const snapshot = fixtureSnapshot('exploring', role);
  const game = snapshot.game;
  if (game === null) throw new Error('The fixture has no game.');
  return { snapshot, game };
}

/** Puts a closed door on the north side of the party's cell, with `fields` on top. */
function addNorthDoor(snapshot: Snapshot, fields: Partial<EdgeView> = {}): void {
  const { level, position } = partyCell(snapshot);
  level.edges[`${position[0]},${position[1]}:north`] = {
    kind: 'door',
    door_open: false,
    door_wedged: false,
    trap_state: null,
    listen_rejections: {},
    pick_lock_rejections: {},
    ...fields,
  };
}

/** A rejection map: every member of the fixture party, with these codes for the members named. */
function rejectionMap(codes: Record<string, string[]>): Record<string, Rejection[]> {
  return Object.fromEntries(
    ['character-0001', 'character-0002', 'character-0003', 'character-0004'].map((id) => [
      id,
      (codes[id] ?? []).map((code) => ({ code, params: {} })),
    ]),
  );
}

function result(game: CommandResult['game'], fields: Partial<CommandResult> = {}): CommandResult {
  return {
    accepted: true,
    rejections: [],
    events: [],
    messages: [],
    mode: game.mode,
    ended: false,
    revision: game.revision,
    game,
    ...fields,
  };
}

describe('MapStage', () => {
  it('moves the party with the arrow keys while the map has focus, and leaves letters to the shortcuts', async () => {
    const { snapshot, game } = exploring();
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(result(game, { events: [] }));
    const { store } = renderWithTable(<MapStage />, { snapshot, api });
    const map = screen.getByRole('application', { name: /Dungeon map. The arrow keys/ });
    fireEvent.keyDown(map, { key: 'w', code: 'KeyW' });
    expect(api.sendCommand).not.toHaveBeenCalled();
    fireEvent.keyDown(map, { key: 'ArrowUp', code: 'ArrowUp' });
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        store.getState().tableId,
        { command_type: 'move_party', direction: 'north' },
        game.revision,
      ),
    );
  });

  it('turns the party with Alt and an arrow key', async () => {
    const { snapshot, game } = exploring();
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(result(game, { events: [] }));
    renderWithTable(<MapStage />, { snapshot, api });
    fireEvent.keyDown(screen.getByRole('application', { name: /Dungeon map/ }), {
      key: 'ArrowLeft',
      code: 'ArrowLeft',
      altKey: true,
    });
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'turn_party', facing: 'west' },
        game.revision,
      ),
    );
  });

  it('shows a refused move beside the party instead of a toast', async () => {
    const { snapshot, game } = exploring();
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(
      result(game, {
        accepted: false,
        rejections: [{ code: 'exploration.move.blocked', params: { direction: 'west' } }],
      }),
    );
    renderWithTable(<MapStage />, { snapshot, api });
    fireEvent.keyDown(screen.getByRole('application', { name: /Dungeon map/ }), {
      key: 'ArrowLeft',
      code: 'ArrowLeft',
    });
    // The live region repeats the line the map shows beside the party.
    await waitFor(() => expect(document.querySelector('[aria-live="polite"]:not(:empty)')).not.toBeNull());
    expect(screen.queryByRole('status', { name: /locked/i })).toBeNull();
    expect(document.body.textContent).toMatch(/west/i);
  });

  it('puts the party’s note under the party while the room card is open, so the card never covers it', () => {
    const { snapshot } = exploring();
    renderWithTable(
      <>
        <MapStage />
        <ScenePanel />
      </>,
      { snapshot },
    );
    expect(useMapFeedback.getState().sceneOpen).toBe(true);
    act(() => useMapFeedback.getState().say('The party can’t move because Tinks carries too much.'));
    expect(screen.getAllByText(/carries too much/)[0]?.className).toMatch(/messageBelow/);
    act(() => useMapFeedback.getState().setSceneOpen(false));
    expect(screen.getAllByText(/carries too much/)[0]?.className).not.toMatch(/messageBelow/);
  });

  it('leaves the arrow keys to pan the map for a player who isn’t the caller', () => {
    const { snapshot } = exploring();
    if (snapshot.game) snapshot.game.caller_user_id = null;
    snapshot.table.settings.caller_user_id = null;
    const api = createFakeApi();
    renderWithTable(<MapStage />, { snapshot, api });
    fireEvent.keyDown(screen.getByRole('application', { name: /^Dungeon map. With the pin/ }), {
      key: 'ArrowUp',
      code: 'ArrowUp',
    });
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('keeps the map’s chrome: theme, camera controls, and the scale', async () => {
    const { snapshot } = exploring();
    const { user } = renderWithTable(<MapStage />, { snapshot });
    expect(screen.getByRole('group', { name: 'Map view' })).toBeInTheDocument();
    // A narrow screen, as jsdom reports, starts with the minimap folded, and the choice sticks.
    await user.click(screen.getByRole('button', { name: 'Show minimap' }));
    expect(screen.getByText('1 square is 10 feet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Collapse minimap' }));
    expect(screen.getByRole('button', { name: 'Show minimap' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Parchment map' }));
    expect(screen.getByRole('radio', { name: 'Parchment map' })).toHaveAttribute('aria-checked', 'true');
  });

  it('says plainly when the party has no light, and offers the light actions', () => {
    const { snapshot } = exploring();
    renderWithTable(<MapStage />, { snapshot });
    expect(screen.getByText('The party has no light.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Light: The party has no light.' })).toHaveTextContent(
      'No light',
    );
  });

  it('tells a referee which map they see', () => {
    const { snapshot } = exploring('referee');
    renderWithTable(<MapStage />, { snapshot, preferences: { refereeLens: false } });
    expect(screen.getByText('Player view')).toBeInTheDocument();
  });

  it('answers a cell pick from another feature', async () => {
    const { snapshot } = exploring();
    renderWithTable(<MapStage />, { snapshot });
    const picked = useMapBus.getState().requestPick({ kind: 'cell', prompt: 'Pick a cell.' });
    // The map's canvas has no layout in this test, so the pick resolves through the bus directly.
    useMapBus.getState().fulfilPick({ kind: 'cell', dungeon_id: 'priory', level_number: 1, x: 14, y: 22 });
    await expect(picked).resolves.toEqual({
      kind: 'cell',
      dungeon_id: 'priory',
      level_number: 1,
      x: 14,
      y: 22,
    });
  });
});

describe('MapStage for keyboard and screen reader users', () => {
  it('lists the pins of the level with their notes, and pins the party’s square', async () => {
    const { snapshot } = exploring();
    snapshot.annotations = {
      dungeon_id: 'priory',
      level_number: 1,
      items: [
        {
          id: 'ann_1',
          kind: 'pin',
          dungeon_id: 'priory',
          level_number: 1,
          author_id: snapshot.user.id,
          created_at: '2026-11-22T05:18:28Z',
          x: 14.5,
          y: 21.5,
          text: 'Painted monks',
          color: '#e76742',
          visibility: 'everyone',
        },
      ],
    };
    const { user } = renderWithTable(<MapStage />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Pins: 1 on this level' }));
    const list = await screen.findByRole('list', { name: 'Pins on this level' });
    expect(within(list).getByText('Painted monks')).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: 'Show pin 1 on the map' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add pin at party' }));
    expect(await screen.findByRole('dialog', { name: 'Add pin' })).toBeInTheDocument();
  });

  it('announces another member’s ping politely, with their name', async () => {
    const { snapshot, game } = exploring();
    const { store } = renderWithTable(<MapStage />, { snapshot });
    const other = snapshot.table.members.find((member) => member.user_id !== snapshot.user.id);
    if (!other) throw new Error('No other member.');
    act(() => {
      store.getState().receive({
        type: 'ping',
        dungeon_id: 'priory',
        level_number: game.view.location.level_number ?? 1,
        x: 14.5,
        y: 21.5,
        user_id: other.user_id,
        at: '2026-11-22T05:18:30Z',
      });
    });
    expect(await screen.findByText(`${other.name} pinged the map.`)).toBeInTheDocument();
  });

  it('tells a referee only referees will see a private pin', async () => {
    const { snapshot } = exploring('referee');
    const { user } = renderWithTable(<MapStage />, { snapshot });
    await user.click(screen.getByRole('button', { name: /^Pins/ }));
    await user.click(await screen.findByRole('button', { name: 'Add pin at party' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add pin' });
    expect(within(dialog).getByText(/Everyone at the table can see/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Visible only to referees' }));
    expect(within(dialog).getByText(/Only referees can see this pin and its note/)).toBeInTheDocument();
  });

  it('names the light and its time in the same words as the party panel', () => {
    const { snapshot, game } = exploring();
    game.view.effects = [
      {
        character_id: 'character-0001',
        kind: 'light',
        remaining_rounds: 360,
        light_source: 'torch',
        in_hand: false,
      },
    ];
    renderWithTable(<MapStage />, { snapshot });
    expect(screen.getByText("Brenna's torch, about 6 turns left")).toBeInTheDocument();
  });
});

/** An authored cache on the party's cell, in reach, as the player view lists it. */
const CHEST = { id: 'feature:chest', description: 'An iron-bound chest stands against the wall.' };

/** Makes Ruth, the referee, the caller, so Sam can't send party commands such as taking treasure. */
function notTheCaller(snapshot: ReturnType<typeof exploring>['snapshot']) {
  const ruth = snapshot.table.members.find((member) => member.role === 'referee');
  if (!ruth) throw new Error('The fixture has no referee.');
  snapshot.table.settings.caller_user_id = ruth.user_id;
  if (snapshot.game) snapshot.game.caller_user_id = ruth.user_id;
}

describe('ScenePanel', () => {
  it('reads the area aloud: its name, its description, and what is here', () => {
    const { snapshot } = exploring();
    renderWithTable(<ScenePanel />, { snapshot });
    expect(screen.getByRole('heading', { name: 'Gatehouse stair' })).toBeInTheDocument();
    expect(screen.getByText(/A flight of worn steps runs down/)).toBeInTheDocument();
    expect(screen.getByText(/The statue is Saint Corvane/)).toBeInTheDocument();
  });

  it('shows no description block for an area with no description, such as a rolled room', () => {
    const { snapshot } = exploring();
    const { area } = partyCell(snapshot);
    if (area === null) throw new Error('The party is in a passage.');
    area.description = '';
    const { container } = renderWithTable(<ScenePanel />, { snapshot });
    expect(screen.getByRole('heading', { name: 'Gatehouse stair' })).toBeInTheDocument();
    expect(container.querySelector('[class*="sceneParchment"]')).toBeNull();
  });

  it('folds to its title bar while the fight’s summary is open, and expands above it on request (E-21)', async () => {
    const { snapshot } = exploring();
    const { user } = renderWithTable(<ScenePanel />, { snapshot });
    expect(screen.getByRole('button', { name: 'Collapse description' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    act(() => useCombatStage.getState().showAftermath(<p>The goblins are beaten</p>));
    const show = screen.getByRole('button', { name: 'Show description' });
    expect(show).toHaveAttribute('aria-expanded', 'false');
    await user.click(show);
    expect(screen.getByRole('button', { name: 'Collapse description' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    // Expanding by hand pins the card in this browser, which the other cases don't expect.
    localStorage.clear();
  });

  it('tells the map whether the card is open, and stops when it goes', async () => {
    const { snapshot } = exploring();
    const { user, unmount } = renderWithTable(<ScenePanel />, { snapshot });
    expect(useMapFeedback.getState().sceneOpen).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Collapse description' }));
    expect(useMapFeedback.getState().sceneOpen).toBe(false);
    unmount();
    expect(useMapFeedback.getState().sceneOpen).toBe(false);
    localStorage.clear();
  });

  it('gives an unkeyed place a neutral name', () => {
    const { snapshot } = exploring();
    const level = snapshot.game?.view.explored[0];
    if (level) level.areas = [];
    renderWithTable(<ScenePanel />, { snapshot });
    expect(screen.getByRole('heading', { name: 'On the way' })).toBeInTheDocument();
  });

  it('takes stairs and treasure from the panel', async () => {
    const { snapshot, game } = exploring();
    const { level, position } = partyCell(snapshot);
    level.transitions = [{ kind: 'stairs_down', position, side: null }];
    addFeatureAtParty(snapshot, CHEST);
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(result(game, { events: [] }));
    const { user } = renderWithTable(<ScenePanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Go down the stairs' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'use_stairs' },
        game.revision,
      ),
    );
    expect(screen.getByText(CHEST.description)).toBeInTheDocument();
    const take = screen.getByRole('button', { name: 'Take' });
    expect(take).toHaveAccessibleDescription(CHEST.description);
    await user.click(take);
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'take_treasure', feature_id: 'feature:chest' },
        game.revision,
      ),
    );
  });

  it('keeps Take for a player who isn’t the caller, disabled with the reason', () => {
    const { snapshot } = exploring();
    addFeatureAtParty(snapshot, CHEST);
    addPileAtParty(snapshot, { coins: { pp: 0, gp: 5, ep: 0, sp: 0, cp: 0 } });
    notTheCaller(snapshot);
    renderWithTable(<ScenePanel />, { snapshot });
    const take = screen.getByRole('button', { name: 'Take' });
    expect(take).toHaveAttribute('aria-disabled', 'true');
    expect(take).toHaveAccessibleDescription(expect.stringContaining('Only the caller can'));
    expect(screen.getByRole('button', { name: 'Pick up dropped goods' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('offers no Take when bxapi doesn’t list taking treasure as legal', () => {
    const { snapshot, game } = exploring();
    addFeatureAtParty(snapshot, CHEST);
    game.commands = game.commands.filter((command) => command.command_type !== 'take_treasure');
    renderWithTable(<ScenePanel />, { snapshot });
    expect(screen.getByText(CHEST.description)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take' })).toBeNull();
  });

  it('picks up dropped goods with a short button whose name says what it picks up', async () => {
    const { snapshot, game } = exploring();
    addPileAtParty(snapshot, { coins: { pp: 0, gp: 5, ep: 0, sp: 0, cp: 0 } });
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(result(game, { events: [] }));
    const { user } = renderWithTable(<ScenePanel />, { snapshot, api });
    expect(screen.getByText('Dropped goods lie here.')).toBeInTheDocument();
    const pickUp = screen.getByRole('button', { name: 'Pick up dropped goods' });
    expect(pickUp).toHaveTextContent(/^Pick up$/);
    await user.click(pickUp);
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'take_treasure', feature_id: 'pile' },
        game.revision,
      ),
    );
  });

  it('lists what lies in the dropped goods by the names the players know, and an unnamed entry as something else', () => {
    const { snapshot } = exploring();
    addPileAtParty(
      snapshot,
      {
        coins: { pp: 0, gp: 30, ep: 0, sp: 0, cp: 0 },
        contents: [
          { item_id: 'holy_water', quantity: 2 },
          { item_id: 'torch', quantity: 1 },
          { item_id: 'magic-item-0003', quantity: 1 },
          { item_id: 'gilded_skull', quantity: 1 },
        ],
      },
      { holy_water: ['vial of holy water', 'vials of holy water'], 'magic-item-0003': ['potion', 'potions'] },
    );
    renderWithTable(<ScenePanel />, { snapshot });
    const line = '30 gold pieces, 2 vials of holy water, a torch, a potion, and something else.';
    expect(screen.getByText(line)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pick up dropped goods' })).toHaveAccessibleDescription(line);
  });

  it('puts the other treasure actions under More, which the keyboard opens and closes', async () => {
    const { snapshot } = exploring();
    addFeatureAtParty(snapshot, CHEST);
    const { user } = renderWithTable(<ScenePanel />, { snapshot });
    const more = screen.getByRole('button', { name: 'More for this treasure' });
    more.focus();
    await user.keyboard('{Enter}');
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual([
      expect.stringContaining('Give all to one member'),
      expect.stringContaining('Check for traps: Wren'),
    ]);
    expect(within(menu).queryByRole('menuitem', { name: /Take/ })).toBeNull();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(more).toHaveFocus();
  });

  it('names each More menu by its treasure when several lie here', () => {
    const { snapshot } = exploring();
    addFeatureAtParty(snapshot, CHEST);
    addFeatureAtParty(snapshot, {
      id: 'feature:satchel',
      description: 'A rotted satchel hangs from a hook.',
    });
    renderWithTable(<ScenePanel />, { snapshot });
    expect(
      screen.getByRole('button', { name: 'More for An iron-bound chest stands against the w…' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'More for A rotted satchel hangs from a hook.' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Take' })).toHaveLength(2);
  });

  it('numbers the rolled treasures when two or more lie here', () => {
    const { snapshot } = exploring();
    addFeatureAtParty(snapshot, { id: 'feature:hoard-1', kind: 'generated_cache' });
    addFeatureAtParty(snapshot, CHEST);
    addFeatureAtParty(snapshot, { id: 'feature:hoard-2', kind: 'generated_cache' });
    renderWithTable(<ScenePanel />, { snapshot });
    expect(screen.getByText('Treasure 1 lies here.')).toBeInTheDocument();
    expect(screen.getByText('Treasure 2 lies here.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'More for treasure 2' })).toBeInTheDocument();
  });

  it.each([
    ['found', 'Trapped', 'Take anyway'],
    ['sprung', 'Trap sprung', 'Take'],
    ['removed', 'Trap disarmed', 'Take'],
  ] as const)('marks a treasure whose trap is %s with a badge', (state, badge, take) => {
    const { snapshot } = exploring();
    addFeatureAtParty(snapshot, { ...CHEST, trap_state: state });
    renderWithTable(<ScenePanel />, { snapshot });
    expect(screen.getByText(badge)).toBeInTheDocument();
    // A found trap doesn't hide Take: the player decides.
    expect(screen.getByRole('button', { name: take })).toBeInTheDocument();
  });

  it('says nothing of a trap the party hasn’t found', () => {
    const { snapshot } = exploring();
    addFeatureAtParty(snapshot, CHEST);
    renderWithTable(<ScenePanel />, { snapshot });
    expect(screen.queryByText(/trap/i)).toBeNull();
  });

  it('asks the party to step closer to a treasure that features_here doesn’t list, and offers no action', () => {
    const { snapshot } = exploring();
    addFeatureAtParty(snapshot, CHEST, { inReach: false });
    renderWithTable(<ScenePanel />, { snapshot });
    expect(screen.getByText(CHEST.description)).toBeInTheDocument();
    expect(screen.getByText('Step closer to reach it.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^More for/ })).toBeNull();
  });

  it('says nothing of reach outside the exploring mode, where bxapi lists none', () => {
    const { snapshot, game } = exploring();
    addFeatureAtParty(snapshot, CHEST, { inReach: false });
    game.view.mode = 'encounter';
    renderWithTable(<ScenePanel />, { snapshot });
    expect(screen.getByText(CHEST.description)).toBeInTheDocument();
    expect(screen.queryByText('Step closer to reach it.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Take' })).toBeNull();
  });

  it('names a rolled treasure, which has no description', () => {
    const { snapshot } = exploring();
    addFeatureAtParty(snapshot, { id: 'feature:hoard', kind: 'generated_cache' });
    renderWithTable(<ScenePanel />, { snapshot });
    expect(screen.getByText('Treasure lies here.')).toBeInTheDocument();
  });

  it('keeps an emptied cache on the list with a badge and no actions, and doesn’t count it', () => {
    vi.useFakeTimers();
    try {
      const { snapshot } = exploring();
      addFeatureAtParty(snapshot, { ...CHEST, emptied: true, trap_state: 'found' });
      renderWithTable(<ScenePanel />, { snapshot });
      expect(screen.getByText(CHEST.description)).toBeInTheDocument();
      expect(screen.getByText('Emptied')).toBeInTheDocument();
      expect(screen.queryByText('Trapped')).toBeNull();
      expect(screen.queryByRole('button', { name: /Take/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /^More for/ })).toBeNull();
      act(() => {
        vi.advanceTimersByTime(RECEDE_MS + 10);
      });
      // Only the statue counts.
      expect(screen.getByText('1 thing here')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['found', 'Trapped'],
    ['sprung', 'Trap sprung'],
    ['removed', 'Trap disarmed'],
  ] as const)('marks the room as %s beside its name, open or folded, without a row', (state, badge) => {
    vi.useFakeTimers();
    try {
      const { snapshot } = exploring();
      setRoomTrap(snapshot, state);
      renderWithTable(<ScenePanel />, { snapshot });
      const header = screen.getByRole('heading', { name: 'Gatehouse stair' }).closest('header');
      if (!header) throw new Error('The panel has no header.');
      expect(within(header).getByText(badge)).toBeInTheDocument();
      expect(screen.queryByText(/trap in this room/)).toBeNull();
      act(() => {
        vi.advanceTimersByTime(RECEDE_MS + 10);
      });
      expect(screen.queryByText(/A flight of worn steps/)).toBeNull();
      expect(within(header).getByText(badge)).toBeInTheDocument();
      // The room's trap isn't one of the things here.
      expect(screen.getByText('1 thing here')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('marks no trap beside the room’s name, open or folded, when the room has no trap the party knows', () => {
    vi.useFakeTimers();
    try {
      const { snapshot } = exploring();
      setRoomTrap(snapshot, null);
      renderWithTable(<ScenePanel />, { snapshot });
      const header = screen.getByRole('heading', { name: 'Gatehouse stair' }).closest('header');
      if (!header) throw new Error('The panel has no header.');
      expect(within(header).queryByText(/^Trap/)).toBeNull();
      act(() => {
        vi.advanceTimersByTime(RECEDE_MS + 10);
      });
      expect(screen.queryByText(/A flight of worn steps/)).toBeNull();
      expect(within(header).queryByText(/^Trap/)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['found', 'Trapped'],
    ['sprung', 'Trap sprung'],
    ['removed', 'Trap disarmed'],
  ] as const)('marks a door with a %s trap, and keeps the Open item as Open door', async (state, badge) => {
    const { snapshot } = exploring();
    setRoomTrap(snapshot, null);
    addNorthDoor(snapshot, { trap_state: state });
    const { user } = renderWithTable(<ScenePanel />, { snapshot });
    const row = screen.getByText('A door to the north is closed.').closest('li');
    if (!row) throw new Error('The door has no row.');
    expect(within(row).getByText(badge)).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Door' }));
    expect(await screen.findByRole('menuitem', { name: 'Open door' })).toBeInTheDocument();
  });

  it('marks no trap on a door the party knows nothing about', () => {
    const { snapshot } = exploring();
    setRoomTrap(snapshot, null);
    addNorthDoor(snapshot);
    renderWithTable(<ScenePanel />, { snapshot });
    const row = screen.getByText('A door to the north is closed.').closest('li');
    if (!row) throw new Error('The door has no row.');
    expect(within(row).queryByText(/^Trap/)).toBeNull();
  });

  it('marks no trap on a room or a door whose view lacks trap_state, as in a stored game', () => {
    const { snapshot } = exploring();
    const { area } = partyCell(snapshot);
    if (area === null) throw new Error('The party is in a passage.');
    delete (area as { trap_state?: unknown }).trap_state;
    addNorthDoor(snapshot);
    const { level, position } = partyCell(snapshot);
    const edge = level.edges[`${position[0]},${position[1]}:north`];
    if (edge === undefined) throw new Error('The door is missing.');
    delete (edge as { trap_state?: unknown }).trap_state;
    expect('trap_state' in area || 'trap_state' in edge).toBe(false);
    renderWithTable(<ScenePanel />, { snapshot });
    const header = screen.getByRole('heading', { name: 'Gatehouse stair' }).closest('header');
    if (!header) throw new Error('The panel has no header.');
    expect(within(header).queryByText(/^Trap/)).toBeNull();
    const row = screen.getByText('A door to the north is closed.').closest('li');
    if (!row) throw new Error('The door has no row.');
    expect(within(row).queryByText(/^Trap/)).toBeNull();
  });

  it('marks a guarded treasure, keeps Take with the reason, and offers no more until the guard ends', () => {
    const { snapshot } = exploring();
    const chest = addFeatureAtParty(snapshot, { ...CHEST, guarded: true, trap_state: 'found' });
    const { unmount } = renderWithTable(<ScenePanel />, { snapshot });
    const row = screen.getByText(CHEST.description).closest('li');
    if (!row) throw new Error('The treasure has no row.');
    expect(
      within(row)
        .getAllByText(/^(Guarded|Trapped)$/)
        .map((badge) => badge.textContent),
    ).toEqual(['Guarded', 'Trapped']);
    const take = within(row).getByRole('button', { name: 'Take anyway' });
    expect(take).toHaveAttribute('aria-disabled', 'true');
    expect(take).toHaveAccessibleDescription(/The monsters here guard that treasure\./);
    expect(within(row).queryByRole('button', { name: /^More for/ })).toBeNull();
    unmount();
    chest.guarded = false;
    renderWithTable(<ScenePanel />, { snapshot });
    const after = screen.getByText(CHEST.description).closest('li');
    if (!after) throw new Error('The treasure has no row.');
    expect(within(after).queryByText('Guarded')).toBeNull();
    expect(within(after).getByRole('button', { name: 'Take anyway' })).not.toHaveAttribute('aria-disabled');
    expect(within(after).getByRole('button', { name: 'More for this treasure' })).toBeInTheDocument();
  });

  it('reads a treasure whose view lacks guarded as not guarded, as in a stored game', () => {
    const { snapshot } = exploring();
    const chest = addFeatureAtParty(snapshot, CHEST);
    delete (chest as { guarded?: unknown }).guarded;
    renderWithTable(<ScenePanel />, { snapshot });
    expect(screen.queryByText('Guarded')).toBeNull();
    expect(screen.getByRole('button', { name: 'Take' })).not.toHaveAttribute('aria-disabled');
  });

  it('marks a held and a wizard-locked door, and keeps Open door and Force door', async () => {
    const { snapshot } = exploring();
    setRoomTrap(snapshot, null);
    addNorthDoor(snapshot, { door_held: true, door_wizard_locked: true });
    const { user } = renderWithTable(<ScenePanel />, { snapshot });
    const row = screen.getByText('A door to the north is closed.').closest('li');
    if (!row) throw new Error('The door has no row.');
    expect(within(row).getByText('Held')).toBeInTheDocument();
    expect(within(row).getByText('Wizard locked')).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Door' }));
    expect(await screen.findByRole('menuitem', { name: 'Open door' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /^Force door/ })).toBeInTheDocument();
  });

  it('marks neither on a door whose view has no hold or lock fields, as in a stored game', () => {
    const { snapshot } = exploring();
    addNorthDoor(snapshot, { door_held: null, door_wizard_locked: null });
    renderWithTable(<ScenePanel />, { snapshot });
    expect(screen.queryByText('Held')).toBeNull();
    expect(screen.queryByText('Wizard locked')).toBeNull();
  });

  it('lists a trap beyond an open side, with its badge unless the room’s badge shows it', () => {
    const { snapshot } = exploring();
    setRoomTrap(snapshot, null);
    const { level, position } = partyCell(snapshot);
    level.edges[`${position[0] + 1},${position[1]}:west`] = {
      kind: 'open',
      trap_state: 'sprung',
      ...NO_MAPS,
    };
    const { unmount } = renderWithTable(<ScenePanel />, { snapshot });
    const row = screen.getByText('A trap lies beyond the east side.').closest('li');
    if (!row) throw new Error('The trap has no row.');
    expect(within(row).getByText('Trap sprung')).toBeInTheDocument();
    unmount();
    setRoomTrap(snapshot, 'sprung');
    renderWithTable(<ScenePanel />, { snapshot });
    const again = screen.getByText('A trap lies beyond the east side.').closest('li');
    if (!again) throw new Error('The trap has no row.');
    expect(within(again).queryByText('Trap sprung')).toBeNull();
  });

  it('shows the same trap once when the room’s badge already shows it', () => {
    const { snapshot } = exploring();
    setRoomTrap(snapshot, 'found');
    addNorthDoor(snapshot, { trap_state: 'found' });
    renderWithTable(<ScenePanel />, { snapshot });
    expect(screen.getAllByText('Trapped')).toHaveLength(1);
    const row = screen.getByText('A door to the north is closed.').closest('li');
    if (!row) throw new Error('The door has no row.');
    expect(within(row).queryByText('Trapped')).toBeNull();
  });

  it('folds to its title bar after the first read, and keeps actions one click away', () => {
    vi.useFakeTimers();
    try {
      const { snapshot } = exploring();
      addFeatureAtParty(snapshot, CHEST);
      renderWithTable(<ScenePanel />, { snapshot });
      expect(screen.getByText(/A flight of worn steps/)).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(RECEDE_MS + 10);
      });
      expect(screen.queryByText(/A flight of worn steps/)).toBeNull();
      expect(screen.getByRole('heading', { name: 'Gatehouse stair' })).toBeInTheDocument();
      // The button keeps its full name, while a phone shows the number alone.
      const things = screen.getByRole('button', { name: '2 things here' });
      expect(things).toHaveTextContent('2 things here');
      // Opening it by hand keeps it open, and this browser remembers.
      fireEvent.click(screen.getByRole('button', { name: 'Show description' }));
      act(() => {
        vi.advanceTimersByTime(RECEDE_MS * 2);
      });
      expect(screen.getByText(/A flight of worn steps/)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
      localStorage.clear();
    }
  });

  it('collapses without losing its title', async () => {
    const { snapshot } = exploring();
    const { user } = renderWithTable(<ScenePanel />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Collapse description' }));
    expect(screen.queryByText(/A flight of worn steps/)).toBeNull();
    expect(screen.getByRole('heading', { name: 'Gatehouse stair' })).toBeInTheDocument();
  });
});

describe('ExploreActions', () => {
  it('searches with the kind and the searcher the player picks', async () => {
    const { snapshot, game } = exploring();
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(result(game, { events: [] }));
    const { user } = renderWithTable(<Bar />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Search' }));
    const kind = await screen.findByRole('menuitem', { name: 'Search for secret doors' });
    kind.focus();
    await user.keyboard('{ArrowRight}');
    const wren = await screen.findByRole('menuitem', { name: 'Wren' });
    wren.focus();
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'search', kind: 'secret_doors', character_id: 'character-0002' },
        game.revision,
      ),
    );
  });

  it('says so when an accepted action shows the players nothing', async () => {
    const { snapshot, game } = exploring();
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(result(game, { events: [] }));
    const { user } = renderWithTable(<Bar />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Rest' }));
    await user.click(await screen.findByRole('menuitem', { name: /Rest for one turn/i }));
    // The toast shows the line, and the kit repeats it in a live region.
    expect((await screen.findAllByText('Nothing seems to happen.')).length).toBeGreaterThan(0);
  });

  it('offers every other legal command under More, and the character sheet for items', async () => {
    const { snapshot } = exploring();
    const { user } = renderWithTable(<Bar />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'More' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Cast a spell…' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Drop items' })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: /Move the party/ })).toBeNull();
  });

  it('offers the way back to town only where the player view says the party can travel', () => {
    const { snapshot } = exploring();
    if (snapshot.game) snapshot.game.view.can_travel_to_town = false;
    const { unmount } = renderWithTable(<Bar />, { snapshot });
    expect(screen.queryByRole('button', { name: 'Return to town' })).toBeNull();
    unmount();
    const atEntrance = exploring().snapshot;
    if (atEntrance.game) atEntrance.game.view.can_travel_to_town = true;
    renderWithTable(<Bar />, { snapshot: atEntrance });
    expect(screen.getByRole('button', { name: 'Return to town' })).toBeInTheDocument();
  });

  it('turns Listen off with a reason that stays reachable when no closed door is beside the party', () => {
    const { snapshot } = exploring();
    renderWithTable(<Bar />, { snapshot });
    const listen = screen.getByRole('button', { name: 'Listen' });
    expect(listen).toHaveAttribute('aria-disabled', 'true');
    expect(listen).toHaveAccessibleDescription('No closed door is beside the party.');
    listen.focus();
    expect(listen).toHaveFocus();
  });

  it('leaves a member who already listened out of the Listen menu', async () => {
    const { snapshot } = exploring();
    addNorthDoor(snapshot, {
      listen_rejections: rejectionMap({ 'character-0001': ['exploration.listen.already_tried'] }),
    });
    const { user } = renderWithTable(<Bar />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Listen' }));
    expect(await screen.findByRole('menuitem', { name: 'Listen at door: Wren' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /Brenna/ })).toBeNull();
  });

  it('turns Listen off, with who already listened, when every member the player controls did', () => {
    const { snapshot } = exploring();
    addNorthDoor(snapshot, {
      listen_rejections: rejectionMap({
        'character-0001': ['exploration.listen.already_tried'],
        'character-0002': ['exploration.listen.already_tried'],
      }),
    });
    renderWithTable(<Bar />, { snapshot });
    const listen = screen.getByRole('button', { name: 'Listen' });
    expect(listen).toHaveAttribute('aria-disabled', 'true');
    expect(listen).toHaveAccessibleDescription('Brenna and Wren have already listened at this door.');
  });

  it('keeps Listen on for a stored game whose door has no rejection map', async () => {
    const { snapshot } = exploring();
    addNorthDoor(snapshot);
    const { user } = renderWithTable(<Bar />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Listen' }));
    expect(await screen.findByRole('menuitem', { name: 'Brenna' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Wren' })).toBeInTheDocument();
  });

  it('keeps a kind of search nobody can make in the menu, disabled, with the reason', async () => {
    const { snapshot } = exploring();
    const { view } = partyCell(snapshot);
    view.search_rejections = Object.fromEntries(
      ['character-0001', 'character-0002', 'character-0003', 'character-0004'].map((id) => [
        id,
        {
          secret_doors: [{ code: 'exploration.search.already_tried', params: {} }],
          room_traps: [],
          construction: [],
        },
      ]),
    );
    const { user } = renderWithTable(<Bar />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Search' }));
    const secret = await screen.findByRole('menuitem', { name: /Search for secret doors/ });
    expect(secret).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText('Everyone has already searched here for secret doors.')).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Search for room traps' })).not.toHaveAttribute(
      'aria-disabled',
    );
  });

  it('shows a player who isn’t the caller why Search and Rest are unavailable', () => {
    const { snapshot, game } = exploring();
    const caller = snapshot.table.members.find((member) => member.user_id !== snapshot.user.id);
    if (!caller) throw new Error('No other member.');
    game.caller_user_id = caller.user_id;
    if (snapshot.table.settings) snapshot.table.settings.caller_user_id = caller.user_id;
    renderWithTable(<Bar />, { snapshot });
    for (const [name, action] of [
      ['Search', 'search'],
      ['Rest', 'rest the party'],
    ] as const) {
      const button = screen.getByRole('button', { name });
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).toHaveAccessibleDescription(new RegExp(`^Only the caller can ${action}\\.`));
    }
  });

  it('shows what an available action does when keyboard focus reaches it', async () => {
    const { snapshot } = exploring();
    const { user } = renderWithTable(<Bar />, { snapshot });
    await user.tab();
    expect(screen.getByRole('button', { name: 'Search' })).toHaveFocus();
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Search the room for secret doors, room traps, or construction tricks',
    );
  });
});
