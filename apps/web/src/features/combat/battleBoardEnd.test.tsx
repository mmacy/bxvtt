import { act, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { BattleBoard } from './BattleBoard';
import { resetCombatMemory } from './memory';
import { resetCombatUi } from './state';

beforeEach(() => {
  resetCombatMemory();
  resetCombatUi();
});

describe('the battle board at the end of a battle', () => {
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
