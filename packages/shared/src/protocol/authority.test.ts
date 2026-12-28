import { describe, expect, it } from 'vitest';
import type { PlayerView } from '../bxapi';
import {
  commandOrders,
  isOffered,
  membersOrderedBy,
  orderSeat,
  orderedBy,
  rulingOnCommand,
  type CatalogOrder,
  type OrdersQuestion,
} from './authority';

const WREN_GEM = 'valuable-0001';
const ODO_GEM = 'valuable-0002';

/** Wren and Odo are player characters, Hild works for Wren, Osk follows Odo, and the referee controls Mirel. */
function view(patch: Record<string, object> = {}, encounter: object | null = null): PlayerView {
  const carries = (instance_id: string) => ({ valuables: [{ instance_id }] });
  const members = [
    { id: 'wren', ordered_by: 'wren', retainer: null, inventory: carries(WREN_GEM) },
    { id: 'odo', ordered_by: 'odo', retainer: null, inventory: carries(ODO_GEM) },
    { id: 'hild', ordered_by: 'wren', retainer: { employer_id: 'wren', deserting: false } },
    { id: 'osk', ordered_by: 'odo', retainer: null },
  ];
  return {
    party: members.map((member) => ({ conditions: [], ...member, ...patch[member.id] })),
    companions: [{ id: 'mirel', ordered_by: null }],
    encounter,
  } as unknown as PlayerView;
}

const seats = [
  { member_id: 'wren', name: 'Wren', user_id: 'alice' },
  { member_id: 'odo', name: 'Odo', user_id: null },
];
/** The seats of a game with a friend. */
const both = [seats[0], { member_id: 'odo', name: 'Odo', user_id: 'bob' }].flatMap((seat) => seat ?? []);

describe('who orders a party member', () => {
  it('is the user in the seat that the game service names', () => {
    expect(membersOrderedBy(view(), seats, 'alice')).toEqual(['wren', 'hild']);
    expect(orderSeat(view(), 'osk')).toBe('odo');
    // Nobody sits in Odo's seat, so no player orders Odo or the companion who follows him.
    expect(orderedBy(view(), seats, 'osk')).toBeNull();
  });

  it("is nobody for a companion apart from the party and an ID the party doesn't have", () => {
    expect(orderSeat(view(), 'mirel')).toBeNull();
    expect(orderSeat(view(), 'nobody')).toBeNull();
  });

  it("is the employer's user for a deserter whom the game service gives nobody, until the encounter ends", () => {
    const deserter = { hild: { ordered_by: null, retainer: { employer_id: 'wren', deserting: true } } };
    expect(orderedBy(view(deserter, {}), seats, 'hild')).toBe('alice');
    expect(orderedBy(view(deserter), seats, 'hild')).toBeNull();
    // A retainer whom the referee took over isn't deserting, and only the referee orders them.
    const taken = { hild: { ordered_by: null, retainer: { employer_id: 'wren', deserting: false } } };
    expect(orderSeat(view(taken, {}), 'hild')).toBeNull();
  });
});

const entry = (
  command_type: string,
  order: CatalogOrder['order'],
  ...order_fields: string[]
): CatalogOrder => ({ command_type, kind: order === null ? 'referee' : 'play', order, order_fields });

describe('whose order a command is', () => {
  it('is what the catalog says, and a command that may name nobody is also the party’s', () => {
    expect(commandOrders(entry('sing', 'member', 'character_id'), false)).toMatchObject({
      class: 'member',
      member_field: 'character_id',
    });
    expect(commandOrders(entry('sing', 'varies', 'singer_id'), false)).toMatchObject({
      class: 'party',
      member_field: 'singer_id',
    });
    expect(commandOrders(entry('sing', 'party'), false)).toMatchObject({
      class: 'party',
      member_field: null,
    });
    expect(commandOrders(entry('sing', null), false)).toMatchObject({ class: 'referee', member_field: null });
  });

  it('is a referee’s when the entry doesn’t say in a way that bxvtt can read', () => {
    const play = (order: unknown, ...order_fields: string[]) =>
      ({ command_type: 'sing', kind: 'play', order, order_fields }) as CatalogOrder;
    const unreadable = [
      play('member'),
      play('member', 'character_ids[]'),
      play('member', 'character_id', 'partner_id'),
      play('varies'),
      play('varies', 'singers[].character_id'),
      play('party', 'character_id'),
      play(null, 'character_id'),
      play('table'),
      { ...play('party'), kind: 'host' } as unknown as CatalogOrder,
    ];
    for (const refereed of [true, false])
      for (const each of unreadable)
        expect(commandOrders(each, refereed), JSON.stringify(each)).toMatchObject({
          class: 'referee',
          member_field: null,
        });
  });

  it('leaves a command that may name nobody to the caller at a table with a referee', () => {
    expect(commandOrders(entry('sing', 'varies', 'singer_id'), true)).toEqual({
      class: 'party',
      member_field: null,
      helper_field: 'singer_id',
    });
  });
});

describe('who may send a command in a game with no referee', () => {
  const ruling = (
    catalog: CatalogOrder,
    command: Record<string, unknown>,
    patch: Partial<OrdersQuestion> = {},
  ) => {
    const question: OrdersQuestion = {
      view: view(),
      seats: both,
      waiting: [],
      userId: 'alice',
      steppedAway: false,
      isAway: () => false,
      waitedLong: () => false,
      ...patch,
    };
    return rulingOnCommand(question, catalog, command);
  };
  const played = (memberId: string) => ({
    ruling: { allowed: false, because: 'played', playerId: 'bob' },
    memberId,
  });
  const bobAway = { isAway: (userId: string) => userId === 'bob' };

  it('is the person who orders every member that carries what a sale names', () => {
    const sale = entry('sell_treasure', 'varies', 'item_ids[]');
    const sell = (item_ids: string[], patch?: Partial<OrdersQuestion>) => ruling(sale, { item_ids }, patch);
    expect(sell([WREN_GEM]).ruling).toEqual({ allowed: true, standsInFor: null });
    expect(sell([WREN_GEM, ODO_GEM])).toEqual(played('odo'));
    expect(sell([ODO_GEM], bobAway).ruling).toEqual({ allowed: true, standsInFor: 'bob' });
    // A sale for two players is in nobody's place.
    expect(sell([WREN_GEM, ODO_GEM], bobAway).ruling).toEqual({ allowed: true, standsInFor: null });
    // Nobody carries it, so the game service refuses it.
    expect(sell(['valuable-0099']).ruling.allowed).toBe(true);
  });

  it('is the person who orders a companion now, and never who would take them', () => {
    const take = entry('take_control', 'member', 'character_id');
    expect(ruling(take, { member_id: 'osk', character_id: 'wren' })).toEqual(played('osk'));
    // Taking a companion outlasts an absence, so nobody does it for a player who is away.
    expect(ruling(take, { member_id: 'osk', character_id: 'wren' }, bobAway)).toEqual(played('osk'));
  });

  it('is never a stand-in for leaving a member behind, which lasts', () => {
    const leave = entry('leave_behind', 'member', 'character_id');
    expect(ruling(leave, { character_id: 'odo' }, bobAway)).toEqual(played('odo'));
    expect(
      ruling(entry('drop_items', 'member', 'character_id'), { character_id: 'odo' }, bobAway).ruling,
    ).toEqual({
      allowed: true,
      standsInFor: 'bob',
    });
  });

  it('is anyone who is here for a new character, and nobody but a referee at a table with one', () => {
    const roll = entry('roll_recruit', 'party');
    expect(ruling(roll, {}, { userId: 'cass' }).ruling.allowed).toBe(true);
    expect(ruling(entry('seek_retainers', 'party'), {}, { userId: 'cass' }).ruling.allowed).toBe(false);
    expect(ruling(roll, {}, { userId: 'cass', steppedAway: true }).ruling).toEqual({
      allowed: false,
      because: 'stepped_away',
    });
    for (const command of [roll, entry('leave_behind', 'member', 'character_id')]) {
      expect(commandOrders(command, true).class).toBe('referee');
      expect(commandOrders(command, false).class).not.toBe('referee');
    }
  });

  it('is the person who played a character who waits in town, for their return', () => {
    const rejoin = entry('rejoin', 'party');
    const una = { member_id: 'una', name: 'Una', user_id: 'bob' };
    const back = (userId: string, patch: Partial<OrdersQuestion> = {}) =>
      ruling(rejoin, { character_id: 'una' }, { userId, waiting: [una], ...patch });
    expect(back('bob').ruling.allowed).toBe(true);
    expect(back('bob', { seats, steppedAway: true }).ruling.allowed).toBe(true);
    expect(back('alice')).toEqual(played('una'));
    // The return lasts, so nobody stands in for a player who is away.
    expect(back('alice', bobAway)).toEqual(played('una'));
    // Nobody plays her once Bob has left the game.
    const empty = { waiting: [{ ...una, user_id: null }] };
    expect(back('cass', empty).ruling.allowed).toBe(true);
    expect(back('cass', { ...empty, steppedAway: true }).ruling).toEqual({
      allowed: false,
      because: 'stepped_away',
    });
  });

  it('is anyone who is here for the end of a game whose party has fallen', () => {
    const leave = entry('leave_adventure', 'party');
    const nobodyLives = view({
      wren: { conditions: ['dead'] },
      odo: { conditions: ['dead'] },
      hild: { conditions: ['dead'] },
      osk: { conditions: ['dead'] },
    });
    expect(ruling(leave, {}, { userId: 'cass', view: nobodyLives }).ruling.allowed).toBe(true);
    expect(ruling(leave, {}, { steppedAway: true }).ruling.allowed).toBe(false);
    expect(commandOrders(leave, true).class).toBe('referee');
    expect([true, false].map((party_fallen) => isOffered('leave_adventure', { party_fallen }))).toEqual([
      true,
      false,
    ]);
    expect(isOffered('carry_on', { party_fallen: true })).toBe(false);
  });

  it('is anyone who acts for the party, or the patient’s player, at the temple', () => {
    const heal = entry('purchase_healing', 'party');
    expect(ruling(heal, { character_id: 'odo' }).ruling.allowed).toBe(true);
    const dead = { view: view({ wren: { conditions: ['dead'] }, hild: { ordered_by: 'odo' } }) };
    expect(ruling(heal, { character_id: 'wren' }, dead).ruling.allowed).toBe(true);
    expect(ruling(heal, { character_id: 'odo' }, dead)).toEqual(played('odo'));
  });

  it('is anyone here for a member whom the game service gives nobody', () => {
    const drop = entry('drop_items', 'member', 'character_id');
    const alone = { view: view({ hild: { ordered_by: null } }), userId: 'cass' };
    expect(ruling(drop, { character_id: 'hild' }, alone).ruling.allowed).toBe(true);
    expect(ruling(drop, { character_id: 'odo' }, alone)).toEqual(played('odo'));
  });
});
