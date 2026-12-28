import type { FeedEntry, GameState } from '@bxvtt/shared/protocol';
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCombatStage, useGameMode } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { BattleBoard, DECLARATIONS_WAIT_MS } from './BattleBoard';
import { EncounterEndAnnouncer } from './encounterEnd';
import { resetCombatMemory } from './memory';
import { resetCombatUi, useCombatUi } from './state';

beforeEach(() => {
  resetCombatMemory();
  resetCombatUi();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the battle board at the end of a battle', () => {
  it('has no footer once the battle has ended, so nothing offers another round', () => {
    const { store } = renderWithTable(<BattleBoard />, { snapshot: fixtureSnapshot('battle', 'player') });
    const game = store.getState().game;
    if (!game) throw new Error('The fixture has no game.');
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
    act(() =>
      store.setState({
        game: {
          ...game,
          revision: game.revision + 1,
          mode: 'exploring',
          view: { ...game.view, encounter: null },
        },
      }),
    );
    expect(screen.getByRole('region', { name: /^Battle, round/ })).toBeInTheDocument();
    expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
  });

  it('holds the height a collapsed board had before the result arrived, and keeps Board options', () => {
    act(() => useCombatUi.getState().setCollapsed(true));
    // The bar is taller while the battle goes on, so the held height has to come from before the end arrives.
    let height = 694;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => {
      return {
        height,
        width: 760,
        top: 0,
        left: 0,
        right: 760,
        bottom: height,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };
    });
    const { store } = renderWithTable(<BattleBoard />, { snapshot: fixtureSnapshot('battle', 'player') });
    const game = store.getState().game;
    const encounter = game?.view.encounter;
    if (!game || !encounter) throw new Error('The fixture has no battle.');
    const board = () => screen.getByRole('region', { name: /^Battle, round/ });
    expect(screen.getByRole('button', { name: 'Board options' })).toBeInTheDocument();

    height = 594;
    act(() =>
      store.setState({
        game: {
          ...game,
          mode: 'exploring',
          revision: game.revision + 1,
          view: { ...game.view, encounter: null },
        },
      }),
    );
    expect(board().style.minHeight).toBe('694px');
    expect(screen.getByRole('button', { name: 'Board options' })).toBeInTheDocument();

    // The phone rotates: the board lays out anew at the new width and holds that height instead.
    act(() => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: window.innerWidth + 200 });
      window.dispatchEvent(new Event('resize'));
    });
    expect(board().style.minHeight).toBe('594px');
  });

  it("lets go of the ended battle's height when a pursuit turns back into a battle", () => {
    act(() => useCombatUi.getState().setCollapsed(true));
    const { store } = renderWithTable(<BattleBoard />, { snapshot: fixtureSnapshot('battle', 'player') });
    const game = store.getState().game;
    const encounter = game?.view.encounter;
    if (!game || !encounter) throw new Error('The fixture has no battle.');
    const board = () => screen.getByRole('region', { name: /^Battle, round/ });

    // The party flees and the monsters pursue: the board holds its height while the round plays.
    act(() =>
      store.setState({
        game: {
          ...game,
          mode: 'encounter',
          revision: game.revision + 1,
          view: { ...game.view, encounter: { ...encounter, in_battle: false } },
        },
      }),
    );
    expect(board().style.minHeight).not.toBe('');

    // The party turns and fights before the board went away: the new battle is live, at its own height.
    act(() => store.setState({ game: { ...game, revision: game.revision + 2 } }));
    expect(board().style.minHeight).toBe('');
  });
});

describe('the battle board when a round arrives', () => {
  afterEach(() => vi.useRealTimers());

  it("plays the round after a short wait when the next round's declarations never come", () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const snapshot = fixtureSnapshot('battle', 'player');
    const { store } = renderWithTable(<BattleBoard />, { snapshot });
    const game = store.getState().game;
    if (!game) throw new Error('The fixture has no game.');
    const entry: FeedEntry = {
      seq: (snapshot.feed.entries.at(-1)?.seq ?? 0) + 1,
      created_at: '2026-11-28T05:20:00Z',
      user_id: null,
      visibility: 'everyone',
      to: [],
      kind: 'game',
      command_type: 'resolve_battle_round',
      revision: game.revision + 1,
      session_id: game.session_id,
      messages: [],
      events: [
        { event_type: 'battle_round', code: 'battle.round.started', visibility: 'player', round: 1 },
      ] as never,
    };
    // The feed entry and the game state arrive, and the declarations' push is lost.
    act(() => {
      store.getState().receive({ type: 'feed', entry });
      store.getState().receive({ type: 'game', game: { ...game, revision: entry.revision } });
    });
    expect(useCombatUi.getState().playing).toBe(false);
    act(() => vi.advanceTimersByTime(DECLARATIONS_WAIT_MS));
    expect(useCombatUi.getState().playing).toBe(true);
  });
});

describe('the battle board when the encounter ends', () => {
  function Host() {
    const mode = useGameMode();
    return (
      <main tabIndex={-1}>
        {mode === 'battle' && <BattleBoard />}
        <EncounterEndAnnouncer />
      </main>
    );
  }

  /** A game entry with these events. */
  function entry(game: GameState, seq: number, revision: number, events: Array<Record<string, unknown>>) {
    return {
      seq,
      created_at: '2026-12-13T18:46:00Z',
      user_id: null,
      visibility: 'everyone',
      to: [],
      kind: 'game',
      command_type: 'end_encounter',
      revision,
      session_id: game.session_id,
      events: events.map((event) => ({ code: 'test', visibility: 'player', ...event })),
      messages: [],
    } as unknown as FeedEntry;
  }

  /**
   * Ends the battle with the monsters leaving, after `history` entries, with focus on the board when asked. The game goes
   * on in `mode`.
   */
  function breakOff(history: Array<Array<Record<string, unknown>>>, focusBoard: boolean, mode = 'exploring') {
    useCombatStage.getState().closeAftermath();
    const snapshot = fixtureSnapshot('battle', 'player');
    const game = snapshot.game as GameState;
    let seq = snapshot.feed.entries.at(-1)?.seq ?? 0;
    for (const events of history) {
      seq += 1;
      snapshot.feed.entries.push(entry(game, seq, game.revision, events));
    }
    const { store } = renderWithTable(<Host />, { snapshot });
    const board = screen.getByRole('region', { name: /^Battle, round/ });
    if (focusBoard) {
      board.tabIndex = -1;
      board.focus();
    }
    const revision = game.revision + 1;
    act(() => {
      store.getState().receive({
        type: 'feed',
        entry: entry(game, seq + 1, revision, [
          { event_type: 'battle_ended', code: 'battle.ended.fled' },
          { event_type: 'encounter_ended', outcome: 'departed' },
        ]),
      });
      store.getState().receiveGame({
        ...game,
        mode,
        revision,
        view: { ...game.view, encounter: null },
      });
    });
  }

  const region = () => document.querySelector('[aria-live="polite"]');

  it('closes with no summary when the referee breaks the battle off before a round resolves', async () => {
    breakOff([], true);
    expect(screen.queryByRole('region', { name: /^Battle, round/ })).toBeNull();
    expect(useCombatStage.getState().aftermath).toBeNull();
    expect(region()?.textContent).toMatch(/^The party and .+ part ways\.$/);
    await waitFor(() => expect(document.activeElement?.tagName).toBe('MAIN'));
  });

  it.each(['exploring', 'traveling'])('shows the summary once a round has resolved, in %s', (mode) => {
    breakOff([[{ event_type: 'battle_round', round: 1 }]], false, mode);
    expect(useCombatStage.getState().aftermath).not.toBeNull();
    expect(region()?.textContent).toBe('');
    act(() => useCombatStage.getState().closeAftermath());
  });
});
