import type { GameState } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShownModeProvider, useCombatStage, useHeldMode } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { Stage } from '../../table/Stage';
import { installCanvas } from './board/testSupport';
import { resetPickState } from './pick';
import { resetTacticalUi, useTacticalUi } from './state';
import { TacticalStage } from './TacticalStage';

/** A drawing path that accepts every call, for the map that returns once the board leaves. */
class QuietPath {
  constructor() {
    return new Proxy(this, { get: (target, key) => Reflect.get(target, key) ?? (() => undefined) });
  }
}

class QuietObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const BOARD = /^Battle board/;

let restore: () => void;

beforeEach(() => {
  resetTacticalUi();
  resetPickState();
  useCombatStage.getState().reset();
  restore = installCanvas();
  vi.stubGlobal('ResizeObserver', QuietObserver);
  vi.stubGlobal('Path2D', QuietPath);
});

afterEach(() => {
  restore();
  vi.restoreAllMocks();
});

function accepted(game: GameState) {
  return {
    accepted: true,
    rejections: [],
    events: [],
    messages: [],
    mode: game.mode,
    ended: false,
    revision: game.revision,
    game,
  };
}

/** Puts the keyboard cursor on a square of the board and presses Enter there. */
function chooseSquare(square: [number, number]): void {
  const board = useTacticalUi.getState().board;
  if (!board) throw new Error('The stage has no board.');
  act(() => board.setCursor(square));
  act(() => {
    screen
      .getByRole('application')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
}

function round(role: 'player' | 'referee' = 'player', api = createFakeApi()) {
  const snapshot: Snapshot = fixtureSnapshot('tactical-round', role);
  api.sendCommand.mockResolvedValue(accepted(snapshot.game as GameState));
  useTacticalUi.setState({ selected: 'character-0001' });
  return { api, snapshot };
}

describe('the board in a round', () => {
  it('moves the selected member to a square the preview lists', async () => {
    const { api, snapshot } = round();
    const { store } = renderWithTable(<TacticalStage />, { snapshot, api });
    const preview = snapshot.tactical?.turns['character-0001'];
    const move = preview?.moves[0];
    if (!move) throw new Error('The fixture offers no move.');
    chooseSquare([move.square[0], move.square[1]]);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    const [tableId, command] = api.sendCommand.mock.calls[0] ?? [];
    expect(tableId).toBe(store.getState().tableId);
    expect(command).toMatchObject({ command_type: 'move_combatant', character_id: 'character-0001' });
    const path = (command as unknown as { path: number[][] }).path;
    expect(path.at(-1)).toEqual([...move.square]);
  });

  it('attacks a creature that the preview lists with the weapon it lists', async () => {
    const { api, snapshot } = round();
    const preview = snapshot.tactical?.turns['character-0001'];
    if (!preview) throw new Error('The fixture has no preview.');
    preview.attacks = [{ target_id: 'monster-0001', weapon_id: 'sword', kind: 'melee' }] as never;
    renderWithTable(<TacticalStage />, { snapshot, api });
    chooseSquare([16, 18]);
    // The others in the party haven't moved, so closing their phases asks first.
    const dialog = await screen.findByRole('alertdialog', {
      name: 'End the movement and missile fire phases?',
    });
    expect(api.sendCommand).not.toHaveBeenCalled();
    act(() => within(dialog).getByRole('button', { name: 'Attack' }).click());
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({
      command_type: 'take_tactical_action',
      action: {
        character_id: 'character-0001',
        action: 'attack',
        targets: ['monster-0001'],
        weapon_id: 'sword',
      },
    });
  });

  it("offers nothing for another person's member", async () => {
    const { api, snapshot } = round();
    useTacticalUi.setState({ selected: 'character-0003' });
    renderWithTable(<TacticalStage />, { snapshot, api });
    const move = snapshot.tactical?.turns['character-0003']?.moves[0];
    if (!move) throw new Error('The fixture offers no move.');
    chooseSquare([move.square[0], move.square[1]]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('draws no hit points for a monster when the referee has the lens off', () => {
    const { api, snapshot } = round('referee');
    renderWithTable(<TacticalStage />, { snapshot, api, preferences: { refereeLens: false } });
    const monster = useTacticalUi.getState().board?.tokens.get('monster-0001');
    expect(monster).toBeDefined();
    expect(monster?.hp ?? null).toBeNull();
  });

  it('draws the hit points of a monster when the referee has the lens on', () => {
    const { api, snapshot } = round('referee');
    renderWithTable(<TacticalStage />, { snapshot, api, preferences: { refereeLens: true } });
    expect(useTacticalUi.getState().board?.tokens.get('monster-0001')?.hp ?? null).not.toBeNull();
  });
});

/** The shell's hold on the fight's mode, which keeps the board on screen after the game moves on. */
function HeldStage() {
  const mode = useHeldMode();
  return (
    <ShownModeProvider mode={mode}>
      <Stage />
    </ShownModeProvider>
  );
}

/** The game after the battle ends: exploring, with no battle on the grid. */
function afterBattle(game: GameState): GameState {
  return {
    ...game,
    revision: game.revision + 1,
    mode: 'exploring',
    view: { ...game.view, encounter: null },
  } as unknown as GameState;
}

describe('the end of the battle', () => {
  it('shows the summary once when the board leaves with the battle, and leaves it closed after the person closes it', async () => {
    const { api, snapshot } = round();
    const { store } = renderWithTable(<Stage />, { snapshot, api });
    const shown = vi.spyOn(useCombatStage.getState(), 'showAftermath');
    act(() => store.getState().receiveGame(afterBattle(store.getState().game as GameState)));
    await waitFor(() => expect(useCombatStage.getState().aftermath).not.toBeNull());
    expect(shown).toHaveBeenCalledTimes(1);
    act(() => useCombatStage.getState().closeAftermath());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(useCombatStage.getState().aftermath).toBeNull();
    expect(shown).toHaveBeenCalledTimes(1);
  });

  it('keeps the board under the summary until the person closes it, and does not open the summary again', async () => {
    const { api, snapshot } = round();
    const { store } = renderWithTable(<HeldStage />, { snapshot, api });
    const shown = vi.spyOn(useCombatStage.getState(), 'showAftermath');
    act(() => store.getState().receiveGame(afterBattle(store.getState().game as GameState)));
    await waitFor(() => expect(useCombatStage.getState().aftermath).not.toBeNull(), { timeout: 4000 });
    expect(shown).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('application', { name: BOARD })).toBeInTheDocument();
    act(() => useCombatStage.getState().closeAftermath());
    await waitFor(() => expect(screen.queryByRole('application', { name: BOARD })).not.toBeInTheDocument());
    expect(useCombatStage.getState().aftermath).toBeNull();
    expect(shown).toHaveBeenCalledTimes(1);
    expect(useTacticalUi.getState().ended).toBe(false);
  });
});
