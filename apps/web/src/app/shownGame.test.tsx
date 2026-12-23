import type { GameEntry, GameState } from '@bxvtt/shared/protocol';
import { act, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useCombatStage } from './combatStage';
import { useShownGame } from './shownGame';
import { useStoryHold } from './storyHold';
import { fixtureSnapshot } from './testing/fixtures';
import { renderWithTable } from './testing/renderWithTable';

function Hp() {
  const { view, behind } = useShownGame();
  return (
    <output data-testid="hp">
      {view?.party[0]?.current_hp} {behind ? 'behind' : 'live'}
    </output>
  );
}

beforeEach(() => {
  useCombatStage.getState().reset();
  useStoryHold.setState({ hold: null, spoken: new Set() });
});

describe('useShownGame', () => {
  it('keeps the hit points from before a round until the board reaches them', () => {
    const snapshot = fixtureSnapshot('battle', 'player');
    const seq = snapshot.feed.entries.at(-1)?.seq ?? 0;
    // The board on screen has played everything so far, and plays what comes.
    useStoryHold.getState().setHold({ plays: () => true, done: seq, partial: null });
    const { store } = renderWithTable(<Hp />, { snapshot });
    const game = snapshot.game as GameState;
    const [first] = game.view.party;
    if (first === undefined) throw new Error('The fixture has no party.');
    const before = `${first.current_hp}`;
    const shown = () => screen.getByTestId('hp').textContent;
    expect(shown()).toBe(`${before} live`);

    // The entry and the game arrive before the first beat plays.
    const entry = {
      kind: 'game',
      seq: seq + 1,
      created_at: '2026-11-22T05:20:00Z',
      user_id: null,
      visibility: 'everyone',
      to: [],
      command_type: 'resolve_battle_round',
      revision: game.revision + 1,
      session_id: game.session_id,
      messages: [],
      events: [],
    } as unknown as GameEntry;
    act(() => {
      store.getState().receive({ type: 'feed', entry });
      const party = game.view.party.map((member) => ({ ...member, current_hp: 0 }));
      store.getState().receive({
        type: 'game',
        game: { ...game, revision: game.revision + 1, view: { ...game.view, party } },
      });
    });
    expect(shown()).toBe(`${before} behind`);

    // The board publishes the beat, and then the round is over.
    act(() => {
      useCombatStage.getState().setPlaying(true);
      useCombatStage
        .getState()
        .setMemberStates({ [first.id]: { hp: 1, maxHp: first.max_hp, conditions: [], dead: false } });
    });
    expect(shown()).toBe('1 behind');
    act(() => {
      useCombatStage.getState().setPlaying(false);
      useStoryHold.getState().setHold({ plays: () => true, done: seq + 1, partial: null });
    });
    expect(shown()).toBe('0 live');
  });
});
