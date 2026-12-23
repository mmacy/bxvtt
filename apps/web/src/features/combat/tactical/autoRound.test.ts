import type { TacticalState } from '@bxvtt/shared/protocol';
import { describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { guardToStore, nothingToDeclare } from './autoRound';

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
