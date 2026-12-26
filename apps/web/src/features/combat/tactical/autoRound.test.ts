import type { TacticalState } from '@bxvtt/shared/protocol';
import { act, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { FRIENDS_GUARD_MS, guardToStore, NEXT_STARTER_MS, nothingToDeclare, useAutoRound } from './autoRound';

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
  /** A server that stores every guard. */
  const storing = () => {
    const api = createFakeApi();
    api.declareTactical.mockResolvedValue({ ...step('avert'), refusals: [] });
    return api;
  };

  /** A game with no referee whose round has nothing to declare, with the reader away or here. */
  function mount(away: boolean, friend?: 'online' | 'away' | 'gone', api = storing()) {
    const snapshot = fixtureSnapshot('tactical-declare', 'player');
    const { table, user } = snapshot;
    if (!table || !user) throw new Error('The fixture has no table.');
    table.kind = 'no_referee';
    table.settings.party_control = 'anyone';
    snapshot.tactical = { ...step('avert'), refusals: [] };
    // A friend who joined first, with a character of their own.
    const FRIEND = 'user-friend';
    if (friend !== undefined) {
      const mine = table.members.find((member) => member.user_id === user.id);
      const seat = snapshot.game?.seats.find((each) => each.user_id !== user.id);
      if (!mine || !seat) throw new Error('The fixture has no member or seat to copy.');
      table.members = [{ ...mine, user_id: FRIEND, name: 'Friend' }, mine];
      seat.user_id = FRIEND;
      snapshot.tactical = { ...step(), refusals: [] };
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
    if (friend !== undefined)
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
      await act(() => vi.advanceTimersByTimeAsync(FRIENDS_GUARD_MS + NEXT_STARTER_MS - 50));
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
      await act(() => vi.advanceTimersByTimeAsync(FRIENDS_GUARD_MS + 50));
      expect(api.openTacticalRound).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('for a friend who is away', () => {
    const FRIEND = 'user-friend';
    const THIRD = 'user-third';

    /** What the reader's browser stores for Wren, whose player is away while a third person is here. */
    async function stored(holder: string | null, declared?: 'mirror') {
      const snapshot = fixtureSnapshot('tactical-declare', 'player');
      const { table, user, game } = snapshot;
      const mine = table?.members.find((member) => member.user_id === user.id);
      const seat = game?.seats.find((each) => each.member_id === WREN);
      if (!table || !mine || !seat) throw new Error('The fixture has no member or seat.');
      table.kind = 'no_referee';
      table.members = [mine, ...[FRIEND, THIRD].map((id) => ({ ...mine, user_id: id, name: id }))];
      seat.user_id = FRIEND;
      const wrens = { character_id: WREN, gaze_defense: declared };
      snapshot.tactical = {
        ...step('avert'),
        refusals: [],
        declarations: (declared === undefined ? {} : { [WREN]: wrens }) as never,
      };
      const api = storing();
      const activity = { kind: 'orders', character_ids: [WREN] };
      renderWithTable(
        createElement(() => String(useAutoRound())),
        {
          snapshot,
          api,
          data: {
            online: [user.id, THIRD],
            away: [{ user_id: FRIEND, since: '2026-12-23T08:00:00Z', stepped_away: true }],
            activities:
              holder === null ? [] : [{ user_id: holder === 'reader' ? user.id : holder, activity } as never],
          },
        },
      );
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      return api.declareTactical.mock.calls.map((call) => call[1]);
    }

    it('keeps up the guard while nobody has their orders, and otherwise only for the person who does', async () => {
      expect(await stored(null)).toEqual([WREN]);
      expect(await stored('reader')).toEqual([WREN]);
      expect(await stored(THIRD)).toEqual([]);
    });

    it('leaves the guard that someone else chose for them', async () => {
      expect(await stored(THIRD, 'mirror')).toEqual([]);
      expect(await stored(null, 'mirror')).toEqual([]);
    });
  });

  it('leaves the start to a person when a guard could not be stored', async () => {
    const api = createFakeApi();
    api.declareTactical.mockRejectedValue(new Error('down'));
    mount(false, undefined, api);
    expect(await screen.findByText('waits for a person')).toBeInTheDocument();
    expect(api.openTacticalRound).not.toHaveBeenCalled();
  });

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
