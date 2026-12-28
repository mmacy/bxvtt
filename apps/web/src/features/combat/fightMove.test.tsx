/**
 * A fight that moves from the range track to the grid in the command that plays its last round by range. The entry and
 * the game can arrive in either order, and the viewer can pause, skip, or lose the thread to a restored save.
 */
import type { GameEntry, GameState, TacticalState } from '@bxvtt/shared/protocol';
import type { SendResult } from '@/app/commands';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShownModeProvider, storyFeed, useCombatStage, useHeldMode, useStoryHold } from '@/app';
import { moveHold } from '@/app/fightMove';
import { END_GRACE_MS } from '@/app/shownMode';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { FeedPanel, StoryProvider } from '../feed';
import { Stage } from '../table/Stage';
import { acceptAll } from './judge.fixtures';
import { resetJudgements } from './judge';
import { resetCombatMemory } from './memory';
import { resetQuickActions } from './quick';
import { resetCombatUi, useCombatUi } from './state';
import { installCanvas } from './tactical/board/testSupport';
import { useTacticalCommands, useTacticalSlice } from './tactical/hooks';
import { resetTacticalUi } from './tactical/state';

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

const [BRENNA, WREN] = ['character-0001', 'character-0002'];
const RANGE_SESSION = 'ses_range';

function hit(target: string, amount: number) {
  const shared = { visibility: 'player', attacker_id: 'monster-0001' };
  return [
    {
      ...shared,
      event_type: 'attack_rolled',
      code: 'combat.attack.hit',
      defender_id: target,
      attack_name: 'weapon',
    },
    {
      ...shared,
      event_type: 'damage_dealt',
      code: 'combat.damage.dealt',
      target_id: target,
      amount,
      rolls: [amount],
      keys: [],
      non_regenerable: false,
    },
  ];
}

/** The round by range, and the battlefield that opens at the end of it, as a command on a hex gives them. */
const ROUND = [
  { event_type: 'battle_round', code: 'battle.round.started', visibility: 'player', round: 1 },
  ...hit(BRENNA, 1),
  ...hit(WREN, 2),
];
const FIELD = [
  { event_type: 'battlefield_set', code: 'tactical.field.open', visibility: 'player', width: 62, height: 62 },
  {
    event_type: 'combatant_placed',
    code: 'tactical.combatant.placed',
    visibility: 'player',
    combatant_id: BRENNA,
    label: '',
    square: [5, 0],
    facing: 'east',
  },
];
const FIELD_LINE = 'The fight continues on open ground.';

interface Fight {
  snapshot: Snapshot;
  /** The game on the grid, one revision after the snapshot's. */
  grid: GameState;
  tactical: TacticalState;
  entry: GameEntry;
}

/** A battle by range, and what the server sends when its next command moves it to the grid. */
function fight(
  events: readonly object[] = [...ROUND, ...FIELD],
  role: 'player' | 'referee' = 'player',
): Fight {
  const snapshot = fixtureSnapshot('battle', role);
  const later = fixtureSnapshot('tactical-round', 'player');
  if (!snapshot.game || !later.game || !later.tactical) throw new Error('A fixture has no game.');
  snapshot.game = { ...snapshot.game, session_id: RANGE_SESSION };
  snapshot.feed.entries = snapshot.feed.entries.map((entry) =>
    entry.kind === 'game' ? { ...entry, session_id: RANGE_SESSION } : entry,
  );
  const revision = snapshot.game.revision + 1;
  if (later.game.view.encounter?.tactical) later.game.view.encounter.tactical.round = 5;
  return {
    snapshot,
    grid: { ...later.game, session_id: RANGE_SESSION, revision, seats: snapshot.game.seats },
    tactical: { ...later.tactical, session_id: RANGE_SESSION, revision },
    entry: {
      kind: 'game',
      seq: (snapshot.feed.entries.at(-1)?.seq ?? 0) + 1,
      created_at: '2026-12-27T05:20:00Z',
      user_id: null,
      visibility: 'everyone',
      to: [],
      command_type: 'resolve_battle_round',
      revision,
      session_id: RANGE_SESSION,
      mode_change: { from: 'battle', to: 'tactical' },
      events,
      messages: [],
    } as unknown as GameEntry,
  };
}

/** Whether the screen takes an order for the grid. */
function Orders() {
  return <output data-testid="orders">{useTacticalSlice().fresh ? 'open' : 'closed'}</output>;
}

function Table() {
  const mode = useHeldMode();
  return (
    <ShownModeProvider mode={mode}>
      <StoryProvider visible>
        <output data-testid="mode">{mode}</output>
        <Orders />
        <FeedPanel />
        <Stage />
      </StoryProvider>
    </ShownModeProvider>
  );
}

function mount(snapshot: Snapshot, preferences: { motion?: 'full' | 'reduce'; startPaused?: boolean } = {}) {
  const api = createFakeApi();
  api.previewCandidates.mockImplementation(async (_tableId, candidates) => acceptAll(candidates));
  api.checkDeclaration.mockResolvedValue({ revision: 0, accepted: true, unavailable: false });
  const view = renderWithTable(<Table />, {
    snapshot,
    api,
    preferences: { motion: 'full', startPaused: true, ...preferences },
  });
  const { store } = view;
  const story = () => screen.getByRole('region', { name: 'Story' }).textContent ?? '';
  return {
    ...view,
    feed: (entry: GameEntry) => act(() => store.getState().receive({ type: 'feed', entry })),
    game: (game: GameState) => act(() => store.getState().receive({ type: 'game', game })),
    orders: (tactical: TacticalState) =>
      act(() => {
        store.getState().receive({ type: 'declarations', declarations: null });
        store.getState().receive({ type: 'tactical', tactical });
      }),
    /** The harm of the round that the story tells, and whether it tells of the field. */
    told: () => [...story().matchAll(/for (1|2) damage/g)].map((match) => match[1]),
    field: () => story().includes(FIELD_LINE),
  };
}

const mode = () => screen.getByTestId('mode').textContent;
const ordersOpen = () => screen.getByTestId('orders').textContent === 'open';
const rangeBoard = () => document.querySelector('[data-battle-board]');
const button = (name: string) => screen.queryByRole('button', { name });

let restore: () => void;

beforeEach(() => {
  resetCombatMemory();
  resetCombatUi();
  resetJudgements();
  resetQuickActions();
  resetTacticalUi();
  useCombatStage.getState().reset();
  useStoryHold.setState({ hold: null, spoken: new Set() });
  sessionStorage.clear();
  localStorage.clear();
  restore = installCanvas();
  vi.stubGlobal('ResizeObserver', QuietObserver);
  vi.stubGlobal('Path2D', QuietPath);
});

afterEach(() => {
  restore();
  vi.restoreAllMocks();
});

describe('the last round by range', () => {
  it('clears the last plan and closes the referee drawer as the grid arrives', async () => {
    const { snapshot, grid, entry } = fight(undefined, 'referee');
    if (!snapshot.game) throw new Error('Missing game');
    snapshot.game.view.location = { kind: 'wilderness' };
    grid.view.location = { kind: 'wilderness' };
    const { user, game, feed } = mount(snapshot);
    const mark = () => screen.queryByRole('img', { name: /Brenna after the move/ });
    expect(mark()).toBeVisible();
    expect(screen.getByText('Distance 30 feet')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Monsters' }));
    expect(useCombatUi.getState().refereeOpen).toBe(true);
    game(grid);
    expect(mode()).toBe('battle');
    expect(mark()).toBeNull();
    expect(screen.queryByText('Distance 30 feet')).toBeNull();
    expect(screen.queryByText(/Advance to /)).toBeNull();
    expect(useCombatUi.getState().refereeOpen).toBe(false);
    feed(entry);
    await screen.findByRole('button', { name: 'Step forward' });
    expect(mark()).toBeNull();
  });

  it('plays when the entry comes first, and the grid opens with the rest of the entry after it', async () => {
    const { snapshot, grid, tactical, entry } = fight();
    grid.view.location = { kind: 'wilderness' };
    const { feed, game, orders: send, told, field, user } = mount(snapshot);
    feed(entry);
    // The board has the entry and waits for its game. The story tells nothing of it.
    expect(told()).toEqual([]);
    expect(field()).toBe(false);
    game(grid);
    send(tactical);
    await user.click(await screen.findByRole('button', { name: 'Step forward' }));
    expect(mode()).toBe('battle');
    expect(told()).toEqual(['1']);
    // The range track takes no order for a round on the grid.
    expect(screen.queryByRole('button', { name: /^Actions for / })).not.toBeInTheDocument();
    expect(button('Declare all')).not.toBeInTheDocument();
    // The last beat is the last one before the battlefield.
    await user.click(screen.getByRole('button', { name: 'Step back' }));
    await user.click(screen.getByRole('button', { name: 'Step forward' }));
    expect(field()).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(mode()).toBe('tactical'));
    expect(rangeBoard()).toBeNull();
    expect(told()).toEqual(['1', '2']);
    expect(field()).toBe(true);
    expect(ordersOpen()).toBe(true);
    expect(screen.getByText('Battlefield. 2 foes in sight.')).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByRole('application')).toHaveFocus();
  });

  it('plays when the game comes first, once the entry is here', async () => {
    const { snapshot, grid, tactical, entry } = fight();
    const { feed, game, orders: send, told, field, user } = mount(snapshot);
    expect(await screen.findAllByRole('button', { name: /^Actions for / })).not.toHaveLength(0);
    const before = rangeBoard()?.textContent;
    game(grid);
    expect(mode()).toBe('battle');
    // The board keeps the battle as it last stood by range, whatever round the grid counts.
    expect(before).toContain('Round 1');
    expect(rangeBoard()).toHaveTextContent('Round 1');
    // The range track takes no order from here on, though the declarations of its last round are still on hand.
    expect(screen.queryByRole('button', { name: /^Actions for / })).not.toBeInTheDocument();
    send(tactical);
    feed(entry);
    expect(await screen.findByRole('button', { name: 'Step forward' })).toBeInTheDocument();
    expect(told()).toEqual([]);
    expect(field()).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(mode()).toBe('tactical'));
    expect(told()).toEqual(['1', '2']);
    expect(field()).toBe(true);
  });

  it('plays on neither board when its entry comes after the wait', async () => {
    const { snapshot, grid, tactical, entry } = fight();
    const { feed, game, orders: send, told, field } = mount(snapshot);
    game(grid);
    send(tactical);
    expect(mode()).toBe('battle');
    await waitFor(() => expect(mode()).toBe('tactical'), { timeout: END_GRACE_MS + 1000 });
    feed(entry);
    expect(mode()).toBe('tactical');
    expect(told()).toEqual(['1', '2']);
    expect(field()).toBe(true);
    expect(useCombatStage.getState().playing).toBe(false);
    expect(ordersOpen()).toBe(true);
  });

  it('leaves the monsters where it moved them until the grid opens, after Skip too', async () => {
    const close = {
      event_type: 'group_moved',
      code: 'battle.group.moved',
      visibility: 'player',
      group_id: 'group-0001',
      label: 'goblin',
      label_plural: 'goblins',
      count: 3,
      distance_feet: 10,
    };
    const { snapshot, grid, tactical, entry } = fight([...ROUND, close, ...FIELD]);
    useCombatUi.getState().setCollapsed(true);
    const { feed, game, orders: send, user } = mount(snapshot);
    const distance = () => /(\d+)' away/.exec(rangeBoard()?.textContent ?? '')?.[1] ?? null;
    expect(distance()).toBe('30');
    feed(entry);
    game(grid);
    send(tactical);
    await screen.findByRole('button', { name: 'Step forward' });
    const seen: (string | null)[] = [];
    const watch = new MutationObserver(() => seen.push(distance()));
    watch.observe(document.body, { subtree: true, childList: true, characterData: true });
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(mode()).toBe('tactical'));
    watch.disconnect();
    // The board at rest shows between the skip and the grid.
    expect(seen).toContain('10');
    expect(seen).not.toContain('30');
  });

  it('is left out for a viewer whose connection was down for the move', () => {
    const { snapshot, grid, tactical, entry } = fight();
    const { store, field, told } = mount(snapshot);
    act(() =>
      store.getState().receive({
        ...snapshot,
        game: grid,
        tactical,
        declarations: null,
        feed: { entries: [entry], has_more: false },
      }),
    );
    expect(mode()).toBe('tactical');
    expect(rangeBoard()).toBeNull();
    expect(told()).toEqual(['1', '2']);
    expect(field()).toBe(true);
  });

  it('gives way to the round on the grid when someone acts while the viewer has paused', async () => {
    const { snapshot, grid, tactical, entry } = fight();
    grid.view.location = { kind: 'wilderness' };
    const { feed, game, orders: send, told, field, user } = mount(snapshot);
    feed(entry);
    game(grid);
    send(tactical);
    await user.click(await screen.findByRole('button', { name: 'Step forward' }));
    expect(mode()).toBe('battle');
    const revision = grid.revision + 1;
    feed({
      ...entry,
      seq: entry.seq + 1,
      revision,
      mode_change: undefined,
      command_type: 'declare_tactical_round',
      events: [
        {
          event_type: 'tactical_round',
          code: 'tactical.round.opened',
          visibility: 'player',
          round: 1,
          moves: {},
        },
      ] as never,
    });
    game({ ...grid, revision });
    expect(mode()).toBe('tactical');
    expect(screen.getByText('Battlefield. 2 foes in sight.')).toHaveAttribute('aria-live', 'polite');
    // The orders on hand are for the game before this one.
    expect(ordersOpen()).toBe(false);
    send({ ...tactical, revision });
    expect(rangeBoard()).toBeNull();
    expect(told()).toEqual(['1', '2']);
    expect(field()).toBe(true);
    expect(ordersOpen()).toBe(true);
  });

  it('is left out for a viewer with reduced motion, and for a move with no round before it', () => {
    const calm = fight();
    const first = mount(calm.snapshot, { motion: 'reduce' });
    first.feed(calm.entry);
    first.game(calm.grid);
    expect(mode()).toBe('tactical');
    expect(first.field()).toBe(true);
    first.unmount();
    const joined = fight([
      {
        event_type: 'encounter_group_joined',
        code: 'encounter.group.joined',
        visibility: 'player',
        group_id: 'group-0002',
        label: 'orc',
        label_plural: 'orcs',
        count: 2,
      },
      ...FIELD,
    ]);
    const second = mount(joined.snapshot);
    second.game(joined.grid);
    expect(mode()).toBe('battle');
    second.feed(joined.entry);
    expect(mode()).toBe('tactical');
    expect(second.field()).toBe(true);
  });
});

describe('a restored save of a fight on the grid', () => {
  const RESTORED = 'ses_restored';

  it('plays nothing over a battle by range, and takes only the orders of its own game', () => {
    const { snapshot, grid, tactical, entry } = fight();
    const { store, game, feed, orders: send } = mount(snapshot);
    expect(store.getState().declarations).not.toBeNull();
    game({ ...grid, session_id: RESTORED, game_number: 9 });
    expect(mode()).toBe('tactical');
    expect(store.getState().declarations).toBeNull();
    // What the old game sent last arrives after the restore.
    send(tactical);
    feed(entry);
    expect(store.getState().tactical).toBeNull();
    expect(ordersOpen()).toBe(false);
    expect(mode()).toBe('tactical');
    send({ ...tactical, session_id: RESTORED });
    expect(ordersOpen()).toBe(true);
  });

  it('takes no order from the grid that it replaced, though both are at the same revision', () => {
    const { snapshot, grid, tactical } = fight();
    const { game, orders: send } = mount({ ...snapshot, game: grid, declarations: null, tactical });
    expect(ordersOpen()).toBe(true);
    game({ ...grid, session_id: RESTORED, game_number: 9 });
    expect(ordersOpen()).toBe(false);
    send(tactical);
    expect(ordersOpen()).toBe(false);
    send({ ...tactical, session_id: RESTORED, revision: tactical.revision + 1 });
    expect(ordersOpen()).toBe(false);
    send({ ...tactical, session_id: RESTORED });
    expect(ordersOpen()).toBe(true);
  });
});

describe('the orders for the grid', () => {
  it('wait for a state of the same game', () => {
    const { snapshot, grid, tactical } = fight();
    const old = { ...tactical, session_id: 'ses_before' };
    mount({ ...snapshot, game: grid, declarations: null, tactical: old });
    expect(ordersOpen()).toBe(false);
  });
});

describe('an order for the grid that waits for one before it', () => {
  it('is dropped when the game moves on, because the person chose it from what the screen showed', async () => {
    const { snapshot, grid, tactical } = fight();
    const api = createFakeApi();
    const results: Promise<SendResult>[] = [];
    const Commands = () => {
      const { move, endTurn } = useTacticalCommands();
      return (
        <>
          <button onClick={() => void results.push(move(BRENNA, [[1, 1]]))}>Move</button>
          <button onClick={() => void results.push(endTurn(BRENNA))}>End turn</button>
        </>
      );
    };
    renderWithTable(<Commands />, {
      snapshot: { ...snapshot, game: grid, declarations: null, tactical },
      api,
    });
    let answer: () => void = () => undefined;
    const next = { ...grid, revision: grid.revision + 1 };
    api.sendCommand.mockReturnValue(
      new Promise((resolve) => {
        answer = () =>
          resolve({
            accepted: true,
            rejections: [],
            events: [],
            messages: [],
            mode: next.mode,
            ended: false,
            revision: next.revision,
            game: next,
          });
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));
    fireEvent.click(screen.getByRole('button', { name: 'End turn' }));
    await act(async () => {
      answer();
      await results[0];
    });
    expect(await results[1]).toMatchObject({ status: 'skipped', reason: 'stale' });
    expect(api.sendCommand).toHaveBeenCalledOnce();
  });
});

describe('moveHold', () => {
  const { snapshot, grid, entry } = fight();
  const left = { mode: 'battle', session_id: RANGE_SESSION, revision: grid.revision - 1 };
  const old = snapshot.feed.entries;

  it('plays only for a browser that had the game from just before the move', () => {
    expect(moveHold({ game: grid, modeLeft: left, feed: [...old, entry] })).toBe('play');
    expect(moveHold({ game: grid, modeLeft: left, feed: old })).toBe('wait');
    expect(moveHold({ game: grid, modeLeft: null, feed: [...old, entry] })).toBe('none');
    const missed = { ...left, revision: left.revision - 1 };
    expect(moveHold({ game: grid, modeLeft: missed, feed: [...old, entry] })).toBe('none');
    const met = { ...left, mode: 'encounter' };
    expect(moveHold({ game: grid, modeLeft: met, feed: [...old, entry] })).toBe('none');
  });
});

describe('the story of an entry that moves the fight', () => {
  it('stops at the battlefield, however far the board has come', () => {
    const { entry } = fight();
    const shown = storyFeed([entry], {
      plays: () => true,
      done: entry.seq - 1,
      partial: { seq: entry.seq, events: entry.events.length },
    });
    expect((shown.entries[0] as GameEntry).events).toHaveLength(ROUND.length);
    expect(shown.partial).toBe(entry.seq);
  });
});
