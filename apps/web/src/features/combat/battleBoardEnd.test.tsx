import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { BattleBoard } from './BattleBoard';
import { resetCombatMemory } from './memory';
import { resetCombatUi } from './state';

beforeEach(() => {
  resetCombatMemory();
  resetCombatUi();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the battle board at the end of a battle', () => {
  it('holds the height it had before the result arrived, and keeps Board options', () => {
    // The board is taller while it has its footer, as in the browser: the render that brings the battle's end
    // drops the footer, so the held height has to come from before it.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const height = this.querySelector('footer') ? 694 : 594;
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
    expect(board().querySelector('footer')).toBeNull();
    expect(board().style.minHeight).toBe('694px');
    expect(screen.getByRole('button', { name: 'Board options' })).toBeInTheDocument();
  });

  it("lets go of the ended battle's height when a pursuit turns back into a battle", () => {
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
