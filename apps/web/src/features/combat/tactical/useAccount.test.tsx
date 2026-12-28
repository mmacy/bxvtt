import type { GameEntry, GameEvent } from '@bxvtt/shared/protocol';
import { act } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { resetFrame, useFrame } from './frame';
import { resetTacticalUi, useTacticalUi } from './state';
import { ACCOUNT_GRACE_MS, useMonstersAccount } from './useAccount';
import { openingEntry } from './playbackOpening.fixtures';
import type { GameState } from '@bxvtt/shared/protocol';

const playingBox: { set: (playing: boolean) => void } = { set: () => {} };

function Probe({ opening = null }: { opening?: GameEntry | null }) {
  const [playing, set] = useState(false);
  useEffect(() => {
    playingBox.set = set;
  }, [set]);
  useMonstersAccount(playing, opening);
  return null;
}

const setPlaying = (playing: boolean) => playingBox.set(playing);

const events = [
  {
    event_type: 'tactical_turn',
    code: 'tactical.turn.started',
    combatant_id: 'monster-0001',
    visibility: 'player',
  },
  {
    event_type: 'attack_rolled',
    code: 'combat.attack.missed',
    attacker_id: 'monster-0001',
    defender_id: 'character-0001',
    visibility: 'player',
  },
] as unknown as GameEvent[];

function monstersEntry(seq: number, sessionId: string, revision: number): GameEntry {
  return {
    kind: 'game',
    seq,
    session_id: sessionId,
    revision,
    events,
    command_type: 'end_tactical_turn',
  } as unknown as GameEntry;
}

beforeEach(() => {
  resetTacticalUi();
  resetFrame();
  vi.useRealTimers();
});

describe('the monsters account', () => {
  it('appears when the playback of the monsters turns ends, and is announced', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    const { store } = renderWithTable(<Probe />, { snapshot });
    const game = store.getState().game;
    const seq = (store.getState().feed.at(-1)?.seq ?? 0) + 1;
    act(() => setPlaying(true));
    act(() => {
      store.getState().receive({
        type: 'feed',
        entry: monstersEntry(seq, game?.session_id ?? '', (game?.revision ?? 0) + 1),
      } as never);
    });
    expect(useFrame.getState().account).toBeNull();
    act(() => setPlaying(false));
    expect(useFrame.getState().account?.lines).toEqual(['Goblin 1 attacked and missed.']);
    expect(useTacticalUi.getState().announcement?.text).toBe('Goblin 1 attacked and missed.');
  });

  it('leaves a late move from range out of the account', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    const { store } = renderWithTable(<Probe />, { snapshot });
    const { game, feed } = store.getState();
    if (!game) throw new Error('Missing game');
    const entry = monstersEntry((feed.at(-1)?.seq ?? 0) + 1, game.session_id, game.revision);
    entry.mode_change = { from: 'battle', to: 'tactical' };
    entry.events = [
      ...events,
      {
        event_type: 'battlefield_set',
        code: 'tactical.field.open',
        visibility: 'player',
        width: 37,
        height: 25,
      } as GameEvent,
    ];
    act(() => setPlaying(true));
    act(() => store.getState().receive({ type: 'feed', entry }));
    act(() => setPlaying(false));
    expect(useFrame.getState().account).toBeNull();
  });

  it('is announced together with the turn that starts in the same moment', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    const { store } = renderWithTable(<Probe />, { snapshot });
    const game = store.getState().game;
    const seq = (store.getState().feed.at(-1)?.seq ?? 0) + 1;
    act(() => setPlaying(true));
    act(() => {
      store.getState().receive({
        type: 'feed',
        entry: monstersEntry(seq, game?.session_id ?? '', game?.revision ?? 0),
      } as never);
    });
    act(() => {
      useTacticalUi.getState().announce('Your turn: Wren.', false, game?.revision ?? 0);
      setPlaying(false);
    });
    expect(useTacticalUi.getState().announcement?.text).toBe(
      'Goblin 1 attacked and missed. Your turn: Wren.',
    );
  });

  it('appears after a short wait when no playback starts', () => {
    vi.useFakeTimers();
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    const { store } = renderWithTable(<Probe />, { snapshot });
    const game = store.getState().game;
    const seq = (store.getState().feed.at(-1)?.seq ?? 0) + 1;
    act(() => {
      store.getState().receive({
        type: 'feed',
        entry: monstersEntry(seq, game?.session_id ?? '', (game?.revision ?? 0) + 1),
      } as never);
    });
    expect(useFrame.getState().account).toBeNull();
    act(() => {
      vi.advanceTimersByTime(ACCOUNT_GRACE_MS + 10);
    });
    expect(useFrame.getState().account).not.toBeNull();
  });

  it('merges the entries that arrive before the first one shows into one account', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    const { store } = renderWithTable(<Probe />, { snapshot });
    const game = store.getState().game;
    const seq = (store.getState().feed.at(-1)?.seq ?? 0) + 1;
    act(() => setPlaying(true));
    act(() => {
      for (const [offset, hit] of [
        [0, true],
        [1, false],
      ] as const) {
        store.getState().receive({
          type: 'feed',
          entry: {
            ...monstersEntry(seq + offset, game?.session_id ?? '', (game?.revision ?? 0) + 1 + offset),
            events: events.map((event) =>
              event.event_type === 'attack_rolled'
                ? ({ ...event, code: hit ? 'combat.attack.hit' : 'combat.attack.missed' } as GameEvent)
                : event,
            ),
          },
        } as never);
      }
    });
    act(() => setPlaying(false));
    expect(useFrame.getState().account?.lines).toEqual(['Goblin 1 attacked twice and hit once.']);
  });

  it('stays when the round closes and closes when the next round opens', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    const { store } = renderWithTable(<Probe />, { snapshot });
    act(() => useFrame.getState().showAccount(['The goblins attacked twice and hit once.']));
    const move = (fields: { round: number; round_open: boolean }) => {
      const game = store.getState().game;
      const tactical = game?.view.encounter?.tactical;
      if (!game || !tactical) throw new Error('The fixture has no battle on the grid.');
      act(() =>
        store.getState().receiveGame({
          ...game,
          revision: game.revision + 1,
          view: { ...game.view, encounter: { ...game.view.encounter, tactical: { ...tactical, ...fields } } },
        } as never),
      );
    };
    const round = store.getState().game?.view.encounter?.tactical?.round ?? 1;
    move({ round, round_open: false });
    expect(useFrame.getState().account).not.toBeNull();
    move({ round: round + 1, round_open: true });
    expect(useFrame.getState().account).toBeNull();
  });

  it('shows the free round that opened the battle after its playback, saying first that the party was surprised', () => {
    const snapshot = fixtureSnapshot('tactical-declare', 'player');
    const game = snapshot.game as GameState;
    const entry = openingEntry(game, (snapshot.feed.entries.at(-1)?.seq ?? 0) + 1);
    renderWithTable(<Probe opening={entry} />, {
      snapshot,
      data: { feed: [...snapshot.feed.entries, entry] },
    });
    act(() => setPlaying(true));
    expect(useFrame.getState().account).toBeNull();
    act(() => setPlaying(false));
    expect(useFrame.getState().account?.lines).toEqual([
      "The party was surprised and couldn't act in the first round.",
      'Goblin 1 attacked and hit.',
      `${game.view.party[0]?.name ?? ''} lost 2 hit points.`,
    ]);
  });
});
