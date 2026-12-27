import type { TacticalState } from '@bxvtt/shared/protocol';
import { act, screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { NEXT_STARTER_MS, nothingToDeclare, useAutoRound } from './autoRound';

const WREN = 'character-0002';

/**
 * A declare step of the fixture in which Wren can guard against a gaze, as they did last round, and nobody has anything
 * else to declare.
 */
function step(): TacticalState {
  const state = fixtureSnapshot('tactical-declare', 'player').tactical;
  if (!state?.options) throw new Error('The fixture has no declare step.');
  return {
    ...state,
    declarations: {},
    previous: { [WREN]: { character_id: WREN, reversed: false, gaze_defense: 'avert_eyes' } },
    options: {
      ...state.options,
      members: state.options.members.map((member) => ({
        ...member,
        spells: [],
        scrolls: [],
        slow_weapons: [],
        moves: [],
        gaze_defenses: member.character_id === WREN ? ['avert_eyes', 'mirror'] : [],
      })),
    },
  };
}

describe('nothingToDeclare', () => {
  it('is true with only a guard on offer, because a guard has its own control', () => {
    expect(nothingToDeclare(step())).toBe(true);
  });
  it('is false with a spell, a slow weapon, or a move to declare', () => {
    const state = step();
    const members = state.options?.members.map((member) => ({ ...member, slow_weapons: ['item-0001'] }));
    const options = { ...state.options, members } as unknown as TacticalState['options'];
    expect(nothingToDeclare({ ...state, options })).toBe(false);
  });
  it('is false while the choices are missing', () => {
    expect(nothingToDeclare({ ...step(), options: null })).toBe(false);
  });
});

describe('useAutoRound', () => {
  /** A game with no referee whose round has nothing to declare, with the reader away or here. */
  function mount(away: boolean, friend: 'online' | 'away' | 'gone' | 'none' = 'none') {
    const api = createFakeApi();
    const snapshot = fixtureSnapshot('tactical-declare', 'player');
    const { table, user } = snapshot;
    if (!table || !user) throw new Error('The fixture has no table.');
    table.kind = 'no_referee';
    table.settings.party_control = 'anyone';
    snapshot.tactical = { ...step(), refusals: [] };
    // A friend who joined first, with a character of their own.
    const FRIEND = 'user-friend';
    if (friend === 'none') table.members = table.members.filter((member) => member.user_id === user.id);
    else {
      const mine = table.members.find((member) => member.user_id === user.id);
      const seat = snapshot.game?.seats.find((each) => each.user_id !== user.id);
      if (!mine || !seat) throw new Error('The fixture has no member or seat to copy.');
      table.members = [{ ...mine, user_id: FRIEND, name: 'Friend' }, mine];
      seat.user_id = FRIEND;
    }
    api.openTacticalRound.mockRejectedValue(new Error('stop here'));
    const Auto = () => (useAutoRound() ? 'starts by itself' : 'waits for a person');
    const { store } = renderWithTable(createElement(Auto), { snapshot, api });
    if (away)
      act(() =>
        store.setState({
          away: [{ user_id: user.id, since: '2026-12-23T08:00:00Z', stepped_away: false }],
        }),
      );
    if (friend !== 'none')
      act(() =>
        store.setState({
          online: friend === 'gone' ? [user.id] : [FRIEND, user.id],
          away:
            friend === 'away'
              ? [{ user_id: FRIEND, since: '2026-12-23T08:00:00Z', stepped_away: false }]
              : [],
        }),
      );
    return api;
  }

  it('leaves the start to the friend who joined first, and starts it when that takes too long', async () => {
    vi.useFakeTimers();
    try {
      const api = mount(false, 'online');
      await act(() => vi.advanceTimersByTimeAsync(NEXT_STARTER_MS - 50));
      expect(api.openTacticalRound).not.toHaveBeenCalled();
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(api.openTacticalRound).toHaveBeenCalledTimes(1);
      expect(api.openTacticalRound.mock.calls[0]?.[2]).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['away', 'gone'] as const)('starts in its place when that friend is %s', async (friend) => {
    vi.useFakeTimers();
    try {
      const api = mount(false, friend);
      await act(() => vi.advanceTimersByTimeAsync(50));
      expect(api.openTacticalRound).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('declares nothing, because the server keeps each guard, and starts a game of one at once', async () => {
    vi.useFakeTimers();
    try {
      const api = mount(false, 'none');
      await act(() => vi.advanceTimersByTimeAsync(10));
      expect(api.openTacticalRound).toHaveBeenCalledTimes(1);
      expect(api.declareTactical).not.toHaveBeenCalled();
      expect(api.chooseGuard).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves the start to a person after a start that failed', async () => {
    mount(false, 'none');
    expect(await screen.findByText('waits for a person')).toBeInTheDocument();
  });

  it('starts nothing from the browser of someone who is away', async () => {
    vi.useFakeTimers();
    try {
      const api = mount(true);
      await act(() => vi.advanceTimersByTimeAsync(3 * NEXT_STARTER_MS));
      expect(api.openTacticalRound).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
