import type { TacticalState } from '@bxvtt/shared/protocol';
import { act, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { FRIENDS_GUARD_MS, guardToStore, nothingToDeclare, useAutoRound } from './autoRound';

const WREN = 'character-0002';

/** A declare step of the fixture in which Wren can guard against a gaze, and nobody has anything else to declare. */
function step(guard?: 'avert' | 'mirror'): TacticalState {
  const state = fixtureSnapshot('tactical-declare', 'player').tactical;
  if (!state?.options) throw new Error('The fixture has no declare step.');
  return {
    ...state,
    declarations: {},
    previous:
      guard === undefined
        ? {}
        : ({ [WREN]: { character_id: WREN, gaze_defense: guard } } as unknown as TacticalState['previous']),
    options: {
      ...state.options,
      members: state.options.members.map((member) => ({
        ...member,
        spells: [],
        scrolls: [],
        slow_weapons: [],
        moves: [],
        gaze_defenses: member.character_id === WREN ? ['avert', 'mirror'] : [],
      })) as never,
    },
  };
}

describe('guardToStore', () => {
  it("keeps up the last round's guard", () => {
    expect(guardToStore(step('avert'), [WREN], {})).toEqual({
      memberId: WREN,
      body: { gaze_defense: 'avert' },
    });
  });

  it('lets the choice of the turn panel win, and takes a guard back', () => {
    expect(guardToStore(step('avert'), [WREN], { [WREN]: 'mirror' })?.body).toEqual({
      gaze_defense: 'mirror',
    });
    const stored = {
      ...step('avert'),
      declarations: { [WREN]: { character_id: WREN, gaze_defense: 'avert' } } as never,
    };
    expect(guardToStore(stored, [WREN], {})).toBeNull();
    expect(guardToStore(stored, [WREN], { [WREN]: null })).toEqual({ memberId: WREN, body: {} });
  });

  it("leaves a friend's member and an open round alone", () => {
    expect(guardToStore(step('avert'), [], {})).toBeNull();
    expect(guardToStore({ ...step('avert'), round_open: true }, [WREN], {})).toBeNull();
  });

  it('stores no guard that the battle no longer offers', () => {
    const state = step('avert');
    const members = state.options?.members.map((member) => ({ ...member, gaze_defenses: [] })) ?? [];
    expect(
      guardToStore(
        { ...state, options: state.options === null ? null : { ...state.options, members } },
        [WREN],
        {},
      ),
    ).toBeNull();
  });
});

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
  function mount(away: boolean) {
    const snapshot = fixtureSnapshot('tactical-declare', 'player');
    const { table, user } = snapshot;
    if (!table || !user) throw new Error('The fixture has no table.');
    table.kind = 'no_referee';
    table.settings.party_control = 'anyone';
    snapshot.tactical = { ...step('avert'), refusals: [] };
    const api = createFakeApi();
    api.declareTactical.mockResolvedValue(snapshot.tactical);
    api.openTacticalRound.mockRejectedValue(new Error('stop here'));
    const Auto = () => {
      useAutoRound();
      return null;
    };
    const { store } = renderWithTable(createElement(Auto), { snapshot, api });
    if (away)
      act(() =>
        store.setState({
          away: [{ user_id: user.id, since: '2026-12-23T08:00:00Z', stepped_away: false }],
        }),
      );
    return api;
  }

  it("keeps up the reader's guard while they are here", async () => {
    const api = mount(false);
    await waitFor(() => expect(api.declareTactical).toHaveBeenCalled());
  });

  it('sends nothing from the browser of someone who is away, which would bring them back', async () => {
    vi.useFakeTimers();
    try {
      const api = mount(true);
      api.declareTactical.mockClear();
      await act(() => vi.advanceTimersByTimeAsync(3 * FRIENDS_GUARD_MS));
      expect(api.declareTactical).not.toHaveBeenCalled();
      expect(api.openTacticalRound).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
