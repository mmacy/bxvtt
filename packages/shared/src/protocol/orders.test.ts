import { describe, expect, it } from 'vitest';
import type { PlayerView } from '../bxapi';
import { marchingMembers, partyIsFull, turnsEndedTogether } from './orders';

/** Wren, Odo, Hild, and Osk are in the party, and the referee controls Mirel. */
function view(encounter: object | null = null): PlayerView {
  return {
    party: ['wren', 'odo', 'hild', 'osk'].map((id) => ({ id })),
    companions: [{ id: 'mirel' }],
    marching_order: ['wren', 'mirel', 'odo', 'osk', 'hild'],
    encounter,
  } as unknown as PlayerView;
}

describe('the whole party in marching order', () => {
  const ids = (from: PlayerView) =>
    marchingMembers(from).map((entry) => (entry.member ?? entry.companion).id);

  it("puts the referee's companions in their places", () => {
    expect(ids(view())).toEqual(['wren', 'mirel', 'odo', 'osk', 'hild']);
  });

  it('lists the party and then the companions when the view has no marching order', () => {
    expect(ids({ ...view(), marching_order: [] })).toEqual(['wren', 'odo', 'hild', 'osk', 'mirel']);
  });
});

describe('the turns that end together', () => {
  const combatant = (id: string, side = 'party', patch: object = {}) => ({
    id,
    side,
    able: true,
    turn_over: false,
    ...patch,
  });
  const played = (session_played: string[]) =>
    view({
      tactical: {
        session_played,
        side_acting: 'party',
        acting: ['wren'],
        combatants: [
          combatant('wren'),
          combatant('mirel'),
          combatant('odo', 'party', { turn_over: true }),
          combatant('hild', 'party', { able: false }),
          combatant('monster-0001', 'monsters'),
        ],
      },
    });
  const grid = played([]);

  it("leaves out a member whose turn the session plays when the whole party's run passes", () => {
    const rules = { tactical_side_turns: 'combatants' } as const;
    expect(turnsEndedTogether(grid, rules)).toEqual(['wren', 'mirel']);
    expect(turnsEndedTogether(played(['mirel']), rules)).toEqual(['wren']);
  });

  it('is the members who may act under any other rule', () => {
    expect(turnsEndedTogether(grid, { tactical_side_turns: 'phases' })).toEqual(['wren']);
  });
});

describe('a full party', () => {
  it('counts the companions, and is never full without a limit to compare', () => {
    expect(partyIsFull({ view: view(), max_party_size: 5 })).toBe(true);
    expect(partyIsFull({ view: view(), max_party_size: 6 })).toBe(false);
    expect(partyIsFull({ view: view(), max_party_size: null })).toBe(false);
  });

  it('counts each companion who is scheduled to join once, until they join', () => {
    const join = (character_ref: string) => ({ command_type: 'join_party' as const, character_ref });
    const game = (max_party_size: number, joined_characters: Record<string, string> = {}) => ({
      view: view(),
      max_party_size,
      referee: {
        held_commands: [
          join('clerk'),
          join('clerk'),
          { ...join('guard'), command_type: 'leave_party' as const },
        ],
        joined_characters,
      },
    });
    expect(partyIsFull(game(6))).toBe(true);
    expect(partyIsFull(game(7))).toBe(false);
    expect(partyIsFull(game(6), 'clerk')).toBe(false);
    expect(partyIsFull(game(6, { clerk: 'mirel' }))).toBe(false);
  });
});
