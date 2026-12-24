import type { FeedEntry, GameState } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShownModeProvider, useCombatStage, useHeldMode } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { StoryProvider } from '../../feed';
import { Stage } from '../../table/Stage';
import { installCanvas } from './board/testSupport';
import { resetPickState, usePickState } from './pick';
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

/** The stage with the story folded away, as the play screen has it. */
function StoryStage() {
  return (
    <StoryProvider visible={false}>
      <Stage />
    </StoryProvider>
  );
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

describe('an area aimed on the board', () => {
  const bolt = {
    action: 'use_item',
    spell_id: null,
    spell_mode: null,
    reversed: false,
    item_id: 'wand_of_fire_balls',
    accepted_untargeted: false,
    targets: [],
    aim: { kind: 'point', range_feet: 240 },
    rejection: null,
  };

  it('sets the aim with the cursor, and sends it with Enter only once the answer for that aim is in', async () => {
    const { api, snapshot } = round();
    const preview = snapshot.tactical?.turns['character-0001'];
    if (!preview) throw new Error('The fixture has no preview.');
    preview.magic = [bolt] as never;
    let resolve: (result: unknown) => void = () => undefined;
    api.previewTacticalArea.mockImplementation(() => new Promise((done) => (resolve = done)) as never);
    renderWithTable(<TacticalStage />, { snapshot, api });
    act(() =>
      usePickState.getState().startPick({
        kind: 'aim',
        memberId: 'character-0001',
        option: bolt as never,
        name: 'wand of fire balls',
        base: { character_id: 'character-0001', action: 'use_item', item_id: 'wand_of_fire_balls' },
        candidates: [],
        want: null,
        repeat: false,
        picks: [],
        start: null,
        aimKind: 'point',
      }),
    );
    chooseSquare([16, 22]);
    expect(usePickState.getState().aim).toEqual([16, 22]);
    await waitFor(() => expect(api.previewTacticalArea).toHaveBeenCalled());
    // The answer is not in, so Enter sets the aim and sends nothing.
    chooseSquare([16, 22]);
    expect(api.sendCommand).not.toHaveBeenCalled();
    await act(async () => {
      resolve({ revision: 1, rejections: [], squares: [], affected: [], unavailable: false });
      await Promise.resolve();
    });
    await waitFor(() => expect(usePickState.getState().area?.result).not.toBeNull());
    chooseSquare([16, 22]);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({
      action: { action: 'use_item', item_id: 'wand_of_fire_balls', aim: [16, 22] },
    });
  });
});

/** The shell's hold on the fight's mode, which keeps the board on screen after the game moves on. */
function HeldStage() {
  const mode = useHeldMode();
  return (
    <ShownModeProvider mode={mode}>
      <StoryStage />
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

/** The entry in which the referee lets the monsters go, at the revision of `game`. */
function letGo(game: GameState, seq: number) {
  return {
    seq,
    created_at: '2026-12-13T18:46:00Z',
    user_id: null,
    visibility: 'everyone',
    to: [],
    kind: 'game',
    command_type: 'end_encounter',
    revision: game.revision,
    session_id: game.session_id,
    messages: [],
    events: [
      { event_type: 'battle_ended', code: 'battle.ended.fled', visibility: 'player' },
      { event_type: 'encounter_ended', code: 'encounter.ended', visibility: 'player', outcome: 'departed' },
    ],
  } as unknown as FeedEntry;
}

describe('the end of the battle', () => {
  it('closes with no summary when the referee breaks the battle off before a round resolves', async () => {
    const snapshot = fixtureSnapshot('tactical-declare', 'player');
    const { store } = renderWithTable(<StoryStage />, { snapshot });
    expect(screen.getByRole('application', { name: BOARD })).toBeInTheDocument();
    const after = afterBattle(store.getState().game as GameState);
    act(() => {
      store
        .getState()
        .receive({ type: 'feed', entry: letGo(after, (snapshot.feed.entries.at(-1)?.seq ?? 0) + 1) });
      store.getState().receiveGame(after);
    });
    await waitFor(() => expect(screen.queryByRole('application', { name: BOARD })).not.toBeInTheDocument());
    const said = () =>
      [...document.querySelectorAll('[aria-live="polite"]')].map((region) => region.textContent ?? '');
    await waitFor(() => expect(said().some((text) => /^The party leaves /.test(text))).toBe(true));
    expect(useCombatStage.getState().aftermath).toBeNull();
  });

  it('shows the summary once when the board leaves with the battle, and leaves it closed after the person closes it', async () => {
    const { api, snapshot } = round();
    const { store } = renderWithTable(<StoryStage />, { snapshot, api });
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
