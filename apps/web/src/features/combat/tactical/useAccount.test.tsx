import type { GameEntry, GameEvent } from '@bxvtt/shared/protocol';
import { act } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { resetFrame, useFrame } from './frame';
import { resetTacticalUi, useTacticalUi } from './state';
import { ACCOUNT_GRACE_MS, useMonstersAccount } from './useAccount';

const playingBox: { set: (playing: boolean) => void } = { set: () => {} };

function Probe() {
  const [playing, set] = useState(false);
  useEffect(() => {
    playingBox.set = set;
  }, [set]);
  useMonstersAccount(playing);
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
    code: 'combat.attack.miss',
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
    expect(useFrame.getState().account?.lines).toEqual(['A monster attacked once and missed.']);
    expect(useTacticalUi.getState().announcement?.text).toBe('A monster attacked once and missed.');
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
});
