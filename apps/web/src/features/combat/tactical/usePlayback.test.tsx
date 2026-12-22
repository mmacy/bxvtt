import type { FeedEntry, GameState } from '@bxvtt/shared/protocol';
import { act, waitFor } from '@testing-library/react';
import { useEffect, useMemo, useRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCombatStage, useGame } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import type { Board } from './board';
import { useFrame } from './frame';
import { useTacticalView } from './hooks';
import { resetTacticalUi, useTacticalUi } from './state';
import { HOLD_GRACE_MS, useTacticalPlayback, type Scene, type TacticalPlayback } from './usePlayback';
import { markOpeningPlayed } from './playbackOpening';
import { openingEntry } from './playbackOpening.fixtures';

/** A board whose animations wait until the test lets them finish, and that finishes them all when it is rushed. */
function gatedBoard() {
  const waiting: { name: string; done: () => void }[] = [];
  let rushing = false;
  const hold = (name: string) =>
    rushing
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          waiting.push({ name, done: resolve });
        });
  const calls: string[] = [];
  const board = {
    tokens: new Map(),
    follow: false,
    followed: null,
    sees: () => true,
    reveal: () => undefined,
    frameOn: () => undefined,
    hasToken: () => true,
    addToken: () => undefined,
    addBody: () => undefined,
    patchToken: () => undefined,
    // As the board does, a walk of no squares is over at once.
    walk: (id: string, path: readonly unknown[]) => {
      if (path.length === 0) return Promise.resolve();
      calls.push(`walk ${id}`);
      return hold('walk');
    },
    strike: () => hold('strike'),
    flinch: () => hold('flinch'),
    remove: async () => undefined,
    floater: () => undefined,
    flare: () => undefined,
    pause: async () => undefined,
    rush: vi.fn(() => {
      rushing = true;
      for (const entry of waiting.splice(0)) entry.done();
    }),
    endRush: vi.fn(() => {
      rushing = false;
    }),
  };
  return {
    board: board as unknown as Board,
    calls,
    /** What the board is animating now, or `null`. */
    current: () => waiting[0]?.name ?? null,
    /** Finishes the animation that is running. */
    finish: () => act(() => waiting.shift()?.done()),
  };
}

const seen: { current: { playback: TacticalPlayback; latest: Scene | null } | null } = { current: null };

function Harness({ board }: { board: Board }) {
  const game = useGame();
  const view = useTacticalView();
  const party = game?.view.party;
  const latest = useMemo<Scene | null>(
    () => (view === null || party === undefined ? null : { view, party, groups: undefined, referee: null }),
    [view, party],
  );
  const boardRef = useRef<Board | null>(board);
  const playback = useTacticalPlayback({ latest, boardRef });
  useEffect(() => {
    seen.current = { playback, latest };
  });
  return null;
}

function moved(id: string, path: [number, number][]) {
  return {
    visibility: 'player',
    code: 'tactical.combatant.moved',
    event_type: 'combatant_moved',
    combatant_id: id,
    path,
  };
}

/** The game one revision on, with the first monster a square closer, as a round's entry leaves it. */
function advance(game: GameState): GameState {
  const view = game.view.encounter?.tactical;
  if (!game.view.encounter || !view) throw new Error('The fixture has no battle on the grid.');
  return {
    ...game,
    revision: game.revision + 1,
    view: {
      ...game.view,
      encounter: {
        ...game.view.encounter,
        tactical: {
          ...view,
          combatants: view.combatants.map((combatant, index) =>
            index === view.combatants.length - 1
              ? { ...combatant, square: [combatant.square[0], combatant.square[1] + 1] as [number, number] }
              : combatant,
          ),
        },
      },
    },
  };
}

/** The game after the battle ends: exploring, with no battle on the grid. */
function ended(game: GameState): GameState {
  return {
    ...game,
    revision: game.revision + 1,
    mode: 'exploring',
    view: { ...game.view, encounter: null },
  } as unknown as GameState;
}

let nextSeq = 1000;
function entryAt(game: GameState, events: unknown[]) {
  return {
    kind: 'game',
    seq: ++nextSeq,
    ts: '2026-01-01T00:00:00Z',
    command_type: null,
    revision: game.revision,
    session_id: game.session_id,
    events,
    messages: [],
  };
}

function mount(board: Board) {
  const screen = renderWithTable(<Harness board={board} />, {
    snapshot: fixtureSnapshot('tactical-round', 'player'),
  });
  const game = screen.store.getState().game as GameState;
  const send = (entry: ReturnType<typeof entryAt>) =>
    act(() => screen.store.getState().receive({ type: 'feed', entry } as never));
  const receive = (next: GameState) => act(() => screen.store.getState().receiveGame(next));
  return { ...screen, game, send, receive };
}

const held = () => seen.current?.playback.scene !== seen.current?.latest;

beforeEach(() => {
  resetTacticalUi();
  useCombatStage.getState().reset();
  seen.current = null;
});

describe('tactical playback', () => {
  it('plays an entry that arrives before its game state, holding the old scene until it ends', async () => {
    const { board, finish, current } = gatedBoard();
    const { game, send, receive } = mount(board);
    const next = advance(game);
    const before = seen.current?.playback.scene;
    send(
      entryAt(next, [
        moved('monster-0001', [
          [16, 18],
          [16, 19],
        ]),
      ]),
    );
    await waitFor(() => expect(current()).toBe('walk'));
    expect(seen.current?.playback.playing).toBe(true);
    expect(useCombatStage.getState().playing).toBe(true);
    receive(next);
    expect(seen.current?.playback.scene).toBe(before);
    expect(held()).toBe(true);
    finish();
    await waitFor(() => expect(seen.current?.playback.playing).toBe(false));
    expect(held()).toBe(false);
    expect(useCombatStage.getState().playing).toBe(false);
  });

  it('plays an entry that arrives after its game state, as the sender gets it', async () => {
    const { board, finish, current } = gatedBoard();
    const { game, send, receive } = mount(board);
    const next = advance(game);
    const before = seen.current?.playback.scene;
    receive(next);
    expect(seen.current?.playback.scene).toBe(before);
    send(
      entryAt(next, [
        moved('monster-0001', [
          [16, 18],
          [16, 19],
        ]),
      ]),
    );
    await waitFor(() => expect(current()).toBe('walk'));
    expect(held()).toBe(true);
    finish();
    await waitFor(() => expect(held()).toBe(false));
  });

  it('lets go of the old scene after a short wait when no entry comes', async () => {
    const { board } = gatedBoard();
    const { game, receive } = mount(board);
    receive(advance(game));
    expect(held()).toBe(true);
    await waitFor(() => expect(held()).toBe(false), { timeout: HOLD_GRACE_MS + 1500 });
  });

  it('finishes everything at once on Skip, and plays the entries that come after it the same way', async () => {
    const { board, calls, current } = gatedBoard();
    const { game, send, receive } = mount(board);
    const first = advance(game);
    send(
      entryAt(first, [
        moved('monster-0001', [
          [16, 18],
          [16, 19],
        ]),
        moved('monster-0002', [
          [16, 19],
          [16, 20],
        ]),
      ]),
    );
    await waitFor(() => expect(current()).toBe('walk'));
    act(() => seen.current?.playback.skip());
    const second = advance(first);
    send(
      entryAt(second, [
        moved('monster-0001', [
          [16, 19],
          [16, 20],
        ]),
      ]),
    );
    receive(first);
    receive(second);
    await waitFor(() => expect(seen.current?.playback.playing).toBe(false));
    expect(calls).toEqual(['walk monster-0001', 'walk monster-0002', 'walk monster-0001']);
    expect(held()).toBe(false);
  });

  it('plays an entry that arrives while another plays, after it, and holds until both end', async () => {
    const { board, calls, finish, current } = gatedBoard();
    const { game, send, receive } = mount(board);
    const first = advance(game);
    const second = advance(first);
    send(
      entryAt(first, [
        moved('monster-0001', [
          [16, 18],
          [16, 19],
        ]),
      ]),
    );
    await waitFor(() => expect(current()).toBe('walk'));
    receive(first);
    send(
      entryAt(second, [
        moved('monster-0002', [
          [16, 19],
          [16, 20],
        ]),
      ]),
    );
    receive(second);
    finish();
    await waitFor(() => expect(calls).toEqual(['walk monster-0001', 'walk monster-0002']));
    expect(seen.current?.playback.playing).toBe(true);
    expect(held()).toBe(true);
    finish();
    await waitFor(() => expect(held()).toBe(false));
    expect(seen.current?.playback.playing).toBe(false);
  });

  it('replays nothing for the entries a late join finds in the feed', async () => {
    const { board, calls } = gatedBoard();
    mount(board);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls).toEqual([]);
    expect(seen.current?.playback.playing).toBe(false);
  });

  it('keeps the board on screen while the round that ends the battle plays, and after', async () => {
    const { board, finish, current } = gatedBoard();
    const { game, send, receive } = mount(board);
    const last = ended(game);
    const before = seen.current?.playback.scene;
    send(
      entryAt(last, [
        moved('monster-0001', [
          [16, 18],
          [16, 19],
        ]),
      ]),
    );
    await waitFor(() => expect(current()).toBe('walk'));
    receive(last);
    expect(seen.current?.latest).toBeNull();
    expect(seen.current?.playback.scene).toBe(before);
    finish();
    await waitFor(() => expect(seen.current?.playback.playing).toBe(false));
    expect(seen.current?.playback.scene).toBe(before);
  });

  it('says the monsters are acting from their first event to the next party turn, and reports each beat', async () => {
    const { board, finish, current } = gatedBoard();
    const { game, send } = mount(board);
    const next = advance(game);
    const acting = () => useTacticalUi.getState().monstersActing;
    send(
      entryAt(next, [
        moved('monster-0001', [
          [16, 18],
          [16, 19],
        ]),
        {
          visibility: 'player',
          code: '',
          event_type: 'damage_dealt',
          target_id: 'character-0001',
          amount: 1,
        },
        { visibility: 'player', code: '', event_type: 'tactical_turn', combatant_id: 'character-0001' },
        moved('character-0001', [
          [16, 24],
          [16, 23],
        ]),
      ]),
    );
    await waitFor(() => expect(current()).toBe('walk'));
    expect(acting()).toBe(true);
    const beat = useCombatStage.getState().beat;
    expect(beat).not.toBeNull();
    finish();
    await waitFor(() => expect(current()).toBe('flinch'));
    expect(acting()).toBe(true);
    expect(useCombatStage.getState().beat).not.toBe(beat);
    finish();
    await waitFor(() => expect(current()).toBe('walk'));
    expect(acting()).toBe(false);
    finish();
    await waitFor(() => expect(seen.current?.playback.playing).toBe(false));
    expect(acting()).toBe(false);
    expect(useCombatStage.getState().beat).toBeNull();
  });

  it("announces a confused member's turn and marks it on the screen until it ends", async () => {
    const { board, finish, current } = gatedBoard();
    const { game, send } = mount(board);
    const turn = (code: string) => ({
      visibility: 'player',
      code: `tactical.turn.${code}`,
      event_type: 'tactical_turn',
      combatant_id: 'character-0002',
    });
    const events = [
      turn('started'),
      moved('character-0002', [
        [16, 24],
        [16, 23],
      ]),
      turn('ended'),
      moved('monster-0001', [
        [16, 18],
        [16, 19],
      ]),
    ];
    send({ ...entryAt(advance(game), events), confused_turns: ['character-0002'] } as never);
    await waitFor(() => expect(current()).toBe('walk'));
    expect(useTacticalUi.getState().announcement?.text).toBe('Wren acts in confusion.');
    expect(useFrame.getState().confusedTurn?.id).toBe('character-0002');
    finish();
    await waitFor(() => expect(useTacticalUi.getState().monstersActing).toBe(true));
    expect(useFrame.getState().confusedTurn).toBeNull();
    finish();
    await waitFor(() => expect(seen.current?.playback.playing).toBe(false));
  });

  describe('a battle that opens with the monsters already acting', () => {
    const declare = fixtureSnapshot('tactical-declare', 'player');
    const game = declare.game as GameState;
    const feed = declare.feed.entries as FeedEntry[];
    const seq = (feed.at(-1)?.seq ?? 0) + 1;
    const square = (id: string) =>
      seen.current?.playback.scene?.view.combatants.find((combatant) => combatant.id === id)?.square;

    function mountWith(entries: FeedEntry[], board: Board) {
      const screen = renderWithTable(<Harness board={board} />, {
        snapshot: declare,
        data: { feed: entries },
      });
      const send = (entry: FeedEntry) =>
        act(() => screen.store.getState().receive({ type: 'feed', entry } as never));
      return { ...screen, send };
    }

    beforeEach(() => sessionStorage.clear());

    it('plays the free round once, from where the monsters stood, and then shows the scene after it', async () => {
      const { board, calls, finish, current } = gatedBoard();
      const entry = openingEntry(game, seq);
      mountWith([...feed, entry], board);
      expect(square('monster-0001')).toEqual([16, 12]);
      await waitFor(() => expect(current()).toBe('walk'));
      expect(calls).toEqual(['walk monster-0001']);
      expect(seen.current?.playback.opening).toBe(entry);
      finish();
      await waitFor(() => expect(current()).toBe('strike'));
      finish();
      await waitFor(() => expect(current()).toBe('flinch'));
      finish();
      await waitFor(() => expect(seen.current?.playback.playing).toBe(false));
      expect(held()).toBe(false);
      expect(square('monster-0001')).toEqual([16, 18]);
    });

    it('plays nothing on a reload of the tab that played it', async () => {
      const { board, calls } = gatedBoard();
      const entry = openingEntry(game, seq);
      markOpeningPlayed(entry);
      mountWith([...feed, entry], board);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(calls).toEqual([]);
      expect(held()).toBe(false);
      expect(seen.current?.playback.opening).toBeNull();
    });

    it('plays nothing once the battle has moved on, as for a person who joins in a later round', async () => {
      const { board, calls } = gatedBoard();
      const entry = openingEntry({ ...game, revision: game.revision - 1 }, seq);
      mountWith([...feed, entry], board);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(calls).toEqual([]);
      expect(held()).toBe(false);
    });

    it('goes back to where the monsters stood when the entry arrives after the game state that opened the battle', async () => {
      const { board, finish, current } = gatedBoard();
      const { send } = mountWith(feed, board);
      expect(square('monster-0001')).toEqual([16, 18]);
      send(openingEntry(game, seq));
      await waitFor(() => expect(current()).toBe('walk'));
      expect(held()).toBe(true);
      expect(square('monster-0001')).toEqual([16, 12]);
      for (const step of ['strike', 'flinch']) {
        finish();
        await waitFor(() => expect(current()).toBe(step));
      }
      finish();
      await waitFor(() => expect(held()).toBe(false));
    });
  });
});
