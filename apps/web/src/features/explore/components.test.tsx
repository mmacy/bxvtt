import type { EdgeView, Rejection } from '@bxvtt/shared/bxapi';
import type { Arrival, CommandResult, GameEntry, GameState } from '@bxvtt/shared/protocol';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutEffect, useState } from 'react';
import {
  ShortcutLayer,
  useCombatStage,
  useGameMode,
  useMapBus,
  usePartyLocation,
  usePreferences,
  type TableStore,
} from '@/app';
import { ActionBar } from '@/ui';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import {
  addFeatureAtParty,
  addPileAtParty,
  enteredArea,
  exploredLevel,
  mapFeature,
  partyCell,
  setRoomTrap,
  memberEffect,
} from '@/app/testing/views';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { RestCard } from '@/features/rest';
import { ExploreActions } from './ExploreActions';
import { useMapFeedback } from './feedback';
import { MapStage } from './MapStage';
import { ScenePanel } from './ScenePanel';

// The panel remembers a hold in this browser, so each test starts without one.
beforeEach(() => {
  localStorage.clear();
});

/** An edge's empty rejection maps. */
const NO_MAPS = { listen_rejections: {}, pick_lock_rejections: {} };

/** The action bar as the shell renders it, which the bar's buttons need for arrow-key navigation. */
function Bar() {
  return (
    <ActionBar aria-label="Party actions">
      <ExploreActions />
      <RestCard />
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
  it('moves the party forward with the up arrow while the map has focus, and leaves letters to the shortcuts', async () => {
    const { snapshot, game } = exploring();
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(result(game, { events: [] }));
    const { store } = renderWithTable(<MapStage />, { snapshot, api });
    const map = screen.getByRole('application', { name: /^Dungeon map. Shift\+F10/ });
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

  it('pings when a right-click on the map is dragged to the entry, and not for a button held elsewhere', async () => {
    const { snapshot } = exploring();
    const { store } = renderWithTable(<MapStage />, { snapshot, api: createFakeApi() });
    const sendPing = vi.fn();
    act(() => store.setState({ sendPing }));
    const map = screen.getByRole('application', { name: /^Dungeon map/ });
    const mouse = { button: 2, pointerType: 'mouse', pointerId: 1 };
    const entry = () => screen.findByRole('menuitem', { name: 'Ping here' });
    // The keyboard opens the menu while the button is down on something else.
    fireEvent.pointerDown(document.body, mouse);
    fireEvent.keyDown(map, { key: 'F10', shiftKey: true });
    fireEvent.pointerUp(await entry(), mouse);
    expect(sendPing).not.toHaveBeenCalled();
    fireEvent.keyDown(await entry(), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    fireEvent.pointerDown(map, mouse);
    fireEvent.contextMenu(map, { button: 2 });
    fireEvent.pointerUp(await entry(), mouse);
    await waitFor(() => expect(sendPing).toHaveBeenCalledOnce());
  });

  describe('walking into a closed door', () => {
    /** The game after the door to the north opened, with `change` on top. */
    function opened(game: GameState, change: (next: GameState) => void = () => {}): GameState {
      const next = structuredClone(game);
      next.revision += 1;
      const location = next.view.location;
      const level = next.view.explored.find(
        (entry) => entry.dungeon_id === location.dungeon_id && entry.level_number === location.level_number,
      );
      const position = location.position;
      const edge = position ? level?.edges[`${position[0]},${position[1]}:north`] : undefined;
      if (edge) edge.door_open = true;
      change(next);
      return next;
    }

    /** The commands the map sent, by type. */
    function sent(api: ReturnType<typeof createFakeApi>): string[] {
      return api.sendCommand.mock.calls.map(([, command]) => String(command.command_type));
    }

    function press(key = 'ArrowUp', repeat = false) {
      fireEvent.keyDown(screen.getByRole('application', { name: /Dungeon map/ }), { key, code: key, repeat });
    }

    it('opens the door and stays, and goes through with the next press', async () => {
      const { snapshot, game } = exploring();
      addNorthDoor(snapshot);
      const api = createFakeApi();
      const open = opened(game);
      api.sendCommand.mockResolvedValue(result(open));
      renderWithTable(<MapStage />, { snapshot, api });
      press();
      await waitFor(() => expect(sent(api)).toEqual(['open_door']));
      await act(async () => {});
      expect(sent(api)).toEqual(['open_door']);
      press();
      await waitFor(() => expect(sent(api)).toEqual(['open_door', 'move_party']));
      expect(api.sendCommand).toHaveBeenNthCalledWith(
        2,
        expect.any(String),
        { command_type: 'move_party', direction: 'north' },
        open.revision,
      );
    });

    it('stays put and says why when bxapi refuses to open the door', async () => {
      const { snapshot, game } = exploring();
      addNorthDoor(snapshot);
      const api = createFakeApi();
      api.sendCommand.mockResolvedValue(
        result(game, { accepted: false, rejections: [{ code: 'exploration.door.stuck', params: {} }] }),
      );
      renderWithTable(<MapStage />, { snapshot, api });
      press();
      await waitFor(() => expect(useMapFeedback.getState().message?.text).toBe('The door is stuck.'));
      expect(sent(api)).toEqual(['open_door']);
    });

    it('stays put when opening the door starts an encounter', async () => {
      const { snapshot, game } = exploring();
      addNorthDoor(snapshot);
      const api = createFakeApi();
      api.sendCommand.mockResolvedValue(
        result(
          opened(game, (next) => {
            next.mode = 'encounter';
          }),
        ),
      );
      renderWithTable(<MapStage />, { snapshot, api });
      press();
      await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
      await act(async () => {});
      expect(sent(api)).toEqual(['open_door']);
    });

    it('sends one open while the first is on its way, however often the key repeats', async () => {
      const { snapshot, game } = exploring();
      addNorthDoor(snapshot);
      const api = createFakeApi();
      let answer: (value: CommandResult) => void = () => {};
      api.sendCommand.mockImplementationOnce(
        () =>
          new Promise<CommandResult>((resolve) => {
            answer = resolve;
          }),
      );
      api.sendCommand.mockResolvedValue(result(opened(game)));
      renderWithTable(<MapStage />, { snapshot, api });
      press();
      press('ArrowUp', true);
      press('ArrowUp', true);
      expect(sent(api)).toEqual(['open_door']);
      await act(async () => answer(result(opened(game))));
      press('ArrowUp', true);
      await act(async () => {});
      expect(sent(api)).toEqual(['open_door']);
    });

    it("sends nothing and says so when the party has seen the door's trap spring", async () => {
      const { snapshot } = exploring();
      addNorthDoor(snapshot, { trap_state: 'sprung' });
      const api = createFakeApi();
      renderWithTable(<MapStage />, { snapshot, api });
      press();
      await waitFor(() =>
        expect(useMapFeedback.getState().message?.text).toBe('The door to the north is trapped.'),
      );
      expect(api.sendCommand).not.toHaveBeenCalled();
    });

    it.each([['found' as const], ['removed' as const]])(
      'opens a door whose trap can no longer go off (%s)',
      async (trap) => {
        const { snapshot, game } = exploring();
        addNorthDoor(snapshot, { trap_state: trap });
        const api = createFakeApi();
        api.sendCommand.mockResolvedValue(result(opened(game)));
        renderWithTable(<MapStage />, { snapshot, api });
        press();
        await waitFor(() => expect(sent(api)).toEqual(['open_door']));
      },
    );

    it('lets bxapi decide whether a door that a spike wedges shut opens', async () => {
      const { snapshot, game } = exploring();
      addNorthDoor(snapshot, { door_wedged: true });
      const api = createFakeApi();
      api.sendCommand.mockResolvedValue(result(opened(game)));
      renderWithTable(<MapStage />, { snapshot, api });
      press();
      await waitFor(() => expect(sent(api)).toEqual(['open_door']));
    });

    it("stays put when the door's trap carries the party away from it", async () => {
      const { snapshot, game } = exploring();
      addNorthDoor(snapshot);
      const api = createFakeApi();
      api.sendCommand.mockResolvedValue(
        result(
          opened(game, (next) => {
            // The chute drops the party beside a door that stands open to the north.
            const location = next.view.location;
            const position = location.position;
            const level = next.view.explored.find(
              (entry) =>
                entry.dungeon_id === location.dungeon_id && entry.level_number === location.level_number,
            );
            if (!position || !level) throw new Error('The fixture has no party cell.');
            location.position = [position[0] + 1, position[1]];
            level.edges[`${position[0] + 1},${position[1]}:north`] = {
              kind: 'door',
              door_open: true,
              door_wedged: false,
              trap_state: null,
              listen_rejections: {},
              pick_lock_rejections: {},
            };
          }),
        ),
      );
      renderWithTable(<MapStage />, { snapshot, api });
      press();
      await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
      await act(async () => {});
      expect(sent(api)).toEqual(['open_door']);
    });

    it("states the door's whole refusal when its author wrote one", async () => {
      const { snapshot, game } = exploring();
      addNorthDoor(snapshot);
      const api = createFakeApi();
      const refusal = 'A bronze sun is set in the door. It opens only to one who carries its twin.';
      api.sendCommand.mockResolvedValue(
        result(game, {
          accepted: false,
          rejections: [{ code: 'exploration.door.gate_refused', params: { direction: 'north', refusal } }],
        }),
      );
      renderWithTable(<MapStage />, { snapshot, api });
      press();
      await waitFor(() => expect(useMapFeedback.getState().message?.text).toBe(refusal));
    });
  });

  /** The game after a turn to `facing`. */
  function facingWay(game: GameState, facing: 'north' | 'east' | 'south' | 'west'): GameState {
    const next = structuredClone(game);
    next.revision += 1;
    next.view.location.facing = facing;
    return next;
  }

  function pressOnMap(key: string, fields: { altKey?: boolean; repeat?: boolean } = {}) {
    fireEvent.keyDown(screen.getByRole('application', { name: /Dungeon map/ }), {
      key,
      code: key,
      ...fields,
    });
  }

  it.each([
    ['ArrowLeft', 'west'],
    ['ArrowRight', 'east'],
    ['ArrowDown', 'south'],
  ] as const)('turns the party with %s from its facing, and says the new facing', async (key, facing) => {
    const { snapshot, game } = exploring();
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(result(facingWay(game, facing), { events: [] }));
    renderWithTable(<MapStage />, { snapshot, api });
    pressOnMap(key);
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'turn_party', facing },
        game.revision,
      ),
    );
    expect(api.sendCommand).toHaveBeenCalledTimes(1);
    // The map's live region reads the new facing. The compass under the map shows it without the full stop.
    expect(await screen.findByText(`Facing ${facing}.`)).toHaveAttribute('aria-live', 'polite');
  });

  it('gives the live region back to the next line beside the party after a turn', async () => {
    const { snapshot, game } = exploring();
    const api = createFakeApi();
    const west = facingWay(game, 'west');
    api.sendCommand.mockResolvedValueOnce(result(west, { events: [] }));
    api.sendCommand.mockResolvedValue(
      result(west, {
        accepted: false,
        rejections: [{ code: 'exploration.move.blocked', params: { direction: 'west' } }],
      }),
    );
    renderWithTable(<MapStage />, { snapshot, api });
    pressOnMap('ArrowLeft');
    const region = await screen.findByText('Facing west.');
    pressOnMap('ArrowUp');
    await waitFor(() => expect(region).toHaveTextContent(/west/i));
    expect(region).not.toHaveTextContent('Facing west.');
    act(() => useMapFeedback.getState().clear(useMapFeedback.getState().message?.id ?? -1));
    expect(region).not.toHaveTextContent('Facing west.');
  });

  it('steps the new way when the up arrow follows a turn before the turn has its answer', async () => {
    const { snapshot, game } = exploring();
    const api = createFakeApi();
    let answer: (value: CommandResult) => void = () => {};
    api.sendCommand.mockImplementationOnce(
      () =>
        new Promise<CommandResult>((resolve) => {
          answer = resolve;
        }),
    );
    const east = facingWay(game, 'east');
    api.sendCommand.mockResolvedValue(result(east, { events: [] }));
    renderWithTable(<MapStage />, { snapshot, api });
    pressOnMap('ArrowRight');
    pressOnMap('ArrowUp');
    expect(api.sendCommand).toHaveBeenCalledTimes(1);
    await act(async () => answer(result(east, { events: [] })));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(2));
    expect(api.sendCommand).toHaveBeenNthCalledWith(
      2,
      expect.any(String),
      { command_type: 'move_party', direction: 'east' },
      east.revision,
    );
  });

  it('turns once for a held turn key, and sends nothing for Alt with an arrow key', async () => {
    const { snapshot, game } = exploring();
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(result(facingWay(game, 'west'), { events: [] }));
    renderWithTable(<MapStage />, { snapshot, api });
    pressOnMap('ArrowLeft', { altKey: true });
    pressOnMap('ArrowLeft', { repeat: true });
    await act(async () => {});
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('shows a refused move beside the party instead of a toast', async () => {
    const { snapshot, game } = exploring();
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(
      result(game, {
        accepted: false,
        rejections: [{ code: 'exploration.move.blocked', params: { direction: 'north' } }],
      }),
    );
    renderWithTable(<MapStage />, { snapshot, api });
    fireEvent.keyDown(screen.getByRole('application', { name: /Dungeon map/ }), {
      key: 'ArrowUp',
      code: 'ArrowUp',
    });
    // The live region repeats the line the map shows beside the party.
    await waitFor(() => expect(document.querySelector('[aria-live="polite"]:not(:empty)')).not.toBeNull());
    expect(screen.queryByRole('status', { name: /locked/i })).toBeNull();
    expect(document.body.textContent).toMatch(/north/i);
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
    expect(useMapFeedback.getState().sceneRect).not.toBeNull();
    act(() => useMapFeedback.getState().say('The party can’t move because Tinks carries too much.'));
    expect(screen.getAllByText(/carries too much/)[0]?.className).toMatch(/messageBelow/);
    act(() => useMapFeedback.getState().setSceneRect(null));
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

  it('keeps the map’s chrome: the camera controls, and a Map menu with the styles, the pins, and the small map', async () => {
    const { snapshot } = exploring();
    const { user } = renderWithTable(<MapStage />, { snapshot });
    expect(screen.getByRole('group', { name: 'Map view' })).toBeInTheDocument();
    // The small map starts closed, and the reader's choice sticks.
    expect(screen.queryByText('1 square is 10 feet')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Map' }));
    expect(screen.getByRole('menuitem', { name: /^Fit the map/ })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Small map' }));
    expect(screen.getByText('1 square is 10 feet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Map' }));
    await user.click(screen.getByRole('menuitemradio', { name: 'Parchment' }));
    expect(usePreferences.getState().mapTheme).toBe('parchment');
  });

  it('says plainly when the party has no light, and offers the light actions', () => {
    const { snapshot } = exploring();
    renderWithTable(<MapStage />, { snapshot });
    expect(screen.getByText('The party has no light.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Light: The party has no light.' })).toHaveTextContent(
      'No light',
    );
  });

  it('tells the top bar that the map says so, unless a board covers the map', () => {
    const { snapshot } = exploring();
    const { rerender, unmount } = renderWithTable(<MapStage />, { snapshot });
    expect(useMapFeedback.getState().noLightOnMap).toBe(true);
    rerender(<MapStage covered />);
    expect(useMapFeedback.getState().noLightOnMap).toBe(false);
    rerender(<MapStage />);
    expect(useMapFeedback.getState().noLightOnMap).toBe(true);
    unmount();
    expect(useMapFeedback.getState().noLightOnMap).toBe(false);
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
    await user.click(screen.getByRole('button', { name: 'Map' }));
    await user.click(screen.getByRole('menuitem', { name: 'Pins' }));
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
    await user.click(screen.getByRole('button', { name: 'Map' }));
    await user.click(screen.getByRole('menuitem', { name: 'Pins' }));
    await user.click(await screen.findByRole('button', { name: 'Add pin at party' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add pin' });
    expect(within(dialog).getByText(/Everyone at the table can see/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Visible only to referees' }));
    expect(within(dialog).getByText('Only referees can see this pin.')).toBeInTheDocument();
  });

  it('names the light and its time in the same words as the party panel', () => {
    const { snapshot, game } = exploring();
    game.view.effects = [
      memberEffect({
        character_id: 'character-0001',
        kind: 'light',
        remaining_rounds: 360,
        light_source: 'torch',
      }),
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
    expect(screen.getByRole('button', { name: 'Collapse' })).toHaveAttribute('aria-expanded', 'true');
    act(() => useCombatStage.getState().showAftermath(<p>The goblins are beaten</p>));
    const show = screen.getByRole('button', { name: 'Expand' });
    expect(show).toHaveAttribute('aria-expanded', 'false');
    await user.click(show);
    expect(screen.getByRole('button', { name: 'Collapse' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('opens again after the fight’s summary only if it was open before', async () => {
    const { snapshot } = exploring();
    const { user } = renderWithTable(<ScenePanel />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Collapse' }));
    act(() => useCombatStage.getState().showAftermath(<p>The goblins are beaten</p>));
    act(() => useCombatStage.getState().closeAftermath());
    expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument();
  });

  it('tells the map whether the card is open, and stops when it goes', async () => {
    const { snapshot } = exploring();
    const { user, unmount } = renderWithTable(<ScenePanel />, { snapshot });
    expect(useMapFeedback.getState().sceneRect).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Collapse' }));
    expect(useMapFeedback.getState().sceneRect).toBeNull();
    unmount();
    expect(useMapFeedback.getState().sceneRect).toBeNull();
  });

  it('names a square outside every room by its level, with no sentence about it', () => {
    const { snapshot } = exploring();
    const level = snapshot.game?.view.explored[0];
    if (level) level.areas = [];
    renderWithTable(<ScenePanel />, { snapshot });
    expect(screen.getByRole('heading', { level: 2, name: 'Level 1' })).toBeInTheDocument();
    expect(screen.queryByText(/passage between rooms/)).toBeNull();
  });

  it('names a level by its name off every room, with the dungeon when the party knows two', () => {
    const { snapshot, game } = exploring();
    const level = game.view.explored[0];
    if (!level) throw new Error('The fixture has no level.');
    level.areas = [];
    level.name = 'The Pan Halls';
    const { unmount } = renderWithTable(<ScenePanel />, { snapshot });
    expect(screen.getByRole('heading', { level: 2, name: 'The Pan Halls' })).toBeInTheDocument();
    unmount();
    game.view.explored.push(exploredLevel({ dungeon_id: 'tower', level_number: 1 }));
    game.view.dungeons.push({ id: 'tower', name: 'The Gull Tower', description: '' });
    renderWithTable(<ScenePanel />, { snapshot });
    expect(
      screen.getByRole('heading', { level: 2, name: "The Pan Halls in the priory on Corvane's Holm" }),
    ).toBeInTheDocument();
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

  it('lists the way back to town after the stairs, and takes it from the row', async () => {
    const { snapshot, game } = exploring();
    const { level, position } = partyCell(snapshot);
    level.transitions = [{ kind: 'stairs_up', position, side: null }];
    game.view.can_travel_to_town = true;
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(result(game, { events: [] }));
    const { user } = renderWithTable(<ScenePanel />, { snapshot, api });
    const rows = within(screen.getByRole('list', { name: 'Things here' })).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Stairs up');
    expect(rows[1]).toHaveTextContent('The way back to town');
    await user.click(within(rows[1] as HTMLElement).getByRole('button', { name: 'Return to town' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'travel_to_town' },
        game.revision,
      ),
    );
  });

  it('lists no way back to town while the player view says the party can’t travel', () => {
    const { snapshot, game } = exploring();
    game.view.can_travel_to_town = false;
    renderWithTable(<ScenePanel />, { snapshot });
    expect(screen.queryByText('The way back to town')).toBeNull();
  });

  it('keeps Take for a player who isn’t the caller, disabled with the reason', () => {
    const { snapshot } = exploring();
    addFeatureAtParty(snapshot, CHEST);
    addPileAtParty(snapshot, { coins: { pp: 0, gp: 5, ep: 0, sp: 0, cp: 0 } });
    notTheCaller(snapshot);
    renderWithTable(<ScenePanel />, { snapshot });
    const take = screen.getByRole('button', { name: 'Take' });
    expect(take).toHaveAttribute('aria-disabled', 'true');
    expect(take).toHaveAccessibleDescription(expect.stringContaining('Ruth is the caller.'));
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
    expect(screen.getByText('Dropped goods')).toBeInTheDocument();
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
    const line = '30 gold pieces, 2 vials of holy water, a torch, a potion, and something else';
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
    const { snapshot } = exploring();
    addFeatureAtParty(snapshot, { ...CHEST, emptied: true, trap_state: 'found' });
    renderWithTable(<ScenePanel />, { snapshot });
    expect(screen.getByText(CHEST.description)).toBeInTheDocument();
    expect(screen.getByText('Emptied')).toBeInTheDocument();
    expect(screen.queryByText('Trapped')).toBeNull();
    expect(screen.queryByRole('button', { name: /Take/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^More for/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse' }));
    // Only the statue counts.
    expect(screen.getByText('1 thing here')).toBeInTheDocument();
  });

  it.each([
    ['found', 'Trapped'],
    ['sprung', 'Trap sprung'],
    ['removed', 'Trap disarmed'],
  ] as const)('marks the room as %s beside its name, open or folded, without a row', (state, badge) => {
    const { snapshot } = exploring();
    setRoomTrap(snapshot, state);
    renderWithTable(<ScenePanel />, { snapshot });
    const header = screen.getByRole('heading', { name: 'Gatehouse stair' }).closest('header');
    if (!header) throw new Error('The panel has no header.');
    expect(within(header).getByText(badge)).toBeInTheDocument();
    expect(screen.queryByText(/trap in this room/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse' }));
    expect(screen.queryByText(/A flight of worn steps/)).toBeNull();
    expect(within(header).getByText(badge)).toBeInTheDocument();
    // The room's trap isn't one of the things here.
    expect(screen.getByText('1 thing here')).toBeInTheDocument();
  });

  it('marks no trap beside the room’s name, open or folded, when the room has no trap the party knows', () => {
    const { snapshot } = exploring();
    setRoomTrap(snapshot, null);
    renderWithTable(<ScenePanel />, { snapshot });
    const header = screen.getByRole('heading', { name: 'Gatehouse stair' }).closest('header');
    if (!header) throw new Error('The panel has no header.');
    expect(within(header).queryByText(/^Trap/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse' }));
    expect(screen.queryByText(/A flight of worn steps/)).toBeNull();
    expect(within(header).queryByText(/^Trap/)).toBeNull();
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
    const row = screen.getByText('Door to the north').closest('li');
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
    const row = screen.getByText('Door to the north').closest('li');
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
    const row = screen.getByText('Door to the north').closest('li');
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
    // The badge beside the button is the reason, so no tooltip says it again.
    expect(take).toHaveAccessibleDescription(/Guarded$/);
    expect(screen.queryByText(/That treasure is guarded/)).toBeNull();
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
    const row = screen.getByText('Door to the north').closest('li');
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

  it('shows both obstacles and the spike on a door in a game with no referee', () => {
    const { snapshot, game } = exploring();
    setRoomTrap(snapshot, null);
    snapshot.table = { ...snapshot.table, kind: 'no_referee' };
    addNorthDoor(snapshot, { door_wedged: true });
    const { position } = partyCell(snapshot);
    const { dungeon_id, level_number } = game.view.location;
    const door = {
      dungeon_id: dungeon_id ?? '',
      level_number: level_number ?? 0,
      edge: `${position[0]},${position[1]}:north`,
    };
    game.door_marks = [
      { ...door, mark: 'stuck' },
      { ...door, mark: 'locked' },
    ];
    renderWithTable(<ScenePanel />, { snapshot });
    const row = screen.getByText('Door to the north').closest('li');
    if (!row) throw new Error('The door has no row.');
    expect(within(row).getByText('Stuck')).toBeInTheDocument();
    expect(within(row).getByText('Locked')).toBeInTheDocument();
    expect(within(row).getByText('Stuck and locked door to the north')).toBeInTheDocument();
    expect(within(row).getByText('Wedged shut')).toBeInTheDocument();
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
    const row = screen.getByText('Door to the north').closest('li');
    if (!row) throw new Error('The door has no row.');
    expect(within(row).queryByText('Trapped')).toBeNull();
  });

  it('stays open with no timer, and folded keeps the actions one click away', () => {
    vi.useFakeTimers();
    try {
      const { snapshot } = exploring();
      addFeatureAtParty(snapshot, CHEST);
      renderWithTable(<ScenePanel />, { snapshot });
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(screen.getByText(/A flight of worn steps/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Collapse' }));
      expect(screen.queryByText(/A flight of worn steps/)).toBeNull();
      expect(screen.getByRole('heading', { name: 'Gatehouse stair' })).toBeInTheDocument();
      // The button keeps its full name, while a phone shows the number alone.
      const things = screen.getByRole('button', { name: '2 things here' });
      expect(things).toHaveTextContent('2 things here');
    } finally {
      vi.useRealTimers();
    }
  });

  it('collapses without losing its title', async () => {
    const { snapshot } = exploring();
    const { user } = renderWithTable(<ScenePanel />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Collapse' }));
    expect(screen.queryByText(/A flight of worn steps/)).toBeNull();
    expect(screen.getByRole('heading', { name: 'Gatehouse stair' })).toBeInTheDocument();
  });
});

/** The fixture's dungeon, as the player view names it. */
const PRIORY = "The priory on Corvane's Holm";
const DUNGEON_TEXT = 'The priory stands on a holm in a grey lake.\n\nReeds hide the causeway.';
const LEVEL_TEXT = 'The stair opens into a long hall of black stone.';
/** Another player at the table, who moves the party in the cases where the reader doesn't. */
const OTHER_USER = 'usr_other';

function arrivalAt(
  fields: {
    dungeon?: string;
    level?: string;
    levelName?: string;
    levelNumber?: number;
    areaId?: string | null;
  } = {},
): Arrival {
  return {
    dungeon:
      fields.dungeon === undefined ? null : { id: 'priory', name: PRIORY, description: fields.dungeon },
    level:
      fields.level === undefined
        ? null
        : {
            dungeon_id: 'priory',
            level_number: fields.levelNumber ?? 1,
            name: fields.levelName ?? '',
            description: fields.level,
          },
    area_id: fields.areaId ?? null,
  };
}

/** Moves the party off every room of level 1. */
function offTheRooms(game: GameState, position: [number, number] = [30, 30]): void {
  if (game.view.location.kind === 'dungeon') game.view.location.position = position;
}

/** Puts the party on level 2, the Pan Halls, off every room. */
function onThePanHalls(game: GameState): void {
  if (!game.view.explored.some((level) => level.level_number === 2)) {
    game.view.explored.push(
      exploredLevel({
        dungeon_id: 'priory',
        level_number: 2,
        name: 'The Pan Halls',
        description: LEVEL_TEXT,
      }),
    );
  }
  if (game.view.location.kind === 'dungeon') {
    game.view.location.level_number = 2;
    game.view.location.position = [5, 5];
  }
}

/** A `location_entered` event, as bxapi reports it. */
function entered(
  kind: 'dungeon' | 'level' | 'area',
  levelNumber: number,
  locationId: string,
): GameEntry['events'][number] {
  return {
    event_type: 'location_entered',
    code: 'exploration.location.entered',
    visibility: 'player',
    location_kind: kind,
    location_id: locationId,
    level_number: levelNumber,
    dungeon_id: 'priory',
    narrative: null,
    via: kind === 'level' ? 'stairs_down' : null,
    transition_ref: null,
  } as unknown as GameEntry['events'][number];
}

/**
 * A command's result as the table receives it: its feed entry, then the game state it led to, as the server sends
 * them. `order: 'game-first'` sends the game first, as a sender's own HTTP response can arrive.
 */
function command(
  store: TableStore,
  change: (game: GameState) => void,
  entry: Partial<GameEntry> = {},
  order: 'entry-first' | 'game-first' | 'game-only' = 'entry-first',
): void {
  const state = store.getState();
  const current = state.game;
  if (current === null) throw new Error('The table has no game.');
  const game = structuredClone(current);
  game.revision += 1;
  game.arrival = null;
  change(game);
  const feedEntry = {
    seq: (state.feed.at(-1)?.seq ?? 0) + 1,
    created_at: '2026-11-26T18:46:00Z',
    user_id: OTHER_USER,
    visibility: 'everyone',
    to: [],
    kind: 'game',
    command_type: 'move_party',
    revision: game.revision,
    session_id: game.session_id,
    events: [],
    messages: [],
    ...entry,
  } as GameEntry;
  const sendEntry = () => store.getState().receive({ type: 'feed', entry: feedEntry });
  const sendGame = () => store.getState().receive({ type: 'game', game });
  act(() => {
    if (order === 'entry-first') sendEntry();
    sendGame();
    if (order === 'game-first') sendEntry();
  });
}

function scene() {
  return screen.getByRole('region', { name: 'Scene panel' });
}

function playersRead() {
  return within(scene()).queryByRole('group', { name: 'Players read' });
}

describe('ScenePanel arrivals', () => {
  it('shows the dungeon’s text, then the level’s, each under its name, on a first arrival off every room', () => {
    const { snapshot, game } = exploring();
    offTheRooms(game);
    game.arrival = arrivalAt({ dungeon: DUNGEON_TEXT, level: LEVEL_TEXT });
    renderWithTable(<ScenePanel />, { snapshot });
    expect(within(scene()).getByRole('heading', { level: 2, name: 'Level 1' })).toBeInTheDocument();
    const sheet = playersRead();
    if (sheet === null) throw new Error('No arrival sheet.');
    expect(
      within(sheet)
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual([PRIORY, 'Level 1']);
    // The author's paragraphs stay paragraphs.
    expect(within(sheet).getByText('Reeds hide the causeway.').tagName).toBe('P');
    expect(within(sheet).getByText(LEVEL_TEXT)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Collapse' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('prints a level’s text with no heading under a title that already names the level', () => {
    const { snapshot, game } = exploring();
    onThePanHalls(game);
    game.arrival = arrivalAt({ level: LEVEL_TEXT, levelName: 'The Pan Halls', levelNumber: 2 });
    renderWithTable(<ScenePanel />, { snapshot });
    expect(within(scene()).getByRole('heading', { level: 2, name: 'The Pan Halls' })).toBeInTheDocument();
    expect(within(scene()).queryByRole('heading', { level: 3 })).toBeNull();
    expect(playersRead()).toHaveTextContent(LEVEL_TEXT);
  });

  it('heads a dungeon’s text alone with its name, because the title names the level', () => {
    const { snapshot, game } = exploring();
    offTheRooms(game);
    game.arrival = arrivalAt({ dungeon: DUNGEON_TEXT, level: '' });
    renderWithTable(<ScenePanel />, { snapshot });
    expect(within(scene()).getByRole('heading', { level: 3, name: PRIORY })).toBeInTheDocument();
  });

  it('keeps the level’s heading over its text in the room the party landed in, above the room’s own text', () => {
    const { snapshot, game } = exploring();
    game.arrival = arrivalAt({ level: LEVEL_TEXT, levelName: 'The Undercroft', areaId: 'gatehouse_stair' });
    renderWithTable(<ScenePanel />, { snapshot });
    expect(within(scene()).getByRole('heading', { level: 2, name: 'Gatehouse stair' })).toBeInTheDocument();
    expect(within(scene()).getByRole('heading', { level: 3, name: 'The Undercroft' })).toBeInTheDocument();
    const text = scene().textContent ?? '';
    expect(text.indexOf(LEVEL_TEXT)).toBeLessThan(text.indexOf('A flight of worn steps'));
  });

  it('shows the arrival sheet alone in a landing room with no text of its own', () => {
    const { snapshot, game } = exploring();
    const { area } = partyCell(snapshot);
    if (area === null) throw new Error('The party is in a passage.');
    area.description = '';
    game.arrival = arrivalAt({ level: LEVEL_TEXT, areaId: 'gatehouse_stair' });
    const { container } = renderWithTable(<ScenePanel />, { snapshot });
    expect(within(scene()).getByRole('heading', { level: 3, name: 'Level 1' })).toBeInTheDocument();
    expect(container.querySelector('[class*="sceneParchment"]')).toBeNull();
  });

  it('shows nothing for texts that are empty or only whitespace, and no fold button with nothing to fold', () => {
    const { snapshot, game } = exploring();
    offTheRooms(game);
    const level = game.view.explored[0];
    if (level) level.features = [];
    game.arrival = arrivalAt({ dungeon: '   ', level: ' \n\n ' });
    renderWithTable(<ScenePanel />, { snapshot });
    expect(playersRead()).toBeNull();
    expect(within(scene()).getByRole('heading', { level: 2, name: 'Level 1' })).toBeInTheDocument();
    expect(within(scene()).queryByRole('button')).toBeNull();
    expect(within(scene()).queryByText(/thing here|things here/)).toBeNull();
  });

  it('keeps the arrival while the party walks off the rooms, and drops it when the party walks into a room', () => {
    const { snapshot, game } = exploring();
    offTheRooms(game);
    game.arrival = arrivalAt({ dungeon: DUNGEON_TEXT, level: LEVEL_TEXT });
    const { store } = renderWithTable(<ScenePanel />, { snapshot });
    command(store, (next) => {
      offTheRooms(next, [31, 30]);
      next.arrival = arrivalAt({ dungeon: DUNGEON_TEXT, level: LEVEL_TEXT });
    });
    expect(playersRead()).toHaveTextContent(LEVEL_TEXT);
    command(store, (next) => offTheRooms(next, [14, 22]));
    expect(playersRead()).toBeNull();
    expect(within(scene()).getByRole('heading', { level: 2, name: 'Gatehouse stair' })).toBeInTheDocument();
  });

  it('keeps a room’s line breaks, paragraphs, and lines that start with a dash', () => {
    const { snapshot } = exploring();
    const { area } = partyCell(snapshot);
    if (area === null) throw new Error('The party is in a passage.');
    area.description =
      'Line 1 of 3.\nLine 2 of 3.\nLine 3 of 3.\n\nA second paragraph.\n- A ladder\n- A rope';
    const { container } = renderWithTable(<ScenePanel />, { snapshot });
    const note = container.querySelector('[class*="sceneParchment"]');
    if (note === null) throw new Error('No room text.');
    const paragraphs = note.querySelectorAll('p');
    expect(paragraphs[0]?.querySelectorAll('br')).toHaveLength(2);
    expect(paragraphs[0]?.textContent).toBe('Line 1 of 3.Line 2 of 3.Line 3 of 3.');
    expect(paragraphs[1]?.textContent).toBe('A second paragraph.');
    expect(paragraphs[2]).toHaveAttribute('data-run', 'dash');
    expect(paragraphs[2]?.textContent).toBe('- A ladder- A rope');
  });
});

/** Folds the panel and opens it again by hand, so the reader holds it. */
async function holdByHand(user: ReturnType<typeof renderWithTable>['user']) {
  await user.click(screen.getByRole('button', { name: 'Collapse' }));
  await user.click(screen.getByRole('button', { name: 'Expand' }));
}

describe('ScenePanel off the stage', () => {
  /** What the live region held at each commit while it was in the page. */
  const commits: string[] = [];

  /** The stage's rule (`Stage.tsx`): the panel is on the stage in a dungeon while the party explores. */
  function OnTheStage() {
    const location = usePartyLocation();
    const mode = useGameMode();
    useLayoutEffect(() => {
      const region = document.querySelector('[aria-label="Scene panel"] [aria-live="polite"]');
      if (region !== null) commits.push(region.textContent ?? '');
    });
    return <ScenePanel onStage={location?.kind === 'dungeon' && mode === 'exploring'} />;
  }

  function live() {
    return scene().querySelector('[aria-live="polite"]')?.textContent ?? '';
  }

  function settles() {
    return scene().querySelector('[class*="sceneSettle"]') !== null;
  }

  /** Takes the party from town into the dungeon, onto the fixture's gatehouse stair, as a first arrival. */
  function enterFromTown(store: TableStore) {
    const dungeon = exploring().game;
    const arrival = arrivalAt({ dungeon: DUNGEON_TEXT, areaId: 'gatehouse_stair' });
    command(
      store,
      (next) => {
        next.mode = dungeon.mode;
        next.view = structuredClone(dungeon.view);
        next.arrival = arrival;
      },
      { events: [entered('dungeon', 1, 'priory'), entered('area', 1, 'gatehouse_stair')], arrival },
    );
  }

  it('opens, announces, and settles when the party enters a dungeon from town, as for any arrival', async () => {
    commits.length = 0;
    const { store } = renderWithTable(<OnTheStage />, { snapshot: fixtureSnapshot('town', 'player') });
    expect(screen.queryByRole('region', { name: 'Scene panel' })).toBeNull();
    enterFromTown(store);
    expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
    // One place's text: the line names the dungeon, so its name isn't spoken again (A-02).
    await waitFor(() =>
      expect(live()).toMatch(
        /^The party .+\. The priory stands on a holm in a grey lake\. Reeds hide the causeway\. The party enters the gatehouse stair\. A flight of worn steps/,
      ),
    );
    // The region came into the page empty, so a screen reader hears the text as news.
    expect(commits[0]).toBe('');
    expect(settles()).toBe(true);
  });

  it('keeps a held panel open after a reload in town and a return, and a panel that opens by itself after it isn’t held', async () => {
    const first = renderWithTable(<OnTheStage />, { snapshot: exploring().snapshot });
    await holdByHand(first.user);
    first.unmount();
    const dungeon = exploring().game;
    const { store, user } = renderWithTable(<OnTheStage />, {
      snapshot: fixtureSnapshot('town', 'player'),
    });
    expect(screen.queryByRole('region', { name: 'Scene panel' })).toBeNull();
    // The party returns to a room whose text the reader has read, so nothing opens the panel by rule.
    command(
      store,
      (next) => {
        next.mode = dungeon.mode;
        next.view = structuredClone(dungeon.view);
        const room = next.view.explored[0]?.areas[0];
        if (room) room.description = '';
      },
      { events: [entered('dungeon', 1, 'priory')] },
    );
    expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
    // Collapse ends the hold, so the next arrival's panel opens by rule and folds on the reader's own step.
    await user.click(screen.getByRole('button', { name: 'Collapse' }));
    const level2 = arrivalAt({ level: LEVEL_TEXT, levelName: 'The Pan Halls', levelNumber: 2 });
    command(
      store,
      (next) => {
        onThePanHalls(next);
        next.arrival = level2;
      },
      { arrival: level2, events: [entered('level', 2, 'priory:2')] },
    );
    expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
    command(
      store,
      (next) => {
        onThePanHalls(next);
        offTheRooms(next, [6, 5]);
        next.arrival = level2;
      },
      { user_id: store.getState().user?.id },
    );
    expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument();
  });

  it('says a return when the party goes back from town to the square it left (A-04)', async () => {
    const town = fixtureSnapshot('town', 'player').game;
    const dungeon = exploring().game;
    if (town === null) throw new Error('The fixture has no game.');
    const { store } = renderWithTable(<OnTheStage />, { snapshot: exploring().snapshot });
    expect(live()).toBe('');
    command(store, (next) => {
      next.mode = town.mode;
      next.view = structuredClone(town.view);
    });
    expect(screen.queryByRole('region', { name: 'Scene panel' })).toBeNull();
    command(
      store,
      (next) => {
        next.mode = dungeon.mode;
        next.view = structuredClone(dungeon.view);
      },
      { events: [entered('dungeon', 1, 'priory')] },
    );
    await waitFor(() => expect(live()).toMatch(/^The party .+\.$/));
    expect(settles()).toBe(false);
  });

  it('opens on a real page load during an arrival, with no announcement and no settle motion', () => {
    const { snapshot, game } = exploring();
    game.arrival = arrivalAt({ dungeon: DUNGEON_TEXT, areaId: 'gatehouse_stair' });
    renderWithTable(<OnTheStage />, { snapshot });
    expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
    expect(live()).toBe('');
    expect(settles()).toBe(false);
  });

  it('settles once: Collapse then Expand, and I, don’t play it again', async () => {
    const { store, user } = renderWithTable(
      <>
        <ShortcutLayer />
        <OnTheStage />
      </>,
      { snapshot: fixtureSnapshot('town', 'player') },
    );
    enterFromTown(store);
    expect(settles()).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Collapse' }));
    await user.click(screen.getByRole('button', { name: 'Expand' }));
    expect(settles()).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Collapse' }));
    await user.keyboard('i');
    expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
    expect(settles()).toBe(false);
  });

  it('doesn’t settle when a referee with the lens on opens the arrival by hand', async () => {
    const town = fixtureSnapshot('town', 'referee');
    const { store, user } = renderWithTable(<OnTheStage />, {
      snapshot: town,
      preferences: { refereeLens: true },
    });
    const dungeon = exploring('referee').game;
    const arrival = arrivalAt({ dungeon: DUNGEON_TEXT, areaId: 'gatehouse_stair' });
    command(
      store,
      (next) => {
        next.mode = dungeon.mode;
        next.view = structuredClone(dungeon.view);
        next.arrival = arrival;
      },
      { events: [entered('dungeon', 1, 'priory')], arrival },
    );
    await user.click(screen.getByRole('button', { name: 'Expand' }));
    expect(playersRead()).toHaveTextContent(/The priory stands on a holm/);
    expect(settles()).toBe(false);
  });

  it('opens after a fight that started on the step into a new room, and says the room then', async () => {
    const { snapshot } = exploring();
    const { store } = renderWithTable(<OnTheStage />, { snapshot });
    command(store, (next) => offTheRooms(next));
    // The step into the room starts a fight, so the stage takes the panel away in the same update.
    command(
      store,
      (next) => {
        offTheRooms(next, [14, 22]);
        next.mode = 'encounter';
      },
      {
        events: [entered('area', 1, 'gatehouse_stair')],
        arrival: { dungeon: null, level: null, area_id: 'gatehouse_stair' },
      },
    );
    expect(screen.queryByRole('region', { name: 'Scene panel' })).toBeNull();
    command(store, (next) => {
      next.mode = 'exploring';
    });
    expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
    await waitFor(() =>
      expect(live()).toMatch(/^The party enters the gatehouse stair\. A flight of worn steps/),
    );
  });

  it('comes back from a fight in a place it already showed as the reader left it', async () => {
    const { snapshot } = exploring();
    const { store, user } = renderWithTable(<OnTheStage />, { snapshot });
    const fight = () => {
      command(store, (next) => {
        next.mode = 'encounter';
      });
      command(store, (next) => {
        next.mode = 'exploring';
      });
    };
    await user.click(screen.getByRole('button', { name: 'Collapse' }));
    fight();
    expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Expand' }));
    fight();
    expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
    expect(live()).toBe('');
  });

  it('reads no entry from an earlier game that reached the same revision', async () => {
    const { store } = renderWithTable(<OnTheStage />, { snapshot: exploring().snapshot });
    const game = store.getState().game;
    if (game === null) throw new Error('The fixture has no game.');
    // An earlier game's entry at the revision the next command reaches, which a restore can leave in the feed.
    act(() =>
      store.getState().receive({
        type: 'feed',
        entry: {
          seq: 500,
          created_at: '2026-11-20T18:46:00Z',
          user_id: OTHER_USER,
          visibility: 'everyone',
          to: [],
          kind: 'game',
          command_type: 'move_party',
          revision: game.revision + 1,
          session_id: 'an-earlier-session',
          events: [entered('level', 3, 'priory:3')],
          messages: [],
        } as GameEntry,
      }),
    );
    // The reader's own step off the rooms, whose answer arrives before its entry.
    command(
      store,
      (next) => offTheRooms(next),
      { user_id: store.getState().user?.id, seq: 501 },
      'game-only',
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(live()).toBe('');
  });

  it('moves focus to the title from the command palette, as I does', async () => {
    const { user } = renderWithTable(
      <>
        <ShortcutLayer />
        <OnTheStage />
      </>,
      { snapshot: exploring().snapshot },
    );
    await user.click(screen.getByRole('button', { name: 'Collapse' }));
    await user.keyboard('{Control>}k{/Control}');
    await user.keyboard('Open the scene panel');
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(within(scene()).getByRole('heading', { level: 2, name: 'Gatehouse stair' })).toHaveFocus(),
    );
    expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
  });
});

describe('ScenePanel opening and folding', () => {
  it('opens for everyone on a first arrival with text, even folded, and says the line and the text', async () => {
    const { snapshot } = exploring();
    const { store, user } = renderWithTable(<ScenePanel />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Collapse' }));
    command(
      store,
      (next) => {
        onThePanHalls(next);
        next.arrival = arrivalAt({ level: LEVEL_TEXT, levelName: 'The Pan Halls', levelNumber: 2 });
      },
      {
        events: [entered('level', 2, 'priory:2')],
        arrival: arrivalAt({ level: LEVEL_TEXT, levelName: 'The Pan Halls', levelNumber: 2 }),
        names: {
          members: {},
          groups: {},
          monsters: {},
          items: {},
          items_plural: {},
          dungeons: {},
          levels: { 'priory:2': 'The Pan Halls' },
        },
      },
    );
    expect(screen.getByRole('button', { name: 'Collapse' })).toHaveAttribute('aria-expanded', 'true');
    expect(playersRead()).toHaveTextContent(LEVEL_TEXT);
    const live = scene().querySelector('[aria-live="polite"]');
    await waitFor(() =>
      expect(live?.textContent).toMatch(/^The party .+\. The stair opens into a long hall of black stone\.$/),
    );
    // One place, under a title that names it: no name is spoken.
    expect(live?.textContent).not.toMatch(/Pan Halls\. The stair/);
  });

  it('leaves the panel as the reader left it on a return, and says the line alone', async () => {
    const { snapshot } = exploring();
    const { store, user } = renderWithTable(<ScenePanel />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Collapse' }));
    // Off every room here there is nothing to read or act on, so the panel is its title bar alone.
    command(store, (next) => offTheRooms(next));
    expect(within(scene()).queryByRole('button')).toBeNull();
    command(store, (next) => offTheRooms(next, [14, 22]), {
      events: [entered('area', 1, 'gatehouse_stair')],
    });
    expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument();
    await waitFor(() =>
      expect(scene().querySelector('[aria-live="polite"]')?.textContent).toBe(
        'The party enters the gatehouse stair.',
      ),
    );
  });

  it('opens on a first visit to a room with its text, and says the room’s text after its line', async () => {
    const { snapshot } = exploring();
    const { store, user } = renderWithTable(<ScenePanel />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Collapse' }));
    // Off every room here there is nothing to read or act on, so the panel is its title bar alone.
    command(store, (next) => offTheRooms(next));
    expect(within(scene()).queryByRole('button')).toBeNull();
    command(store, (next) => offTheRooms(next, [14, 22]), {
      events: [entered('area', 1, 'gatehouse_stair')],
      arrival: { dungeon: null, level: null, area_id: 'gatehouse_stair' },
    });
    expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
    await waitFor(() =>
      expect(scene().querySelector('[aria-live="polite"]')?.textContent).toMatch(
        /^The party enters the gatehouse stair\. A flight of worn steps/,
      ),
    );
  });

  it('opens on a first visit to a room with no text but a treasure, and not for a door alone', () => {
    const { snapshot, game } = exploring();
    const { area } = partyCell(snapshot);
    if (area === null) throw new Error('The party is in a passage.');
    area.description = '';
    const level = game.view.explored[0];
    if (level) level.features = [];
    addNorthDoor(snapshot);
    const { store } = renderWithTable(<ScenePanel />, { snapshot });
    // A page load opens the panel only for text to read.
    expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument();
    command(store, (next) => offTheRooms(next));
    command(store, (next) => offTheRooms(next, [14, 22]), {
      arrival: { dungeon: null, level: null, area_id: 'gatehouse_stair' },
    });
    // A door alone isn't something new to act on.
    expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument();
    command(store, (next) => offTheRooms(next));
    command(
      store,
      (next) => {
        offTheRooms(next, [14, 22]);
        const nextLevel = next.view.explored[0];
        if (nextLevel) nextLevel.features = [mapFeature({ ...CHEST, cell: [14, 22] })];
        next.view.features_here = [CHEST.id];
      },
      { arrival: { dungeon: null, level: null, area_id: 'gatehouse_stair' } },
    );
    expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
  });

  it('keeps the panel open when another member steps inside the same place, with no timer', () => {
    vi.useFakeTimers();
    try {
      const { snapshot, game } = exploring();
      offTheRooms(game);
      game.arrival = arrivalAt({ level: LEVEL_TEXT });
      const { store } = renderWithTable(<ScenePanel />, { snapshot });
      command(store, (next) => {
        offTheRooms(next, [31, 30]);
        next.arrival = arrivalAt({ level: LEVEL_TEXT });
      });
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('folds when the reader’s own step stays inside the place, once the step’s entry says who sent it', () => {
    const { snapshot, game } = exploring();
    offTheRooms(game);
    game.arrival = arrivalAt({ level: LEVEL_TEXT });
    const { store } = renderWithTable(<ScenePanel />, { snapshot });
    const me = snapshot.user.id;
    command(
      store,
      (next) => {
        offTheRooms(next, [31, 30]);
        next.arrival = arrivalAt({ level: LEVEL_TEXT });
      },
      { user_id: me },
      'game-only',
    );
    // The reader's own HTTP response can arrive before the feed entry: nothing folds until the entry says who moved.
    expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
    const revision = store.getState().game?.revision ?? 0;
    act(() =>
      store.getState().receive({
        type: 'feed',
        entry: {
          seq: 99,
          created_at: '2026-11-26T18:46:00Z',
          user_id: me,
          visibility: 'everyone',
          to: [],
          kind: 'game',
          command_type: 'move_party',
          revision,
          session_id: game.session_id,
          events: [],
          messages: [],
        },
      }),
    );
    expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument();
  });

  it('folds when the reader presses the map', () => {
    const { snapshot } = exploring();
    renderWithTable(<ScenePanel />, { snapshot });
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-roledescription', 'map');
    document.body.append(canvas);
    act(() => {
      canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    });
    expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument();
    canvas.remove();
  });

  describe('a panel the reader opened', () => {
    /** Folds the panel and opens it again by hand, so the reader holds it. */
    async function hold(user: ReturnType<typeof renderWithTable>['user']) {
      await user.click(screen.getByRole('button', { name: 'Collapse' }));
      await user.click(screen.getByRole('button', { name: 'Expand' }));
      expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
    }

    /** The reader's own step inside the place, once the step's entry says who sent it. */
    function readerStep(store: TableStore, position: [number, number]) {
      command(
        store,
        (next) => {
          offTheRooms(next, position);
          next.arrival = arrivalAt({ level: LEVEL_TEXT });
        },
        { user_id: store.getState().user?.id },
      );
    }

    function offTheRoomsWithText() {
      const { snapshot, game } = exploring();
      offTheRooms(game);
      game.arrival = arrivalAt({ level: LEVEL_TEXT });
      return snapshot;
    }

    it('stays open through the reader’s own step inside the place', async () => {
      const { store, user } = renderWithTable(<ScenePanel />, { snapshot: offTheRoomsWithText() });
      await hold(user);
      readerStep(store, [31, 30]);
      expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
    });

    it('stays open when the reader presses the map', async () => {
      const { user } = renderWithTable(<ScenePanel />, { snapshot: exploring().snapshot });
      await hold(user);
      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-roledescription', 'map');
      document.body.append(canvas);
      act(() => {
        canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      });
      expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
      canvas.remove();
    });

    it('stays open in a new place, whose title and text replace the old ones', async () => {
      const { store, user } = renderWithTable(<ScenePanel />, { snapshot: exploring().snapshot });
      await hold(user);
      expect(screen.getByRole('heading', { level: 2, name: 'Gatehouse stair' })).toBeInTheDocument();
      // The reader's own step into another room, which the party has visited before, so nothing opens it by rule.
      command(
        store,
        (next) => {
          next.view.explored[0]?.areas.push(
            enteredArea({
              id: 'chapel',
              name: 'Chapel',
              description: 'Cold air smells of old wax.',
              cells: [[40, 40]],
            }),
          );
          offTheRooms(next, [40, 40]);
        },
        { user_id: store.getState().user?.id, events: [entered('area', 1, 'chapel')] },
      );
      expect(screen.getByRole('heading', { level: 2, name: 'Chapel' })).toBeInTheDocument();
      expect(screen.getByText(/Cold air smells of old wax/)).toBeInTheDocument();
      expect(screen.queryByText(/A flight of worn steps runs down/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
    });

    it('returns to its normal height on the reader’s own step and stays open', async () => {
      const tall = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(2000);
      try {
        const { store, user } = renderWithTable(<ScenePanel />, { snapshot: offTheRoomsWithText() });
        await hold(user);
        await user.click(screen.getByRole('button', { name: 'Show more' }));
        expect(scene()).toHaveAttribute('data-tall', 'true');
        readerStep(store, [31, 30]);
        expect(scene()).not.toHaveAttribute('data-tall');
        expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Show more' })).toBeInTheDocument();
      } finally {
        tall.mockRestore();
      }
    });

    it('returns to its normal height in a new place, whoever moved the party', async () => {
      const tall = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(2000);
      try {
        const { store, user } = renderWithTable(<ScenePanel />, { snapshot: exploring().snapshot });
        await hold(user);
        await user.click(screen.getByRole('button', { name: 'Show more' }));
        expect(scene()).toHaveAttribute('data-tall', 'true');
        command(
          store,
          (next) => {
            next.view.explored[0]?.areas.push(
              enteredArea({
                id: 'chapel',
                name: 'Chapel',
                description: 'Cold air smells of old wax.',
                cells: [[40, 40]],
              }),
            );
            offTheRooms(next, [40, 40]);
          },
          { events: [entered('area', 1, 'chapel')] },
        );
        expect(screen.getByRole('heading', { level: 2, name: 'Chapel' })).toBeInTheDocument();
        expect(scene()).not.toHaveAttribute('data-tall');
        expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
      } finally {
        tall.mockRestore();
      }
    });

    it('ends the hold when the reader presses Collapse, so the next arrival opens it by rule and a step folds it', async () => {
      const { store, user } = renderWithTable(<ScenePanel />, { snapshot: offTheRoomsWithText() });
      await hold(user);
      await user.click(screen.getByRole('button', { name: 'Collapse' }));
      expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument();
      const level2 = arrivalAt({ level: LEVEL_TEXT, levelName: 'The Pan Halls', levelNumber: 2 });
      command(
        store,
        (next) => {
          onThePanHalls(next);
          next.arrival = level2;
        },
        { arrival: level2, events: [entered('level', 2, 'priory:2')] },
      );
      expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
      command(
        store,
        (next) => {
          onThePanHalls(next);
          offTheRooms(next, [6, 5]);
          next.arrival = level2;
        },
        { user_id: store.getState().user?.id },
      );
      expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument();
    });

    it('is what I makes of a panel that opened by itself', async () => {
      const { store, user } = renderWithTable(
        <>
          <ShortcutLayer />
          <ScenePanel />
        </>,
        { snapshot: offTheRoomsWithText() },
      );
      // Opened by rule on the page load, so the reader's step would fold it.
      expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
      await user.keyboard('i');
      readerStep(store, [31, 30]);
      expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
    });

    it('isn’t held by an Expand during the fight’s summary that the summary’s close undoes', async () => {
      const { store, user } = renderWithTable(<ScenePanel />, { snapshot: offTheRoomsWithText() });
      await user.click(screen.getByRole('button', { name: 'Collapse' }));
      act(() => useCombatStage.getState().showAftermath(<p>The goblins are beaten</p>));
      await user.click(screen.getByRole('button', { name: 'Expand' }));
      act(() => useCombatStage.getState().closeAftermath());
      // The summary closed and the panel is as it was before it: folded, and not held.
      expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument();
      expect(localStorage.length).toBe(0);
      expect(store.getState().game).not.toBeNull();
    });

    it('comes back after the fight’s summary, still held', async () => {
      const { store, user } = renderWithTable(<ScenePanel />, { snapshot: offTheRoomsWithText() });
      await hold(user);
      act(() => useCombatStage.getState().showAftermath(<p>The goblins are beaten</p>));
      expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument();
      act(() => useCombatStage.getState().closeAftermath());
      expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
      readerStep(store, [31, 30]);
      expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
    });

    it('survives a reload, even where the place has nothing to open it by rule', async () => {
      const first = renderWithTable(<ScenePanel />, { snapshot: exploring().snapshot });
      await hold(first.user);
      first.unmount();
      const { snapshot } = exploring();
      const { area } = partyCell(snapshot);
      if (area === null) throw new Error('The party is in a passage.');
      area.description = '';
      addNorthDoor(snapshot);
      renderWithTable(<ScenePanel />, { snapshot });
      expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
    });

    it('doesn’t carry over to another user of the same browser', async () => {
      const first = renderWithTable(<ScenePanel />, { snapshot: exploring().snapshot });
      await hold(first.user);
      first.unmount();
      const { snapshot } = exploring();
      snapshot.user = { ...snapshot.user, id: 'usr_second' };
      const { area } = partyCell(snapshot);
      if (area === null) throw new Error('The party is in a passage.');
      area.description = '';
      addNorthDoor(snapshot);
      renderWithTable(<ScenePanel />, { snapshot });
      expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument();
    });
  });

  it('doesn’t open by itself for a referee with the lens on, and does with the lens off', async () => {
    for (const lens of [true, false]) {
      const { snapshot } = exploring('referee');
      const { store, user, unmount } = renderWithTable(<ScenePanel />, {
        snapshot,
        preferences: { refereeLens: lens },
      });
      if (lens) expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument();
      else await user.click(screen.getByRole('button', { name: 'Collapse' }));
      command(
        store,
        (next) => {
          onThePanHalls(next);
          next.arrival = arrivalAt({ level: LEVEL_TEXT, levelName: 'The Pan Halls', levelNumber: 2 });
        },
        { arrival: arrivalAt({ level: LEVEL_TEXT, levelName: 'The Pan Halls', levelNumber: 2 }) },
      );
      expect(screen.getByRole('button', { name: lens ? 'Expand' : 'Collapse' })).toBeInTheDocument();
      unmount();
    }
  });

  it('opens and moves focus to the title with I', async () => {
    const { snapshot } = exploring();
    const { user } = renderWithTable(
      <>
        <ShortcutLayer />
        <ScenePanel />
      </>,
      { snapshot },
    );
    await user.click(screen.getByRole('button', { name: 'Collapse' }));
    await user.keyboard('i');
    expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
    expect(within(scene()).getByRole('heading', { level: 2, name: 'Gatehouse stair' })).toHaveFocus();
  });

  it('offers Show more when the text is taller than the panel, and Show less makes it its normal height', async () => {
    const tall = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(2000);
    try {
      const { snapshot } = exploring();
      const { user } = renderWithTable(<ScenePanel />, { snapshot });
      const more = screen.getByRole('button', { name: 'Show more' });
      expect(more).toHaveAttribute('aria-expanded', 'false');
      await user.click(more);
      expect(scene()).toHaveAttribute('data-tall', 'true');
      const less = screen.getByRole('button', { name: 'Show less' });
      expect(less).toHaveAttribute('aria-expanded', 'true');
      expect(less).toHaveFocus();
      await user.click(less);
      expect(scene()).not.toHaveAttribute('data-tall');
      // A fold ends the tall state, and Expand opens the panel at its normal height.
      await user.click(screen.getByRole('button', { name: 'Show more' }));
      await user.click(screen.getByRole('button', { name: 'Collapse' }));
      await user.click(screen.getByRole('button', { name: 'Expand' }));
      expect(scene()).not.toHaveAttribute('data-tall');
    } finally {
      tall.mockRestore();
    }
  });

  it('reports where it is, and whether it is tall, for the map to keep the party clear and the controls reachable', async () => {
    const tall = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(2000);
    try {
      const { snapshot } = exploring();
      const { user, unmount } = renderWithTable(<ScenePanel />, { snapshot });
      expect(useMapFeedback.getState().sceneRect?.tall).toBe(false);
      await user.click(screen.getByRole('button', { name: 'Show more' }));
      expect(useMapFeedback.getState().sceneRect?.tall).toBe(true);
      await user.click(screen.getByRole('button', { name: 'Show less' }));
      expect(useMapFeedback.getState().sceneRect?.tall).toBe(false);
      await user.click(screen.getByRole('button', { name: 'Collapse' }));
      expect(useMapFeedback.getState().sceneRect).toBeNull();
      unmount();
    } finally {
      tall.mockRestore();
    }
  });

  it('sets its size from the stage: a width and a cap that one function in sceneSize.ts works out', () => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    try {
      window.innerWidth = 338;
      window.innerHeight = 747;
      const { snapshot } = exploring();
      renderWithTable(<ScenePanel />, { snapshot });
      const panel = scene();
      expect(panel).toHaveAttribute('data-compact', 'true');
      expect(panel.style.getPropertyValue('--scene-stage-width')).toBe('338px');
      expect(panel.style.getPropertyValue('--scene-max-height')).toBe('373.5px');
    } finally {
      window.innerWidth = width;
      window.innerHeight = height;
    }
  });

  it('folds once under the notice about who is left on a compact stage, and the reader can expand it', async () => {
    const width = window.innerWidth;
    try {
      window.innerWidth = 338;
      const { snapshot } = exploring();
      function Panel() {
        const [left, setLeft] = useState(false);
        return (
          <>
            <button onClick={() => setLeft(true)}>Leave one person</button>
            <ScenePanel underNotice={left} />
          </>
        );
      }
      const { user } = renderWithTable(<Panel />, { snapshot });
      expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Leave one person' }));
      await user.click(screen.getByRole('button', { name: 'Expand' }));
      expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
    } finally {
      window.innerWidth = width;
    }
  });

  it('folds for a pick on a compact stage and returns as the reader left it, tall included', async () => {
    const tall = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(2000);
    const width = window.innerWidth;
    try {
      window.innerWidth = 338;
      const { snapshot } = exploring();
      const { user } = renderWithTable(<ScenePanel />, { snapshot });
      await user.click(screen.getByRole('button', { name: 'Show more' }));
      expect(scene()).toHaveAttribute('data-tall', 'true');
      let pick: Promise<unknown> = Promise.resolve();
      act(() => {
        pick = useMapBus.getState().requestPick({ kind: 'cell', prompt: 'Pick a square' });
      });
      expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument();
      expect(scene()).toHaveAttribute('data-tall', 'true');
      act(() => useMapBus.getState().cancelPick());
      await pick;
      expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Show less' })).toBeInTheDocument();
      expect(scene()).toHaveAttribute('data-tall', 'true');
    } finally {
      window.innerWidth = width;
      tall.mockRestore();
    }
  });

  it('keeps its place for a pick on a wide stage', () => {
    const { snapshot } = exploring();
    renderWithTable(<ScenePanel />, { snapshot });
    act(() => {
      void useMapBus.getState().requestPick({ kind: 'cell', prompt: 'Pick a square' });
    });
    expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument();
    act(() => useMapBus.getState().cancelPick());
  });

  it('offers no Show more when the text fits', () => {
    const { snapshot } = exploring();
    renderWithTable(<ScenePanel />, { snapshot });
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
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
    // The card has one turn chosen in a dungeon.
    await user.click(
      within(screen.getByRole('region', { name: 'Rest' })).getByRole('button', { name: 'Rest' }),
    );
    expect(api.sendCommand).toHaveBeenCalledWith(
      expect.any(String),
      { command_type: 'rest', kind: 'turn' },
      game.revision,
    );
    // The toast shows the line, and the kit repeats it in a live region.
    expect((await screen.findAllByText('Nothing seems to happen.')).length).toBeGreaterThan(0);
  });

  it('offers every other legal command under More, and the character sheet for items', async () => {
    const { snapshot, game } = exploring();
    game.commands.push({ ...(game.commands[0] as object), command_type: 'approach', kind: 'play' } as never);
    const { user } = renderWithTable(<Bar />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'More' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Cast a spell' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Drop items' })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: /Move the party/ })).toBeNull();
    // The group's row in the room has the one Approach.
    expect(within(menu).queryByRole('menuitem', { name: /Approach/ })).toBeNull();
  });

  it('keeps the same buttons on a stair, which the room has the button for and U climbs', async () => {
    const plain = exploring();
    const names = () => screen.getAllByRole('button').map((button) => button.textContent);
    const first = renderWithTable(<Bar />, { snapshot: plain.snapshot });
    const before = names();
    first.unmount();
    const { snapshot, game } = exploring();
    const { level, position } = partyCell(snapshot);
    level.transitions = [{ kind: 'stairs_up', position, side: null }];
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(result(game, { events: [] }));
    const { user } = renderWithTable(
      <>
        <ShortcutLayer />
        <Bar />
      </>,
      { snapshot, api },
    );
    expect(names()).toEqual(before);
    await user.keyboard('u');
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'use_stairs' },
        game.revision,
      ),
    );
  });

  it('says why Shift+R cannot reach an exit across an unmapped gap', async () => {
    const { snapshot, game } = exploring();
    game.view.can_travel_to_town = false;
    const { level, position } = partyCell(snapshot);
    level.entrance = [position[0] + 10, position[1]];
    level.cells.push(level.entrance);
    const api = createFakeApi();
    const { user } = renderWithTable(
      <>
        <ShortcutLayer />
        <Bar />
      </>,
      { snapshot, api },
    );
    await user.keyboard('{Shift>}R{/Shift}');
    expect(useMapFeedback.getState().message?.text).toBe("The party doesn't know the way out of this level.");
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('returns to town with Shift+R where the player view says the party can travel', async () => {
    const { snapshot } = exploring();
    if (snapshot.game) snapshot.game.view.can_travel_to_town = true;
    const api = createFakeApi();
    const { game } = snapshot;
    if (game === null) throw new Error('The fixture has no game.');
    api.sendCommand.mockResolvedValue(result(game, { events: [] }));
    const { user } = renderWithTable(
      <>
        <ShortcutLayer />
        <Bar />
      </>,
      { snapshot, api },
    );
    // The room's row has the button.
    expect(screen.queryByRole('button', { name: 'Return to town' })).toBeNull();
    await user.keyboard('{Shift>}R{/Shift}');
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'travel_to_town' },
        game.revision,
      ),
    );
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

  it('shows a member who already listened in the Listen menu, off, with the reason', async () => {
    const { snapshot } = exploring();
    addNorthDoor(snapshot, {
      listen_rejections: rejectionMap({ 'character-0001': ['exploration.listen.already_tried'] }),
    });
    const { user } = renderWithTable(<Bar />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Listen' }));
    expect(await screen.findByRole('menuitem', { name: 'Wren' })).not.toHaveAttribute('aria-disabled');
    const brenna = screen.getByRole('menuitem', { name: /^Brenna/ });
    expect(brenna).toHaveAttribute('aria-disabled', 'true');
    expect(brenna).toHaveTextContent('Brenna has already listened at this door.');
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
    for (const name of ['Search', 'Rest']) {
      const button = screen.getByRole('button', { name });
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).toHaveAccessibleDescription(`${caller.name} is the caller.`);
    }
  });
});
