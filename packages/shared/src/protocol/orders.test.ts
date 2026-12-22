import { describe, expect, it } from 'vitest';
import type { PlayerView } from '../bxapi';
import { marchingMembers, membersOrderedBy, orderSeat, orderedBy } from './orders';

/** Wren and Odo are player characters, Hild works for Wren, Osk follows Odo, and the referee controls Mirel. */
function view(patch: Record<string, object> = {}, encounter: object | null = null): PlayerView {
  const members = [
    { id: 'wren', kind: 'player_character', controller_id: 'wren', retainer: null },
    { id: 'odo', kind: 'player_character', controller_id: 'odo', retainer: null },
    {
      id: 'hild',
      kind: 'retainer',
      controller_id: 'wren',
      retainer: { employer_id: 'wren', deserting: false },
    },
    { id: 'osk', kind: 'companion', controller_id: 'odo', retainer: null },
  ];
  return {
    party: members.map((member) => ({ ...member, ...patch[member.id] })),
    companions: [{ id: 'mirel' }],
    marching_order: ['wren', 'mirel', 'odo', 'osk', 'hild'],
    encounter,
  } as unknown as PlayerView;
}

const seats = [
  { member_id: 'wren', name: 'Wren', user_id: 'alice' },
  { member_id: 'odo', name: 'Odo', user_id: null },
];

describe('who orders a party member', () => {
  it('is the user in the seat of the member, the employer, or the controller', () => {
    expect(membersOrderedBy(view(), seats, 'alice')).toEqual(['wren', 'hild']);
    expect(orderSeat(view(), 'osk')).toBe('odo');
    // Nobody sits in Odo's seat, so the referee orders Odo and the companion who follows him.
    expect(orderedBy(view(), seats, 'osk')).toBeNull();
  });

  it("is the referee for a companion apart from the party and an ID the party doesn't have", () => {
    expect(orderSeat(view(), 'mirel')).toBeNull();
    expect(orderSeat(view(), 'nobody')).toBeNull();
  });

  it("is the employer's user for a deserter until the encounter ends", () => {
    const deserter = { hild: { controller_id: null, retainer: { employer_id: 'wren', deserting: true } } };
    expect(orderedBy(view(deserter, {}), seats, 'hild')).toBe('alice');
    expect(orderedBy(view(deserter), seats, 'hild')).toBeNull();
    // A retainer whom the referee took over isn't deserting, and only the referee orders them.
    const taken = { hild: { controller_id: null, retainer: { employer_id: 'wren', deserting: false } } };
    expect(orderSeat(view(taken, {}), 'hild')).toBeNull();
  });

  it('is the member for a view from before members had a kind', () => {
    const old = { hild: { kind: undefined, controller_id: undefined, retainer: undefined } };
    expect(orderSeat(view(old), 'hild')).toBe('hild');
  });
});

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
