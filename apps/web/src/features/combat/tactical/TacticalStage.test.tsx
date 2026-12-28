import type { TacticalMagicOption } from '@bxvtt/shared/bxapi';
import type { FeedEntry, GameEvent, GameState, TacticalState } from '@bxvtt/shared/protocol';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShortcutLayer, ShownModeProvider, useCombatStage, useHeldMode, usePreferences } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { ActionBar, Button, Popover } from '@/ui';
import { StoryProvider } from '../../feed';
import { Stage } from '../../table/Stage';
import { openingEntry } from './playbackOpening.fixtures';
import { BattleTab } from './BattleTab';
import type { Board } from './board';
import { installCanvas } from './board/testSupport';
import { pickCursor, resetPickState, usePickState } from './pick';
import { PickKeys } from './PickKeys';
import { resetTacticalUi, useTacticalUi } from './state';
import { TacticalActions } from './TacticalActions';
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

/** Gives the canvas a size of 300 by 300 pixels, so the board places its camera. */
function sizeCanvas(): void {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
}

describe('the board view', () => {
  const press = (name: string) => act(() => screen.getByRole('button', { name }).click());
  const control = (name: string) => screen.getByRole('button', { name });

  it('keeps the fight open with only chips and does not locate a group with no public figure', () => {
    const { api, snapshot } = round();
    const view = snapshot.game?.view;
    const encounter = view?.encounter;
    const group = encounter?.groups[0];
    if (!view || !encounter?.tactical || !group) throw new Error('Missing battle');
    view.location = { kind: 'wilderness' };
    encounter.tactical.combatants = encounter.tactical.combatants.filter((c) => c.side === 'party');
    encounter.groups = [
      { ...group, label: 'orc', label_plural: 'orcs', count: 2, distance_feet: null, approaching: false },
      {
        ...group,
        id: 'far',
        label: 'wolf',
        label_plural: 'wolves',
        count: 2,
        distance_feet: 160,
        approaching: true,
      },
      { ...group, id: 'gone', count: 0 },
    ];
    renderWithTable(<TacticalStage />, { snapshot, api });
    const list = screen.getByRole('list', { name: 'Foes' });
    expect(list.children).toHaveLength(2);
    expect(screen.getByRole('listitem', { name: '2 orcs' })).toHaveTextContent(/^Orcs ×2$/);
    expect(
      screen.getByRole('listitem', {
        name: '2 wolves, approaching, 160 feet from where the party formed up',
      }),
    ).toHaveTextContent('Approaching');
    expect(screen.getByRole('region', { name: 'Battlefield' })).toBeVisible();
  });

  it('frames the member and the exit when the exit button takes focus', async () => {
    sizeCanvas();
    const { snapshot, api } = round();
    const game = snapshot.game;
    const view = game?.view.encounter?.tactical;
    const preview = snapshot.tactical?.turns['character-0001'];
    if (!game || !view || !preview) throw new Error('Missing turn');
    game.view.location = { kind: 'wilderness' };
    Object.assign(view, {
      width: 37,
      height: 25,
      origin: [0, 0],
      seen: null,
      exits: ['0,12:west'],
      acting: ['character-0001'],
    });
    const member = view.combatants.find((c) => c.id === 'character-0001');
    if (!member) throw new Error('Missing member');
    member.square = [7, 12];
    preview.exits = [{ exit: '0,12:west', square: [0, 12], cost: 16, movement_left: 0 }];
    renderWithTable(
      <>
        <TacticalStage />
        <BattleTab />
      </>,
      { snapshot, api },
    );
    const board = useTacticalUi.getState().board;
    if (!board) throw new Error('Missing board');
    const exit = await screen.findByRole('button', { name: 'Leave by the west exit' });
    expect(board.pointOf([0, 12])?.[0]).toBeLessThan(0);
    act(() => exit.focus());
    for (const square of [member.square, [0, 12] as const]) {
      const at = board.pointOf(square);
      expect(at?.[0]).toBeGreaterThan(0);
      expect(at?.[0]).toBeLessThan(board.clearSize.width);
      expect(at?.[1]).toBeGreaterThan(0);
      expect(at?.[1]).toBeLessThan(board.clearSize.height);
    }
  });

  it('changes the chip and edge button as the figures enter and walk, before the turn ends', async () => {
    sizeCanvas();
    const { snapshot, api } = round();
    const game = snapshot.game;
    const view = game?.view.encounter?.tactical;
    const group = game?.view.encounter?.groups[0];
    if (!game || !view || !group) throw new Error('Missing battle');
    game.view.location = { kind: 'wilderness' };
    Object.assign(view, { width: 37, height: 30, origin: [0, 0], seen: null });
    view.combatants = view.combatants.filter((c) => c.side === 'party');
    group.approaching = true;
    group.distance_feet = 120;
    game.view.encounter?.groups.push({
      ...group,
      id: 'far',
      label: 'wolf',
      label_plural: 'wolves',
      members: [],
      distance_feet: 340,
    });
    const { store } = renderWithTable(<TacticalStage />, { snapshot, api, preferences: { motion: 'full' } });
    const board = useTacticalUi.getState().board;
    if (!board) throw new Error('Missing board');
    board.setFollow(false);
    const walk = board.walk.bind(board);
    let start: () => void = () => {};
    let finish: () => void = () => {};
    const beforeWalk = new Promise<void>((resolve) => {
      start = resolve;
    });
    const afterWalk = new Promise<void>((resolve) => {
      finish = resolve;
    });
    vi.spyOn(board, 'walk').mockImplementation(async (id, path) => {
      if (path.length === 0) return;
      await beforeWalk;
      // The two promises control the walk. In Vitest, jsdom's frame clock can lag behind performance.now().
      board.setSpeed(0);
      await walk(id, path);
      await afterWalk;
    });
    const goblins = () => screen.queryByRole('listitem', { name: /2 goblins, approaching/i });
    expect(goblins()).toBeVisible();
    const events = [
      ...['monster-0001', 'monster-0002'].map((combatant_id, i) => ({
        event_type: 'combatant_placed',
        code: 'tactical.combatant.entered',
        combatant_id,
        square: [36, 23 + i],
      })),
      {
        event_type: 'combatant_moved',
        code: 'tactical.combatant.moved',
        combatant_id: 'monster-0002',
        path: [
          [36, 24],
          [16, 23],
        ],
      },
    ].map((e) => ({ ...e, group_id: group.id, visibility: 'player' })) as GameEvent[];
    events.unshift({
      event_type: 'group_approached',
      code: 'tactical.group.approached',
      visibility: 'player',
      group_id: 'far',
      label: 'wolf',
      label_plural: 'wolves',
      count: 2,
      distance_feet: 280,
    });
    const entry = openingEntry(
      { ...game, revision: game.revision + 1 },
      (store.getState().feed.at(-1)?.seq ?? 0) + 1,
      events,
    );
    act(() => store.getState().receive({ type: 'feed', entry }));
    const edge = () => screen.queryByRole('button', { name: /Show 2 goblins, east/ });
    await waitFor(() => expect(edge()).toBeVisible());
    expect(goblins()).toBeNull();
    expect(screen.getByRole('listitem', { name: /2 wolves, approaching/i })).toHaveTextContent('280 feet');
    expect(edge()).not.toHaveTextContent('120 feet');
    start();
    await waitFor(() => expect(edge()).toBeNull());
    expect(useCombatStage.getState().playing).toBe(true);
    expect(goblins()).toBeNull();
    await act(async () => finish());
  });

  it('starts close in on whoever acts when the browser opens in the middle of a battle', async () => {
    sizeCanvas();
    const { api, snapshot } = round();
    renderWithTable(<TacticalStage />, { snapshot, api });
    await waitFor(() =>
      expect(control('Show the whole battlefield')).toHaveAttribute('aria-pressed', 'false'),
    );
    expect(control('Follow the fight')).toHaveAttribute('aria-pressed', 'true');
    const board = useTacticalUi.getState().board;
    const brenna = board?.tokens.get('character-0001');
    if (!board || !brenna) throw new Error('The stage has no figure for Brenna.');
    expect(board.camera.scale).toBe(2);
    // The figure's whole square of 48 pixels is inside a canvas of 300.
    for (const at of board.pointOf(brenna.square) ?? [NaN]) {
      expect(at).toBeGreaterThanOrEqual(24);
      expect(at).toBeLessThanOrEqual(300 - 24);
    }
    press('Show the whole battlefield');
    expect(control('Show the whole battlefield')).toHaveAttribute('aria-pressed', 'true');
  });

  it('leaves F to a popover, a menu or playback until the board has the front', async () => {
    const { api, snapshot } = round();
    const { user } = renderWithTable(
      <>
        <ShortcutLayer />
        <TacticalStage />
        <Popover title="Friends" trigger={<Button>Friends</Button>}>
          <Button>Invite friends</Button>
        </Popover>
      </>,
      { snapshot, api },
    );
    const follow = control('Follow the fight');
    await user.click(control('Friends'));
    await user.keyboard('f');
    expect(follow).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const move = snapshot.tactical?.turns['character-0001']?.moves[0];
    if (!move) throw new Error('Missing move');
    act(() => useTacticalUi.getState().board?.setCursor(move.square));
    fireEvent.keyDown(screen.getByRole('application'), { key: 'F10', shiftKey: true });
    await screen.findByRole('menu');
    // The menu can mount before it takes focus.
    fireEvent.keyDown(document.body, { key: 'f' });
    expect(follow).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    act(() => useCombatStage.getState().setPlaying(true));
    fireEvent.keyDown(document.body, { key: 'f' });
    expect(follow).toHaveAttribute('aria-pressed', 'true');
    act(() => useCombatStage.getState().setPlaying(false));
    fireEvent.keyDown(document.body, { key: 'f' });
    expect(follow).toHaveAttribute('aria-pressed', 'false');
  });

  it('keeps Follow the fight as the person left it, whatever moves the view', () => {
    const { api, snapshot } = round();
    renderWithTable(<TacticalStage />, { snapshot, api });
    press('Zoom in');
    press('Show the whole battlefield');
    expect(control('Follow the fight')).toHaveAttribute('aria-pressed', 'true');
    press('Follow the fight');
    expect(control('Follow the fight')).toHaveAttribute('aria-pressed', 'false');
    expect(usePreferences.getState().followFight).toBe(false);
  });

  it('shows the switch as the board is when the next battle opens', () => {
    act(() => useTacticalUi.getState().setWhole(false));
    const declare = fixtureSnapshot('tactical-declare', 'player');
    renderWithTable(<TacticalStage />, { snapshot: declare });
    expect(useTacticalUi.getState().board?.whole).toBe(true);
    expect(control('Show the whole battlefield')).toHaveAttribute('aria-pressed', 'true');
  });
});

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

  it('heads the choices that end the turn in the menu of a square with bodies, after the move', async () => {
    const { api, snapshot } = round();
    const preview = snapshot.tactical?.turns['character-0001'];
    const view = snapshot.game?.view.encounter?.tactical;
    const move = preview?.moves[0];
    if (!preview || !view || !move) throw new Error('The fixture offers no move.');
    const square: [number, number] = [move.square[0], move.square[1]];
    // Nobody else has something to do in an earlier phase, so the blow asks nothing.
    view.acting = ['character-0001'];
    view.bodies = ['monster-0001', 'monster-0002'].map((id) => ({ id, group_id: 'group-0001', square }));
    preview.body_attacks = view.bodies.map(({ id }) => ({
      target_id: id,
      weapon_id: 'dagger',
      kind: 'missile' as const,
    }));
    renderWithTable(<TacticalStage />, { snapshot, api });
    const board = useTacticalUi.getState().board;
    act(() => board?.setCursor(square));
    act(() => {
      screen
        .getByRole('application')
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true }));
    });
    const menu = await screen.findByRole('menu');
    const [first, label, ...rest] = Array.from(menu.children, (entry) => entry.textContent);
    expect([first, label]).toEqual(['Move here', 'Ends the turn']);
    expect(rest).toHaveLength(2);
    for (const text of rest) expect(text).toMatch(/^Throw the dagger at .+ body$/);
    expect(new Set(rest).size).toBe(2);
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(3);
    act(() => within(menu).getAllByRole('menuitem')[2]?.click());
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({
      command_type: 'take_tactical_action',
      action: { targets: ['monster-0002'] },
    });
  });

  it('keeps an exit under the acting member in the menu alone', async () => {
    sizeCanvas();
    const { api, snapshot } = round();
    const game = snapshot.game;
    const view = game?.view.encounter?.tactical;
    const turn = snapshot.tactical?.turns['character-0001'];
    const member = view?.combatants.find((c) => c.id === 'character-0001');
    if (!game || !view || !turn || !member) throw new Error('Missing turn');
    game.view.location = { kind: 'wilderness' };
    Object.assign(view, {
      width: 37,
      height: 30,
      origin: [0, 0],
      seen: null,
      exits: ['0,12:west'],
      acting: [member.id],
    });
    member.square = [0, 12];
    turn.exits = [{ exit: '0,12:west', square: member.square, cost: 2, movement_left: 4 }];
    renderWithTable(<TacticalStage />, { snapshot, api });
    const board = useTacticalUi.getState().board;
    if (!board) throw new Error('Missing board');
    await act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
    const [clientX, clientY] = board.pointOf(member.square) ?? [0, 0];
    const mouse = { clientX, clientY, pointerId: 1, pointerType: 'mouse' };
    fireEvent.pointerDown(board.canvas, mouse);
    fireEvent.pointerUp(board.canvas, mouse);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    chooseSquare(member.square);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.keyDown(board.canvas, { key: 'F10', shiftKey: true });
    const exit = await screen.findByRole('menuitem', { name: 'Leave by the west exit' });
    fireEvent.click(exit);
    expect(await screen.findByText('Leave the battle?')).toBeVisible();
  });

  it('lists an exit in the menu of a square without saying that it ends the turn', async () => {
    const { api, snapshot } = round();
    const preview = snapshot.tactical?.turns['character-0001'];
    const view = snapshot.game?.view.encounter?.tactical;
    if (!preview || !view) throw new Error('The fixture has no turn.');
    view.acting = ['character-0001'];
    preview.exits = [{ exit: '0,3:west', square: [0, 3], cost: 2, movement_left: 4 }] as never;
    renderWithTable(<TacticalStage />, { snapshot, api });
    act(() =>
      usePickState.getState().openMenu({
        place: { square: null, cell: [-1, 3], exitEdge: '0,3:west', tokenId: null },
        at: [0, 0],
        press: null,
      }),
    );
    const menu = await screen.findByRole('menu');
    expect(Array.from(menu.children, (entry) => entry.textContent)).toEqual(['Leave by the west exit']);
  });

  it('attacks the figure that stands over a body with a click, and lists the body in the menu', async () => {
    const { api, snapshot } = round();
    const preview = snapshot.tactical?.turns['character-0001'];
    const view = snapshot.game?.view.encounter?.tactical;
    const goblin = view?.combatants.find(({ id }) => id === 'monster-0002');
    if (!preview || !view || !goblin) throw new Error('The fixture has no second goblin.');
    const square: [number, number] = [goblin.square[0], goblin.square[1]];
    view.acting = ['character-0001'];
    view.combatants = view.combatants.filter(({ id }) => id !== 'monster-0001');
    view.bodies = [{ id: 'monster-0001', group_id: 'group-0001', square }];
    preview.attacks = [{ target_id: 'monster-0002', weapon_id: 'sword', kind: 'melee' }] as never;
    preview.body_attacks = [{ target_id: 'monster-0001', weapon_id: 'sword', kind: 'melee' }];
    renderWithTable(<TacticalStage />, { snapshot, api });
    act(() => useTacticalUi.getState().board?.setCursor(square));
    act(() => {
      screen
        .getByRole('application')
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true }));
    });
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Attack with the sword', "Strike Goblin 1's body with the sword"]);
  });

  it('attacks the figure over a body with a click anywhere on its square', async () => {
    sizeCanvas();
    const { api, snapshot } = round();
    const preview = snapshot.tactical?.turns['character-0001'];
    const view = snapshot.game?.view.encounter?.tactical;
    const goblin = view?.combatants.find(({ id }) => id === 'monster-0002');
    if (!preview || !view || !goblin) throw new Error('The fixture has no second goblin.');
    const square: [number, number] = [goblin.square[0], goblin.square[1]];
    view.acting = ['character-0001'];
    view.combatants = view.combatants.filter(({ id }) => id !== 'monster-0001');
    view.bodies = [{ id: 'monster-0001', group_id: 'group-0001', square }];
    preview.attacks = [{ target_id: 'monster-0002', weapon_id: 'sword', kind: 'melee' }] as never;
    preview.body_attacks = [{ target_id: 'monster-0001', weapon_id: 'sword', kind: 'melee' }];
    renderWithTable(<TacticalStage />, { snapshot, api });
    const board = useTacticalUi.getState().board;
    if (!board) throw new Error('The stage has no board.');
    act(() => {
      board.setFollow(false);
      board.centreOn(square);
    });
    // A press is read against what the last frame drew.
    await act(() => new Promise((done) => setTimeout(done, 50)));
    const [x, y] = board.pointOf(square) ?? [0, 0];
    const [right] = board.pointOf([square[0] + 1, square[1]]) ?? [0, 0];
    // Two pixels inside the square's edge, past the figure's own outline.
    for (const type of ['pointerdown', 'pointerup']) {
      const event = new MouseEvent(type, { bubbles: true, clientX: x + (right - x) / 2 - 2, clientY: y });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      Object.defineProperty(event, 'pointerType', { value: 'mouse' });
      act(() => void screen.getByRole('application').dispatchEvent(event));
    }
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({ action: { targets: ['monster-0002'] } });
  });

  it('gives a spell the body under a standing figure when the spell can target only the body', async () => {
    const { api, snapshot } = round();
    const view = snapshot.game?.view.encounter?.tactical;
    const preview = snapshot.tactical?.turns['character-0001'];
    const goblin = view?.combatants.find(({ id }) => id === 'monster-0002');
    if (!view || !goblin || !preview) throw new Error('The fixture has no second goblin.');
    const square: [number, number] = [goblin.square[0], goblin.square[1]];
    view.acting = ['character-0001'];
    view.combatants = view.combatants.filter(({ id }) => id !== 'monster-0001');
    view.bodies = [{ id: 'monster-0001', group_id: 'group-0001', square }];
    const option = {
      ...preview.magic[0],
      action: 'cast',
      spell_id: 'magic_missile',
      item_id: null,
      targets: ['monster-0001'],
      rejection: null,
    } as unknown as TacticalMagicOption;
    preview.magic = [option];
    renderWithTable(<TacticalStage />, { snapshot, api });
    act(() =>
      usePickState.getState().startPick({
        kind: 'target',
        memberId: 'character-0001',
        option,
        name: 'Magic Missile',
        base: { character_id: 'character-0001', action: 'cast', spell_id: 'magic_missile' },
        candidates: ['monster-0001'],
        standing: [],
        want: null,
        repeat: false,
        picks: [],
        start: null,
        aimKind: null,
      }),
    );
    act(() => useTacticalUi.getState().board?.setCursor(square));
    // The tip names the target that the command sends, not the figure over it.
    const [first] = screen.getByTestId('pointer-tip').querySelectorAll('span');
    expect(first).toHaveTextContent('Body of Goblin 1');
    chooseSquare(square);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({ action: { targets: ['monster-0001'] } });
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

  it('says again what Enter does under the cursor when another member is selected', async () => {
    const { api, snapshot } = round();
    const turns = snapshot.tactical?.turns;
    const move = turns?.['character-0002']?.moves[0];
    if (!turns?.['character-0001'] || !move) throw new Error('The fixture offers no move.');
    turns['character-0001'].moves = [];
    renderWithTable(<TacticalStage />, { snapshot, api });
    act(() => useTacticalUi.getState().board?.setCursor([move.square[0], move.square[1]]));
    const said = screen.getByTestId('board-announcement');
    await waitFor(() => expect(said).toHaveTextContent(/of Brenna\./));
    expect(said).not.toHaveTextContent('Enter moves');
    act(() => useTacticalUi.getState().setSelected('character-0002'));
    await waitFor(() => expect(said).toHaveTextContent(/Enter moves \w+ here\./));
    expect(said).not.toHaveTextContent('Brenna');
  });

  it('needs a second tap from the same character, for the same choice', async () => {
    const { api, snapshot } = round();
    const turns = snapshot.tactical?.turns;
    const [brenna, second] = [turns?.['character-0001'], turns?.['character-0002']];
    const move = brenna?.moves[0];
    if (!brenna || !second || !move) throw new Error('The fixture offers no move.');
    second.moves = [move];
    renderWithTable(<TacticalStage />, { snapshot, api });
    const tap = () => {
      const board = useTacticalUi.getState().board;
      const [x, y] = board?.pointOf([move.square[0], move.square[1]]) ?? [0, 0];
      const canvas = screen.getByRole('application');
      act(() => {
        for (const type of ['pointerdown', 'pointerup']) {
          const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
          Object.defineProperty(event, 'pointerId', { value: 1 });
          Object.defineProperty(event, 'pointerType', { value: 'touch' });
          canvas.dispatchEvent(event);
        }
      });
    };
    const select = (id: string) => act(() => useTacticalUi.getState().setSelected(id));
    tap();
    select('character-0002');
    tap();
    select('character-0001');
    tap();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.sendCommand).not.toHaveBeenCalled();
    tap();
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({ character_id: 'character-0001' });
  });

  it('needs a second tap in the same round', async () => {
    sizeCanvas();
    const { api, snapshot } = round();
    const move = snapshot.tactical?.turns['character-0001']?.moves[0];
    if (!move) throw new Error('The fixture offers no move.');
    const { store } = renderWithTable(<TacticalStage />, { snapshot, api });
    const tap = () => {
      const [clientX, clientY] = useTacticalUi
        .getState()
        .board?.pointOf([move.square[0], move.square[1]]) ?? [0, 0];
      for (const type of ['pointerdown', 'pointerup']) {
        const event = new MouseEvent(type, { bubbles: true, clientX, clientY });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        Object.defineProperty(event, 'pointerType', { value: 'touch' });
        act(() => void screen.getByRole('application').dispatchEvent(event));
      }
    };
    const settle = () => act(() => new Promise((done) => setTimeout(done, 50)));
    act(() => useTacticalUi.getState().board?.setFollow(false));
    await settle();
    tap();
    const game = structuredClone(store.getState().game as GameState);
    const tactical = store.getState().tactical as TacticalState;
    game.revision += 1;
    const view = game.view.encounter?.tactical;
    if (view) view.round += 1;
    act(() => {
      store.getState().receiveGame(game);
      store.getState().receiveTactical({ ...tactical, revision: game.revision });
    });
    // The board waits a moment for the entry that never comes.
    await act(() => new Promise((done) => setTimeout(done, 1700)));
    expect(useTacticalUi.getState().selected).toBe('character-0001');
    tap();
    await settle();
    expect(api.sendCommand).not.toHaveBeenCalled();
    tap();
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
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

  it('keeps the aim of a spell when a turn starts out of view', () => {
    sizeCanvas();
    const { api, snapshot } = round();
    const preview = snapshot.tactical?.turns['character-0001'];
    if (!preview) throw new Error('The fixture has no preview.');
    preview.magic = [bolt] as never;
    renderWithTable(<TacticalStage />, { snapshot, api });
    const board = useTacticalUi.getState().board;
    if (!board) throw new Error('The stage has no board.');
    act(() => {
      board.setSpeed(0);
      board.centreOn([16, 20]);
    });
    act(() =>
      usePickState.getState().startPick({
        kind: 'aim',
        memberId: 'character-0001',
        option: bolt as never,
        name: 'wand of fire balls',
        base: { character_id: 'character-0001', action: 'use_item', item_id: 'wand_of_fire_balls' },
        candidates: [],
        standing: [],
        want: null,
        repeat: false,
        picks: [],
        start: null,
        aimKind: 'point',
      }),
    );
    const [clientX, clientY] = board.pointOf([16, 20]) ?? [0, 0];
    const move = new MouseEvent('pointermove', { bubbles: true, clientX, clientY });
    Object.defineProperty(move, 'pointerId', { value: 1 });
    act(() => void screen.getByRole('application').dispatchEvent(move));
    expect(usePickState.getState().aim).toEqual([16, 20]);
    const before = board.camera;
    act(() => {
      board.patchToken('character-0002', { square: [16, 26] });
      board.startTurn('character-0002', 4);
    });
    expect(board.camera).toBe(before);
    expect(usePickState.getState().aim).toEqual([16, 20]);
  });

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
        standing: [],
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

  describe('the tip', () => {
    const CATCHES = /^Catches Goblin 1/;
    const realMatchMedia = window.matchMedia;
    const onPhone = () => {
      window.matchMedia = (query: string): MediaQueryList =>
        ({
          matches: query.includes('max-width'),
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList;
    };
    /** The elements that the panel watches, and what tells it how much of the last one is in view. */
    let watched: Element[];
    /** How much of an element has to be in view for the panel to hear of it. */
    let threshold: IntersectionObserverInit['threshold'];
    let see: (part: number) => void;
    beforeEach(() => {
      watched = [];
      threshold = undefined;
      see = () => undefined;
      class Watcher extends QuietObserver {
        constructor(
          callback: (entries: Partial<IntersectionObserverEntry>[]) => void,
          options?: IntersectionObserverInit,
        ) {
          super();
          threshold = options?.threshold;
          see = (part) => act(() => callback([{ isIntersecting: part > 0, intersectionRatio: part }]));
        }
        override observe(element?: Element): void {
          if (element) watched.push(element);
        }
      }
      vi.stubGlobal('IntersectionObserver', Watcher);
    });
    afterEach(() => {
      window.matchMedia = realMatchMedia;
      vi.unstubAllGlobals();
    });

    interface Aim {
      aimKind?: 'point' | 'direction';
      /** The square under the pointer, which can be past the edge of the battlefield. */
      square?: [number, number];
    }

    /** The pointer aims the wand at the goblins, and the game has said whom it catches. */
    async function aimed(beside: React.ReactNode = null, { aimKind = 'point', square = [16, 20] }: Aim = {}) {
      sizeCanvas();
      const { api, snapshot } = round();
      const preview = snapshot.tactical?.turns['character-0001'];
      if (!preview) throw new Error('The fixture has no preview.');
      preview.magic = [bolt] as never;
      api.previewTacticalArea.mockResolvedValue({
        revision: 1,
        rejections: [],
        squares: [],
        affected: ['monster-0001', 'monster-0002'],
        unavailable: false,
      } as never);
      const view = renderWithTable(
        <>
          <TacticalStage />
          {beside}
        </>,
        { snapshot, api },
      );
      const board = useTacticalUi.getState().board;
      if (!board) throw new Error('The stage has no board.');
      act(() => useTacticalUi.getState().setSelected('character-0001'));
      act(() => {
        board.setSpeed(0);
        board.centreOn([16, 20]);
      });
      act(() =>
        usePickState.getState().startPick({
          kind: 'aim',
          memberId: 'character-0001',
          option: bolt as never,
          name: 'wand of fire balls',
          base: { character_id: 'character-0001', action: 'use_item', item_id: 'wand_of_fire_balls' },
          candidates: [],
          standing: [],
          want: null,
          repeat: false,
          picks: [],
          start: null,
          aimKind,
        }),
      );
      const point = () => {
        const [clientX, clientY] = board.pointOf(square) ?? [0, 0];
        const move = new MouseEvent('pointermove', { bubbles: true, clientX, clientY });
        Object.defineProperty(move, 'pointerId', { value: 1 });
        act(() => void screen.getByRole('application').dispatchEvent(move));
      };
      point();
      await waitFor(() => expect(usePickState.getState().area?.result).toBeTruthy());
      return { ...view, point };
    }

    it('says whom the area catches when no panel does', async () => {
      await aimed();
      expect(screen.getByTestId('pointer-tip')).toHaveTextContent(CATCHES);
    });

    it("leaves that to the panel beside the board once all of the panel's sentence is in view", async () => {
      await aimed(<BattleTab />);
      const sentence = screen.getAllByText(CATCHES).find((element) => element.tagName === 'P');
      expect(watched.at(-1)).toBe(sentence);
      expect(threshold).toBe(1);
      // Nothing has said yet that the sentence is in view.
      expect(screen.getByTestId('pointer-tip')).toHaveTextContent(CATCHES);
      see(1);
      expect(screen.getAllByText(CATCHES)).toEqual([sentence]);
      expect(screen.queryByTestId('pointer-tip')).not.toBeInTheDocument();
      // The first of several lines is scrolled out of view, and it can name a member of the party.
      see(0.92);
      expect(screen.getByTestId('pointer-tip')).toHaveTextContent(CATCHES);
      see(0);
      expect(screen.getByTestId('pointer-tip')).toHaveTextContent(CATCHES);
    });

    it('names whom a cone catches that is aimed past the edge of the battlefield', async () => {
      onPhone();
      await aimed(null, { aimKind: 'direction', square: [16, 17] });
      expect(usePickState.getState().aim).toEqual([16, 17]);
      expect(screen.getByTestId('pointer-tip')).toHaveTextContent(CATCHES);
    });

    it('says it on a phone while the battle sheet is folded', async () => {
      onPhone();
      const { user, point } = await aimed();
      expect(screen.getByTestId('pointer-tip')).toHaveTextContent(CATCHES);
      await user.click(screen.getByRole('button', { name: 'Expand' }));
      point();
      see(1);
      expect(screen.queryByTestId('pointer-tip')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Collapse' }));
      point();
      expect(screen.getByTestId('pointer-tip')).toHaveTextContent(CATCHES);
    });
  });
});

describe('several targets chosen on the board', () => {
  const missile = {
    action: 'cast',
    spell_id: 'magic_missile',
    spell_mode: null,
    reversed: false,
    item_id: null,
    accepted_untargeted: true,
    targets: [],
    aim: null,
    rejection: null,
  };

  /** Brenna aims Magic Missile, and the focus was elsewhere on the page before a click on the board. */
  async function afterReading() {
    sizeCanvas();
    const { api, snapshot } = round();
    const preview = snapshot.tactical?.turns['character-0001'];
    if (!preview) throw new Error('The fixture has no preview.');
    preview.magic = [missile] as never;
    api.previewTacticalArea.mockResolvedValue({
      revision: snapshot.game?.revision ?? 0,
      rejections: [],
      squares: [],
      affected: [],
      unavailable: false,
    });
    const { user } = renderWithTable(
      <>
        <TacticalStage />
        <BattleTab />
      </>,
      { snapshot, api },
    );
    const board = useTacticalUi.getState().board;
    if (!board) throw new Error('The stage has no board.');
    act(() => {
      board.setSpeed(0);
      board.fit();
      usePickState.getState().startPick({
        kind: 'multi',
        memberId: 'character-0001',
        option: missile as never,
        name: 'Magic Missile',
        base: { character_id: 'character-0001', action: 'cast', spell_id: 'magic_missile' },
        candidates: ['monster-0001', 'monster-0002'],
        standing: [],
        want: 1,
        repeat: true,
        picks: [],
        start: null,
        aimKind: null,
      });
    });
    await waitFor(() => expect(board.canvas).toHaveFocus());
    const row = () => screen.getByRole('button', { name: /^Osric(,|$)/ });
    await user.click(row());
    await user.click(row());
    expect(board.canvas).not.toHaveFocus();
    expect(board.cursor).toBeNull();
    const [clientX, clientY] = board.pointOf(board.tokens.get('monster-0001')?.square ?? [0, 0]) ?? [0, 0];
    const pointer = (type: string, at = [clientX, clientY]) => {
      const event = new MouseEvent(type, { bubbles: true, clientX: at[0], clientY: at[1] });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      Object.defineProperty(event, 'pointerType', { value: 'mouse' });
      act(() => void board.canvas.dispatchEvent(event));
    };
    // The browser says that a click gives no focus that shows.
    vi.spyOn(board.canvas, 'matches').mockReturnValue(false);
    pointer('pointermove');
    pointer('pointerdown');
    act(() => board.canvas.focus());
    pointer('pointerup');
    expect(usePickState.getState().pick?.picks).toEqual(['monster-0001']);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cast' })).toBeEnabled());
    const press = (key: string, init: KeyboardEventInit = {}) =>
      act(() => {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
        board.canvas.dispatchEvent(event);
      });
    return { api, board, press, pointer };
  }

  it('casts with Enter after a card opened and closed, as Cast does', async () => {
    const { api, press } = await afterReading();
    press('Enter');
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({
      action: { action: 'cast', spell_id: 'magic_missile', targets: ['monster-0001'] },
    });
  });

  it('picks a target with Space after a card opened and closed', async () => {
    const { api, press } = await afterReading();
    press(' ');
    expect(usePickState.getState().pick?.picks).toEqual([]);
    expect(api.sendCommand).not.toHaveBeenCalled();
    press('Enter');
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('casts with Enter while no cursor shows, once for a held key', async () => {
    const { api, board, press, pointer } = await afterReading();
    // The pointer goes past the field, where the cursor can't.
    pointer('pointermove', [1, 1]);
    expect(board.cursor).toBeNull();
    press('Enter', { repeat: true });
    expect(api.sendCommand).not.toHaveBeenCalled();
    press('Enter');
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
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

describe('a game update while the board plays', () => {
  it('leaves a figure that has walked where it is', async () => {
    const { api, snapshot } = round();
    const { store } = renderWithTable(<TacticalStage />, { snapshot, api });
    const board = useTacticalUi.getState().board;
    const from = board?.tokens.get('character-0001')?.square;
    if (!board || !from) throw new Error('The stage has no figure for Brenna.');
    vi.spyOn(board, 'strike').mockReturnValue(new Promise(() => undefined));
    const to: [number, number] = [from[0], from[1] - 1];
    const game = store.getState().game as GameState;
    const update = (revision: number): GameState => ({
      ...game,
      revision,
      view: { ...game.view, marching_order: [...game.view.marching_order] },
    });
    act(() => {
      store.getState().receive({
        type: 'feed',
        entry: {
          ...letGo({ ...game, revision: game.revision + 1 }, (snapshot.feed.entries.at(-1)?.seq ?? 0) + 1),
          command_type: 'take_tactical_action',
          events: [
            {
              event_type: 'combatant_moved',
              code: 'tactical.combatant.moved',
              visibility: 'player',
              combatant_id: 'character-0001',
              path: [from, to],
              facing: 'north',
            },
            {
              event_type: 'attack_rolled',
              code: 'combat.attack.hit',
              visibility: 'player',
              attacker_id: 'character-0001',
              defender_id: 'monster-0001',
            },
          ],
        } as unknown as FeedEntry,
      });
      store.getState().receiveGame(update(game.revision + 1));
    });
    await waitFor(() => expect(board.strike).toHaveBeenCalled(), { timeout: 3000 });
    expect(board.tokens.get('character-0001')?.square).toEqual(to);
    act(() => store.getState().receiveGame(update(game.revision + 2)));
    expect(board.tokens.get('character-0001')?.square).toEqual(to);
  });
});

describe('a turn that passes while the board plays', () => {
  /** Brenna's attack passes the turn to Wren, under individual initiative, and the board stops at the blow. */
  async function passing(
    entry: 'before' | 'after' = 'before',
    first: (user: ReturnType<typeof renderWithTable>['user']) => unknown = () => undefined,
  ) {
    sizeCanvas();
    const { api, snapshot } = round();
    snapshot.table.settings.ruleset.individual_initiative = true;
    if (snapshot.game) snapshot.game.ruleset = undefined;
    const field = snapshot.game?.view.encounter?.tactical;
    const turns = snapshot.tactical?.turns;
    const move = turns?.['character-0002']?.moves[0];
    if (!field || !turns || !move) throw new Error('The fixture has no turn for Wren.');
    field.order = field.combatants.map(({ id }) => id);
    field.acting = ['character-0001'];
    const wren = turns['character-0002'];
    delete turns['character-0002'];
    const { store, user } = renderWithTable(
      <>
        <ShortcutLayer />
        <TacticalStage />
        <BattleTab />
        <ActionBar aria-label="Party actions">
          <TacticalActions />
        </ActionBar>
      </>,
      { snapshot, api },
    );
    const board = useTacticalUi.getState().board;
    if (!board) throw new Error('The stage has no board.');
    let land: () => void = () => undefined;
    vi.spyOn(board, 'strike').mockReturnValue(new Promise((done) => (land = done)));
    const game = structuredClone(store.getState().game as GameState);
    const tactical = structuredClone(store.getState().tactical as TacticalState);
    const next = game.view.encounter?.tactical;
    if (!next) throw new Error('The battle is gone.');
    game.revision += 1;
    next.acting = ['character-0002'];
    const turn = (id: string, code: string) => ({
      event_type: 'tactical_turn',
      code: `tactical.turn.${code}`,
      visibility: 'player',
      combatant_id: id,
    });
    const entryOf = {
      ...letGo(game, (snapshot.feed.entries.at(-1)?.seq ?? 0) + 1),
      command_type: 'take_tactical_action',
      events: [
        {
          event_type: 'attack_rolled',
          code: 'combat.attack.missed',
          visibility: 'player',
          attacker_id: 'character-0001',
          defender_id: 'monster-0001',
        },
        turn('character-0001', 'ended'),
        turn('character-0002', 'started'),
      ],
    } as unknown as FeedEntry;
    const send = () => store.getState().receive({ type: 'feed', entry: entryOf });
    await act(async () => void (await first(user)));
    act(() => {
      if (entry === 'before') send();
      // The answer to the player's own command asks for the next member.
      useTacticalUi.getState().setReselect(true);
      store.getState().receiveGame(game);
      store.getState().receiveTactical({
        ...tactical,
        revision: game.revision,
        turns: wren ? { 'character-0002': wren } : {},
      });
      if (entry === 'after') send();
    });
    await waitFor(() => expect(board.strike).toHaveBeenCalled());
    return {
      api,
      board,
      user,
      store,
      square: [move.square[0], move.square[1]] as [number, number],
      land: () => land(),
    };
  }

  /** The mouse, or a finger, on the middle of a square of the board. */
  function mouse(type: string, square: readonly [number, number], pointerType = 'mouse') {
    const [clientX, clientY] = useTacticalUi.getState().board?.pointOf([square[0], square[1]]) ?? [0, 0];
    const event = new MouseEvent(type, { bubbles: true, clientX, clientY });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    Object.defineProperty(event, 'pointerType', { value: pointerType });
    act(() => void screen.getByRole('application').dispatchEvent(event));
  }

  /** The click that a browser makes when a finger lifts, on whatever is under it by then. */
  function tapClick(target: HTMLElement, detail = 1, pointerType = 'touch') {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail });
    Object.defineProperty(event, 'pointerType', { value: pointerType });
    act(() => void target.dispatchEvent(event));
  }

  /** Whose turn each part of the screen shows: the strip, the yellow figure, the badge, the action bar, and the announcement. */
  function shownTurn() {
    const strip = document.querySelector('[data-strip-places] [aria-current="step"]');
    const figures = [...(useTacticalUi.getState().board?.tokens.values() ?? [])];
    const row = screen.getByText('Acting', { selector: 'li *' }).closest('li');
    return {
      strip: strip?.getAttribute('aria-label'),
      figure: figures.filter((figure) => figure.selected).map((figure) => figure.id),
      badge: /Brenna|Wren/.exec(row?.textContent ?? '')?.[0],
      end: screen.getByRole('button', { name: /^End \w+'s turn/ }).textContent?.match(/End (\w+)/)?.[1],
      said: useTacticalUi.getState().announcement?.text,
    };
  }

  const brennas = { strip: 'Brenna, acting', figure: ['character-0001'], badge: 'Brenna', end: 'Brenna' };
  const wrens = { strip: 'Wren, acting', figure: ['character-0002'], badge: 'Wren', end: 'Wren' };

  it.each(['before', 'after'] as const)(
    'changes everything at the same time once the board gets there, with the entry %s its game',
    async (entry) => {
      const { land } = await passing(entry);
      expect(shownTurn()).toMatchObject(brennas);
      expect(shownTurn().said ?? '').not.toContain('Wren');
      expect(screen.getByRole('button', { name: /^End Brenna's turn/ })).toBeDisabled();
      await act(async () => land());
      await waitFor(() => expect(shownTurn()).toMatchObject(wrens));
      expect(shownTurn().said).toContain('Your turn: Wren.');
      expect(screen.getByRole('button', { name: /^End Wren's turn/ })).toBeEnabled();
    },
  );

  it('changes everything on Skip, which stays while the board plays', async () => {
    const { user, land } = await passing();
    const board = useTacticalUi.getState().board;
    vi.spyOn(board as Board, 'rush').mockImplementation(() => land());
    await user.click(screen.getByRole('button', { name: /^Skip/ }));
    await waitFor(() => expect(shownTurn()).toMatchObject(wrens));
    expect(screen.queryByRole('button', { name: /^Skip/ })).not.toBeInTheDocument();
  });

  /** Focuses an element with the keyboard, as Tab and Enter do. */
  const useKeysOn = (find: () => HTMLElement) => () => {
    vi.spyOn(screen.getByRole('application'), 'matches').mockReturnValue(true);
    find().focus();
    find().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  };
  const endButton = () => screen.getByRole('button', { name: /^End \w+'s turn/ });
  const squareOf = (id: string) => useTacticalUi.getState().board?.tokens.get(id)?.square;

  it('gives the keyboard to the board when its act takes the control away, and goes on to the next member', async () => {
    const { board, land } = await passing('before', useKeysOn(endButton));
    const canvas = screen.getByRole('application');
    await waitFor(() => expect(canvas).toHaveFocus());
    expect(board.cursor).toEqual(squareOf('character-0001'));
    await act(async () => land());
    await waitFor(() => expect(board.cursor).toEqual(squareOf('character-0002')));
    expect(canvas).toHaveFocus();
  });

  it('leaves the cursor where the person moves it while the board plays', async () => {
    const { board, square, land } = await passing('before', useKeysOn(endButton));
    await waitFor(() => expect(screen.getByRole('application')).toHaveFocus());
    act(() => board.setCursor(square));
    await act(async () => land());
    await waitFor(() => expect(shownTurn()).toMatchObject(wrens));
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(board.cursor).toEqual(square);
  });

  it('leaves the focus of someone who used the mouse, or who reads elsewhere on the page', async () => {
    const story = document.createElement('div');
    story.tabIndex = 0;
    document.body.append(story);
    const { land } = await passing(
      'before',
      useKeysOn(() => story),
    );
    await act(async () => land());
    await waitFor(() => expect(shownTurn()).toMatchObject(wrens));
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(story).toHaveFocus();
    story.remove();
  });

  it('skips on Escape while the board has the keyboard', async () => {
    const { user, board, land } = await passing('before', useKeysOn(endButton));
    await waitFor(() => expect(screen.getByRole('application')).toHaveFocus());
    vi.spyOn(board, 'rush').mockImplementation(() => land());
    await user.keyboard('{Escape}');
    await waitFor(() => expect(shownTurn()).toMatchObject(wrens));
    await waitFor(() => expect(board.cursor).toEqual(squareOf('character-0002')));
  });

  it('drops a press that began in the turn before, on the board', async () => {
    let square: [number, number] = [0, 0];
    const { api, board, land } = await passing('before', () => {
      const stage = useTacticalUi.getState().board;
      stage?.setFollow(false);
      const move = fixtureSnapshot('tactical-round', 'player').tactical?.turns['character-0002']?.moves[0];
      square = [move?.square[0] ?? 0, move?.square[1] ?? 0];
      stage?.centreOn(square);
      mouse('pointerdown', square);
    });
    await act(async () => land());
    await waitFor(() => expect(shownTurn()).toMatchObject(wrens));
    mouse('pointerup', square);
    expect(board.camera.scale).toBeGreaterThan(0);
    expect(api.sendCommand).not.toHaveBeenCalled();
    mouse('pointerdown', square);
    mouse('pointerup', square);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
  });

  it('drops a press on the board that began before the person had the orders', async () => {
    sizeCanvas();
    const { api, snapshot } = round();
    const { table, game, tactical, user: sam } = snapshot;
    const view = game?.view.encounter?.tactical;
    const ruth = table.members.find((member) => member.name === 'Ruth');
    const move = tactical?.turns['character-0003']?.moves[0];
    if (!view || !ruth || !move) throw new Error('The fixture has no turn for Osric.');
    table.kind = 'no_referee';
    ruth.role = 'player';
    table.members.push({ ...ruth, user_id: 'usr_theo', name: 'Theo' });
    view.acting = ['character-0003'];
    const { store } = renderWithTable(<TacticalStage />, {
      snapshot,
      api,
      data: {
        online: [sam.id, 'usr_theo'],
        away: [{ user_id: ruth.user_id, since: '2026-12-26T10:00:00Z', stepped_away: true }],
      },
    });
    const square = [move.square[0], move.square[1]] as const;
    act(() => {
      useTacticalUi.getState().setSelected('character-0003');
      useTacticalUi.getState().board?.setFollow(false);
      useTacticalUi.getState().board?.centreOn([...square]);
    });
    mouse('pointerdown', square);
    // The same person takes the orders in another tab.
    act(() =>
      store.setState({
        activities: [{ user_id: sam.id, activity: { kind: 'orders', character_ids: ['character-0003'] } }],
      }),
    );
    mouse('pointerup', square);
    expect(api.sendCommand).not.toHaveBeenCalled();
    mouse('pointerdown', square);
    mouse('pointerup', square);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
  });

  it('drops a press of Space that began in the turn before, on a button', async () => {
    const { api, user, land } = await passing('before', async (keys) => {
      endButton().focus();
      // Space goes down while the button takes it, and presses the button when it lifts.
      expect(endButton()).toBeEnabled();
      await keys.keyboard('{ >}');
    });
    await act(async () => land());
    await waitFor(() => expect(shownTurn()).toMatchObject(wrens));
    await user.keyboard('{/ }');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  /** Points the board at a square that Wren can move to, and presses it in Brenna's turn. */
  const pressWrensSquare = (pointerType = 'mouse') => {
    const move = fixtureSnapshot('tactical-round', 'player').tactical?.turns['character-0002']?.moves[0];
    const square: [number, number] = [move?.square[0] ?? 0, move?.square[1] ?? 0];
    const stage = useTacticalUi.getState().board;
    stage?.setFollow(false);
    stage?.centreOn(square);
    mouse('pointerdown', square, pointerType);
    return square;
  };

  it('drops a press of the turn before however long it lasts, and whatever loses the focus', async () => {
    let square: [number, number] = [0, 0];
    const { api, land } = await passing('before', () => {
      endButton().focus();
      square = pressWrensSquare();
      endButton().blur();
      window.dispatchEvent(new FocusEvent('blur'));
    });
    await act(() => new Promise((done) => setTimeout(done, 600)));
    await act(async () => land());
    await waitFor(() => expect(shownTurn()).toMatchObject(wrens));
    mouse('pointerup', square);
    await act(() => new Promise((done) => setTimeout(done, 20)));
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('opens no menu for a long press that began in the turn before', async () => {
    const { land } = await passing();
    const square = pressWrensSquare('touch');
    await act(async () => land());
    await waitFor(() => expect(shownTurn()).toMatchObject(wrens));
    await act(() => new Promise((done) => setTimeout(done, 600)));
    expect(usePickState.getState().menu).toBeNull();
    mouse('pointerup', square, 'touch');
    mouse('pointerdown', square, 'touch');
    await act(() => new Promise((done) => setTimeout(done, 600)));
    expect(usePickState.getState().menu).not.toBeNull();
  });

  it('takes a click from a script straight after Skip', async () => {
    const { user, api, board, land } = await passing();
    vi.spyOn(board, 'rush').mockImplementation(() => land());
    await user.click(screen.getByRole('button', { name: /^Skip/ }));
    await waitFor(() => expect(shownTurn()).toMatchObject(wrens));
    act(() => endButton().click());
    await waitFor(() =>
      expect(api.sendCommand.mock.calls.length + screen.queryAllByRole('alertdialog').length).toBe(1),
    );
  });

  it('keeps a press on a view control while the turn passes', async () => {
    const { board, land } = await passing();
    const zoom = vi.spyOn(board, 'zoom');
    const button = screen.getByRole('button', { name: /^Zoom in/ });
    fireEvent.pointerDown(button);
    await act(async () => land());
    await waitFor(() => expect(shownTurn()).toMatchObject(wrens));
    fireEvent.pointerUp(button);
    tapClick(button);
    expect(zoom).toHaveBeenCalledOnce();
  });

  it('drops the click of a finger that went down on the control of the turn before', async () => {
    const { api, land } = await passing();
    const asked = () => api.sendCommand.mock.calls.length + screen.queryAllByRole('alertdialog').length;
    const before = endButton();
    fireEvent.pointerDown(before);
    await act(async () => land());
    await waitFor(() => expect(shownTurn()).toMatchObject(wrens));
    expect(endButton()).not.toBe(before);
    fireEvent.pointerUp(endButton());
    tapClick(endButton());
    tapClick(screen.getByRole('button', { name: 'Hide in shadows' }));
    await act(() => new Promise((done) => setTimeout(done, 20)));
    expect(asked()).toBe(0);
    // A press of its own counts.
    fireEvent.pointerDown(endButton());
    tapClick(endButton());
    await waitFor(() => expect(asked()).toBe(1));
  });

  it.each([
    ['no detail', 0, 'touch'],
    ['no pointer', 1, ''],
  ])("takes assistive technology's click, which has %s", async (_, detail, pointerType) => {
    const { api, land } = await passing();
    await act(async () => land());
    await waitFor(() => expect(shownTurn()).toMatchObject(wrens));
    tapClick(endButton(), detail, pointerType);
    await waitFor(() =>
      expect(api.sendCommand.mock.calls.length + screen.queryAllByRole('alertdialog').length).toBe(1),
    );
  });

  it('drops a release over a menu that the keyboard opened, and takes one from the press that opened it', async () => {
    let square: [number, number] = [0, 0];
    const { api, board, land } = await passing();
    await act(async () => land());
    await waitFor(() => expect(shownTurn()).toMatchObject(wrens));
    const canvas = screen.getByRole('application');
    act(() => {
      const move = fixtureSnapshot('tactical-round', 'player').tactical?.turns['character-0002']?.moves[0];
      square = [move?.square[0] ?? 0, move?.square[1] ?? 0];
      board.setFollow(false);
      board.centreOn(square);
      board.setCursor(square);
    });
    fireEvent.keyDown(canvas, { key: 'F10', shiftKey: true });
    // The mouse button went down before, on something that is gone.
    const mouse = { button: 2, pointerType: 'mouse', pointerId: 1 };
    fireEvent.pointerUp(await screen.findByRole('menuitem', { name: /^Move here/ }), mouse);
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(api.sendCommand).not.toHaveBeenCalled();
    act(() => usePickState.getState().openMenu(null));
    const [clientX, clientY] = board.pointOf(square) ?? [0, 0];
    fireEvent.pointerDown(canvas, { ...mouse, clientX, clientY });
    fireEvent.contextMenu(canvas, { clientX, clientY, button: 2 });
    const entry = await screen.findByRole('menuitem', { name: /^Move here/ });
    // Another pointer lifts over the entry first.
    fireEvent.pointerUp(entry, { ...mouse, button: 0, pointerId: 2 });
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(api.sendCommand).not.toHaveBeenCalled();
    fireEvent.pointerUp(entry, mouse);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
  });

  it('closes a menu of the turn before', async () => {
    const { board, land } = await passing('before', () => {
      const place = { square: [17, 23], cell: [17, 23], exitEdge: null, tokenId: null };
      usePickState.getState().openMenu({ place: place as never, at: [0, 0], press: null });
    });
    await act(async () => land());
    await waitFor(() => expect(shownTurn()).toMatchObject(wrens));
    expect(board).toBe(useTacticalUi.getState().board);
    expect(usePickState.getState().menu).toBeNull();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it("shows the member who acts and takes their orders while the board still plays someone else's move", async () => {
    const { api, board, store, land } = await passing();
    const from = board.tokens.get('character-0002')?.square ?? [0, 0];
    const at: [number, number] = [from[0], from[1] + 1];
    let arrive: () => void = () => undefined;
    vi.spyOn(board, 'walk').mockReturnValue(new Promise((done) => (arrive = done)));
    // Wren moves from another browser, and still has the turn.
    const game = structuredClone(store.getState().game as GameState);
    const tactical = structuredClone(store.getState().tactical as TacticalState);
    game.revision += 1;
    const wren = game.view.encounter?.tactical?.combatants.find(({ id }) => id === 'character-0002');
    if (wren) wren.square = at;
    act(() => {
      store.getState().receive({
        type: 'feed',
        entry: {
          ...letGo(game, (store.getState().feed.at(-1)?.seq ?? 0) + 1),
          command_type: 'move_combatant',
          events: [
            {
              event_type: 'combatant_moved',
              code: 'tactical.combatant.moved',
              visibility: 'player',
              combatant_id: 'character-0002',
              path: [from, at],
            },
          ],
        } as unknown as FeedEntry,
      });
      store.getState().receiveGame(game);
      store.getState().receiveTactical({ ...tactical, revision: game.revision });
    });
    await act(async () => land());
    await waitFor(() => expect(board.walk).toHaveBeenCalled());
    await waitFor(() => expect(shownTurn()).toMatchObject(wrens));
    const next = tactical.turns['character-0002']?.moves[0]?.square;
    chooseSquare([next?.[0] ?? 0, next?.[1] ?? 0]);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({ character_id: 'character-0002' });
    await act(async () => arrive());
  });

  it('drops the clicks and the keys that come before the turn does', async () => {
    const { api, board, square, user, land } = await passing();
    // The square stays under the pointer.
    act(() => board.setFollow(false));
    chooseSquare(square);
    const [clientX, clientY] = board.pointOf(square) ?? [0, 0];
    const canvas = screen.getByRole('application');
    const pointer = (type: string) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      Object.defineProperty(event, 'pointerType', { value: 'mouse' });
      act(() => void canvas.dispatchEvent(event));
    };
    pointer('pointerdown');
    pointer('pointerup');
    await user.keyboard('e');
    // This press ends once Wren's turn is on screen, and it was for the turn before.
    pointer('pointerdown');
    await act(async () => land());
    await waitFor(() => expect(shownTurn()).toMatchObject(wrens));
    pointer('pointerup');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.sendCommand).not.toHaveBeenCalled();
    pointer('pointerdown');
    pointer('pointerup');
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({ character_id: 'character-0002' });
  });
});

describe('the focus when the keyboard selects another member who acts', () => {
  function bothAct() {
    const { api, snapshot } = round();
    const tactical = snapshot.game?.view.encounter?.tactical;
    if (tactical) tactical.acting = ['character-0001', 'character-0002'];
    return renderWithTable(
      <>
        <ShortcutLayer />
        <TacticalStage />
        <BattleTab />
        <ActionBar aria-label="Party actions">
          <TacticalActions />
        </ActionBar>
      </>,
      { snapshot, api },
    );
  }

  it('stays on the line that selected them', async () => {
    const { user } = bothAct();
    const line = screen.getByRole('button', { name: /^Wren/ });
    line.focus();
    await user.keyboard('{Enter}');
    expect(useTacticalUi.getState().selected).toBe('character-0002');
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(screen.getByRole('button', { name: /^Wren/ })).toHaveFocus();
  });

  it('asks a question for a held Enter, and leaves the answer to a new press', async () => {
    const { user } = bothAct();
    screen.getByRole('button', { name: /^End Brenna's turn/ }).focus();
    await user.keyboard('{Enter>}');
    const question = await screen.findByRole('alertdialog');
    await waitFor(() => expect(question).toContainElement(document.activeElement as HTMLElement));
    // The browser presses the button for each keydown that nothing prevents.
    const answer = document.activeElement as HTMLElement;
    expect(fireEvent.keyDown(answer, { key: 'Enter', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(answer, { key: 'Enter' })).toBe(true);
  });

  it('stays on the button that ends the turn when a number key selects them', async () => {
    const { user } = bothAct();
    screen.getByRole('button', { name: /^End Brenna's turn/ }).focus();
    await user.keyboard('2');
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(screen.getByRole('button', { name: /^End Wren's turn/ })).toHaveFocus();
  });
});

describe('the keyboard in a battle', () => {
  /** Starts the round with Mod+Enter, from wherever `from` puts the focus. */
  async function starting(from: () => void = () => undefined, onStart?: () => void) {
    sizeCanvas();
    const api = createFakeApi();
    const snapshot = fixtureSnapshot('tactical-declare', 'referee');
    const next = fixtureSnapshot('tactical-round', 'referee');
    const game = next.game as GameState;
    game.session_id = snapshot.game?.session_id ?? '';
    game.revision = (snapshot.game?.revision ?? 0) + 1;
    api.openTacticalRound.mockImplementation(async () => {
      onStart?.();
      return {
        accepted: true,
        game,
        tactical: { ...(next.tactical as TacticalState), revision: game.revision },
      };
    });
    const { user } = renderWithTable(
      <>
        <ShortcutLayer />
        <TacticalStage />
        <BattleTab />
        <ActionBar aria-label="Party actions">
          <TacticalActions />
        </ActionBar>
        <div role="log" aria-label="Story" tabIndex={0} />
      </>,
      { snapshot, api },
    );
    vi.spyOn(screen.getByRole('application'), 'matches').mockReturnValue(true);
    act(from);
    await user.keyboard('{Control>}{Enter}{/Control}');
    const confirm = screen.queryByRole('alertdialog');
    if (confirm) await user.click(within(confirm).getAllByRole('button').at(-1) as HTMLElement);
    await waitFor(() => expect(api.openTacticalRound).toHaveBeenCalled());
    await act(() => new Promise((done) => setTimeout(done, 100)));
    return { api, user };
  }

  it('puts the focus on the board, on the member who acts, when it starts the round', async () => {
    await starting();
    const { board, selected } = useTacticalUi.getState();
    expect(screen.getByRole('application')).toHaveFocus();
    expect(board?.cursor).toEqual(board?.tokens.get(selected ?? '')?.square);
  });

  it('takes the focus after a dialog that gives it back once it has closed', async () => {
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    // The dialog opens after the key starts the round and before the answer gives the board focus.
    await starting(undefined, () => document.body.appendChild(dialog));
    expect(screen.getByRole('application')).not.toHaveFocus();
    const opener = within(screen.getByRole('toolbar')).getAllByRole('button')[0];
    // The page is busy until the board looks for the dialog again, and the dialog gives focus back a moment later.
    const until = performance.now() + 60;
    while (performance.now() < until);
    dialog.remove();
    const returned = new Promise<void>((done) =>
      setTimeout(() => {
        act(() => opener?.focus());
        done();
      }, 0),
    );
    await act(() => returned);
    await act(() => new Promise((done) => setTimeout(done, 100)));
    expect(screen.getByRole('application')).toHaveFocus();
  });

  it('leaves the focus with the story when it starts the round', async () => {
    await starting(() => screen.getByRole('log').focus());
    expect(screen.getByRole('log')).toHaveFocus();
  });

  it('comes back to Start round when the state for a changed game turns it on again', async () => {
    sizeCanvas();
    const snapshot = fixtureSnapshot('tactical-declare', 'referee');
    const { store, user } = renderWithTable(
      <>
        <TacticalStage />
        <ActionBar aria-label="Party actions">
          <TacticalActions />
        </ActionBar>
      </>,
      { snapshot },
    );
    vi.spyOn(screen.getByRole('application'), 'matches').mockReturnValue(true);
    /** The board looks at the focus in a timer of its own, which is set before this one. */
    const looked = () => act(() => new Promise((done) => setTimeout(done, 0)));
    const start = screen.getByRole('button', { name: /^Start round/ });
    act(() => start.focus());
    await user.keyboard('{Shift}');
    const game = structuredClone(store.getState().game as GameState);
    const tactical = store.getState().tactical as TacticalState;
    game.revision += 1;
    act(() => store.getState().receiveGame(game));
    await looked();
    expect(start).toBeDisabled();
    expect(screen.getByRole('application')).not.toHaveFocus();
    // The browser takes the focus of a button that is off, and jsdom doesn't.
    act(() => start.blur());
    act(() => store.getState().receiveTactical({ ...tactical, revision: game.revision }));
    await looked();
    expect(start).toBeEnabled();
    expect(start).toHaveFocus();
  });

  it('goes to the board when Skip leaves the bar and the same member acts on', async () => {
    sizeCanvas();
    const { api, snapshot } = round();
    const { user, store } = renderWithTable(
      <>
        <ShortcutLayer />
        <TacticalStage />
        <ActionBar aria-label="Party actions">
          <TacticalActions />
        </ActionBar>
      </>,
      { snapshot, api },
    );
    const canvas = screen.getByRole('application');
    vi.spyOn(canvas, 'matches').mockReturnValue(true);
    const board = useTacticalUi.getState().board;
    if (!board) throw new Error('The stage has no board.');
    let arrive: () => void = () => undefined;
    vi.spyOn(board, 'walk').mockReturnValue(new Promise((done) => (arrive = done)));
    vi.spyOn(board, 'rush').mockImplementation(() => arrive());
    const game = structuredClone(store.getState().game as GameState);
    const tactical = store.getState().tactical as TacticalState;
    game.revision += 1;
    const from = board.tokens.get('character-0001')?.square ?? [0, 0];
    act(() => {
      store.getState().receive({
        type: 'feed',
        entry: {
          ...letGo(game, (snapshot.feed.entries.at(-1)?.seq ?? 0) + 1),
          command_type: 'move_combatant',
          events: [
            {
              event_type: 'combatant_moved',
              code: 'tactical.combatant.moved',
              visibility: 'player',
              combatant_id: 'character-0001',
              path: [from, [from[0], from[1] - 1]],
            },
          ],
        } as unknown as FeedEntry,
      });
      store.getState().receiveGame(game);
      store.getState().receiveTactical({ ...tactical, revision: game.revision });
    });
    const skip = await screen.findByRole('button', { name: /^Skip/ });
    act(() => skip.focus());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(skip).not.toBeInTheDocument());
    await waitFor(() => expect(canvas).toHaveFocus());
    expect(board.cursor).toEqual(board.tokens.get('character-0001')?.square);
  });

  it('comes back to the square whose menu Escape closes', async () => {
    sizeCanvas();
    const { api, snapshot } = round();
    const { user } = renderWithTable(<TacticalStage />, { snapshot, api });
    const canvas = screen.getByRole('application');
    vi.spyOn(canvas, 'matches').mockReturnValue(true);
    const board = useTacticalUi.getState().board;
    const goblin = board?.tokens.get('monster-0001')?.square;
    act(() => {
      canvas.focus();
      board?.setCursor(goblin ?? null);
    });
    await user.keyboard('{Shift>}{F10}{/Shift}');
    expect(await screen.findByRole('menu')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(canvas).toHaveFocus());
    expect(board?.cursor).toEqual(goblin);
  });
});

describe('a finger that lifts when the round is over', () => {
  /** A tap on a button that got no press, which began on a button that is gone, and then a tap of its own. */
  function between() {
    const api = createFakeApi();
    api.openTacticalRound.mockReturnValue(new Promise(() => undefined));
    api.declareTactical.mockReturnValue(new Promise(() => undefined));
    const snapshot = fixtureSnapshot('tactical-declare', 'player');
    for (const option of snapshot.tactical?.options?.members ?? []) option.moves = ['withdrawal'] as never;
    renderWithTable(
      <>
        <TacticalStage />
        <BattleTab />
        <ActionBar aria-label="Party actions">
          <TacticalActions />
        </ActionBar>
      </>,
      { snapshot, api },
    );
    const click = (target: HTMLElement) => {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
      Object.defineProperty(event, 'pointerType', { value: 'touch' });
      act(() => void target.dispatchEvent(event));
    };
    return { api, click };
  }

  it('starts no round', () => {
    const { api, click } = between();
    const start = screen.getByRole('button', { name: /^Start round/ });
    const started = () =>
      api.openTacticalRound.mock.calls.length + screen.queryAllByRole('alertdialog').length;
    click(start);
    expect(started()).toBe(0);
    fireEvent.pointerDown(start);
    click(start);
    expect(started()).toBe(1);
  });

  it('declares nothing', () => {
    const { api, click } = between();
    const [nothing] = screen.getAllByRole('button', { name: /^Declare nothing/ });
    if (!nothing) throw new Error('Nobody has anything to declare.');
    click(nothing);
    expect(api.declareTactical).not.toHaveBeenCalled();
    fireEvent.pointerDown(nothing);
    click(nothing);
    expect(api.declareTactical).toHaveBeenCalledOnce();
  });
});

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
    await waitFor(() => expect(said().some((text) => /part ways\.$/.test(text))).toBe(true));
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

describe("the cursor of a spell's pick", () => {
  const PARTY = ['character-0001', 'character-0002'];
  const FOES = ['monster-0001', 'monster-0002'];

  /** Brenna's cast of a spell with the given effect at the given creatures, with the cursor where the pick puts it. */
  async function casting(
    effect: Record<string, unknown>,
    targets: string[],
    aim: { kind: 'point'; range_feet: number } | { kind: 'direction' } | null = null,
    pointed: [number, number] | null = null,
    change: ((snapshot: Snapshot) => void) | null = null,
  ) {
    // Someone who plays by keyboard: the board shows its cursor as soon as it takes focus.
    vi.spyOn(HTMLCanvasElement.prototype, 'matches').mockReturnValue(true);
    const { api, snapshot } = round();
    const turn = snapshot.tactical?.turns['character-0001'];
    const tactical = snapshot.game?.view.encounter?.tactical;
    if (!turn || !tactical) throw new Error('The fixture has no turn for Brenna.');
    // Nobody else has anything left to do, so no question comes first.
    tactical.acting = ['character-0001'];
    turn.moves = [];
    turn.attacks = [];
    turn.magic = [
      {
        action: 'cast',
        spell_id: 'spell',
        spell_mode: 'cast',
        reversed: false,
        item_id: null,
        accepted_untargeted: false,
        targets,
        aim,
        rejection: null,
        puts_away: [],
      },
    ];
    change?.(snapshot);
    api.fullCatalog.mockResolvedValue({
      catalog: 'spells',
      total: 1,
      items: [
        { id: 'spell', name: 'Spell', modes: [{ key: 'cast', effect, save: null }], reversed_form: null },
      ],
    } as never);
    api.previewTacticalArea.mockResolvedValue({
      revision: snapshot.game?.revision ?? 0,
      rejections: [],
      squares: [],
      affected: [],
      unavailable: false,
    });
    const { user, store } = renderWithTable(
      <>
        <TacticalStage />
        <PickKeys />
        <BattleTab />
      </>,
      { snapshot, api },
    );
    await waitFor(() => expect(api.fullCatalog).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: /^Cast / }));
    await waitFor(() => expect(usePickState.getState().pick).not.toBeNull());
    if (pointed) act(() => usePickState.getState().setAim(pointed));
    // A cursor with nowhere to start says nothing.
    if (!change)
      await waitFor(() => expect(screen.getByTestId('board-announcement')).not.toBeEmptyDOMElement());
    const enter = () =>
      act(() => {
        screen
          .getByRole('application')
          .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      });
    return { api, store, enter, cursor: () => useTacticalUi.getState().board?.cursor };
  }

  it('starts a harmful spell on a monster, and Enter casts it there', async () => {
    const { api, enter, cursor } = await casting({ kind: 'condition', condition: 'asleep' }, [
      ...PARTY,
      ...FOES,
    ]);
    expect(cursor()).toEqual([16, 18]);
    enter();
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({ action: { targets: ['monster-0001'] } });
  });

  it('has one target for the pointer and the keyboard, on the frame, in the tip, in the sentence, and for Enter', async () => {
    sizeCanvas();
    const { api, enter, cursor } = await casting({ kind: 'condition', condition: 'asleep' }, [
      ...PARTY,
      ...FOES,
    ]);
    const board = useTacticalUi.getState().board;
    if (!board) throw new Error('The stage has no board.');
    act(() => {
      board.setSpeed(0);
      board.setFollow(false);
      board.centreOn([16, 20]);
      board.setCursor([17, 24]);
    });
    const said = () => screen.getByTestId('board-announcement');
    await waitFor(() => expect(said()).toHaveTextContent(/Enter casts spell on Wren/));
    const [clientX, clientY] = board.pointOf([16, 18]) ?? [0, 0];
    const move = new MouseEvent('pointermove', { bubbles: true, clientX, clientY });
    Object.defineProperty(move, 'pointerId', { value: 1 });
    act(() => void screen.getByRole('application').dispatchEvent(move));
    expect(cursor()).toEqual([16, 18]);
    expect(screen.getByTestId('pointer-tip')).toHaveTextContent(/^Goblin 1/);
    expect(usePickState.getState().pick?.picks).toEqual(['monster-0001']);
    await waitFor(() => expect(said()).toHaveTextContent(/Enter casts spell on Goblin 1/));
    // The map moves, and the mouse doesn't.
    act(() => board.centreOn([16, 24]));
    expect(cursor()).toEqual([16, 18]);
    expect(screen.getByTestId('pointer-tip')).toHaveTextContent(/^Goblin 1/);
    enter();
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({ action: { targets: ['monster-0001'] } });
  });

  it('starts a healing spell on a friend', async () => {
    const { cursor } = await casting({ kind: 'heal' }, [...PARTY, ...FOES]);
    expect(cursor()).toEqual([16, 24]);
  });

  it.each([
    ['a harmful area on the nearest monster', { kind: 'damage' }, [16, 19]],
    ['a helpful area on the nearest friend', { kind: 'attach_only' }, [17, 24]],
  ])("starts %s, and not on the caster's own square", async (_, effect, square) => {
    const { cursor } = await casting(effect, [], { kind: 'point', range_feet: 240 });
    await waitFor(() => expect(cursor()).toEqual(square));
    expect(usePickState.getState().aim).toEqual(square);
  });

  /** Tab away from the board and back, or another window and back: the board loses focus and takes it again. */
  function leaveAndReturn() {
    const board = screen.getByRole('application');
    act(() => board.blur());
    expect(useTacticalUi.getState().board?.cursor).toBeNull();
    act(() => board.focus());
  }

  const arrow = (key: string) =>
    act(() => {
      screen
        .getByRole('application')
        .dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });

  it('stays on its square when the board loses focus and takes it again', async () => {
    const { api, enter, cursor } = await casting({ kind: 'condition', condition: 'asleep' }, FOES);
    arrow('ArrowDown');
    expect(cursor()).toEqual([16, 19]);
    leaveAndReturn();
    expect(cursor()).toEqual([16, 19]);
    enter();
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({ action: { targets: ['monster-0002'] } });
  });

  it('marks the target while the focus is off the board', async () => {
    await casting({ kind: 'condition', condition: 'asleep' }, FOES);
    const board = useTacticalUi.getState().board;
    if (!board) throw new Error('The stage has no board.');
    const highlights = vi.spyOn(board, 'setHighlights');
    arrow('ArrowDown');
    act(() => screen.getByRole('application').blur());
    expect(highlights.mock.lastCall?.[0].hover).toEqual([16, 19]);
  });

  it.each([
    ['target', FOES, null, [16, 19]],
    ['aim', [], { kind: 'point', range_feet: 240 } as const, [16, 21]],
  ])('keeps the square of a tap on another %s, for the view to follow', async (_, targets, aim, square) => {
    sizeCanvas();
    await casting({ kind: 'condition', condition: 'asleep' }, targets, aim);
    const board = useTacticalUi.getState().board;
    if (!board) throw new Error('The stage has no board.');
    const canvas = screen.getByRole('application');
    act(() => canvas.blur());
    act(() => {
      board.setSpeed(0);
      board.setStill(false);
      board.centreOn([16, 20]);
    });
    // A press is read against what the last frame drew.
    await act(() => new Promise((done) => setTimeout(done, 50)));
    const [clientX, clientY] = board.pointOf([square[0] ?? 0, square[1] ?? 0]) ?? [0, 0];
    for (const type of ['pointerdown', 'pointerup']) {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      Object.defineProperty(event, 'pointerType', { value: 'touch' });
      act(() => void canvas.dispatchEvent(event));
    }
    const { pick, aim: aimed, at } = usePickState.getState();
    expect(pickCursor(pick, aimed, at)).toEqual(square);
  });

  it('keeps the aim when the board loses focus and takes it again', async () => {
    const { cursor } = await casting({ kind: 'damage' }, [], { kind: 'point', range_feet: 240 });
    await waitFor(() => expect(cursor()).toEqual([16, 19]));
    arrow('ArrowUp');
    leaveAndReturn();
    expect(cursor()).toEqual([16, 18]);
    expect(usePickState.getState().aim).toEqual([16, 18]);
    // The pointer moves the aim too, and the cursor comes back to that square.
    act(() => usePickState.getState().setAim([15, 20]));
    leaveAndReturn();
    expect(cursor()).toEqual([15, 20]);
    expect(usePickState.getState().aim).toEqual([15, 20]);
  });

  it('keeps a cone aimed past the edge of the field, where the cursor cannot go', async () => {
    const { cursor } = await casting({ kind: 'damage' }, [], { kind: 'direction' });
    act(() => usePickState.getState().setAim([-5, 20]));
    leaveAndReturn();
    expect(cursor()).toBeNull();
    expect(usePickState.getState().aim).toEqual([-5, 20]);
  });

  /** The first goblin dies, and the spell takes the other one alone. */
  function goblinDies(store: ReturnType<typeof renderWithTable>['store']) {
    store.setState((was) => {
      const [game, tactical] = [structuredClone(was.game), structuredClone(was.tactical)];
      const field = game?.view.encounter?.tactical;
      const [option] = tactical?.turns['character-0001']?.magic ?? [];
      if (!game || !field || !option) throw new Error('The battle is gone.');
      field.combatants = field.combatants.filter(({ id }) => id !== 'monster-0001');
      field.bodies = [{ id: 'monster-0001', group_id: 'group-0001', square: [16, 18] }];
      option.targets = ['monster-0002'];
      return { game, tactical };
    });
  }

  it('casts nothing at a target who died while the board had no focus', async () => {
    const { api, enter, cursor, store } = await casting({ kind: 'condition', condition: 'asleep' }, FOES);
    expect(cursor()).toEqual([16, 18]);
    act(() => screen.getByRole('application').blur());
    act(() => goblinDies(store));
    act(() => screen.getByRole('application').focus());
    expect(cursor()).toEqual([16, 18]);
    await waitFor(() => expect(screen.getByTestId('board-announcement')).toHaveTextContent(/^Body of/));
    expect(screen.getByTestId('board-announcement')).not.toHaveTextContent('Enter casts');
    expect(usePickState.getState().pick?.candidates).toEqual(['monster-0002']);
    enter();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('casts nothing at a target who died a moment ago, before the screen shows it', async () => {
    const { api, enter, store } = await casting({ kind: 'condition', condition: 'asleep' }, FOES);
    act(() => {
      goblinDies(store);
      enter();
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('keeps an aim chosen before the board takes focus', async () => {
    const { cursor } = await casting({ kind: 'damage' }, [], { kind: 'point', range_feet: 240 }, [16, 21]);
    expect(usePickState.getState().aim).toEqual([16, 21]);
    expect(cursor() ?? [16, 21]).toEqual([16, 21]);
  });

  it('leaves no aim on the caster when no monster is in sight', async () => {
    const { cursor } = await casting(
      { kind: 'damage' },
      [],
      { kind: 'point', range_feet: 240 },
      null,
      (snapshot) => {
        const tactical = snapshot.game?.view.encounter?.tactical;
        if (tactical) tactical.combatants = tactical.combatants.filter(({ side }) => side === 'party');
      },
    );
    await waitFor(() => expect(screen.getByRole('application')).toHaveFocus());
    expect(cursor()).toBeNull();
    expect(usePickState.getState().aim).toBeNull();
    expect(screen.getByRole('button', { name: /^Cast/ })).toBeDisabled();
  });

  it.each([
    ['of healing on a friend', [...PARTY, ...FOES], [16, 24]],
    ['of striking on a monster', FOES, [16, 18]],
  ])('starts a staff %s', async (_, targets, square) => {
    vi.spyOn(HTMLCanvasElement.prototype, 'matches').mockReturnValue(true);
    const { api, snapshot } = round();
    const turn = snapshot.tactical?.turns['character-0001'];
    const view = snapshot.game?.view;
    if (!turn || !view?.encounter?.tactical) throw new Error('The fixture has no turn for Brenna.');
    view.encounter.tactical.acting = ['character-0001'];
    turn.moves = [];
    turn.attacks = [];
    turn.magic = [
      {
        action: 'use_item',
        spell_id: null,
        spell_mode: null,
        reversed: false,
        item_id: 'magic-item-0002',
        accepted_untargeted: false,
        targets,
        aim: null,
        rejection: null,
        puts_away: [],
      },
    ];
    const brenna = view.party.find((member) => member.id === 'character-0001');
    (brenna?.inventory.items as unknown[]).push({
      instance_type: 'magic_item',
      instance_id: 'magic-item-0002',
      template_id: 'staff',
      name: 'staff',
      quantity: 1,
    });
    const { user } = renderWithTable(
      <>
        <TacticalStage />
        <PickKeys />
        <BattleTab />
      </>,
      { snapshot, api },
    );
    await user.click(screen.getByRole('button', { name: /^Use / }));
    await waitFor(() => expect(useTacticalUi.getState().board?.cursor).toEqual(square));
  });

  it('promises no cast, and Enter sends nothing, on a monster the spell does not reach', async () => {
    const { api, enter, cursor } = await casting({ kind: 'damage' }, PARTY);
    expect(cursor()).toEqual([16, 19]);
    const announcement = screen.getByTestId('board-announcement');
    expect(announcement).toHaveTextContent(/goblin/i);
    expect(announcement).not.toHaveTextContent(/Enter|cast/i);
    enter();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.sendCommand).not.toHaveBeenCalled();
    expect(usePickState.getState().pick).not.toBeNull();
  });
});
