import type { MemberView } from '@bxvtt/shared/bxapi';
import { describe, expect, it } from 'vitest';
import type { Valuable } from './inventory';
import {
  currentBandIndex,
  grantOverloads,
  isOverloaded,
  membersOverloadedBySale,
  readLoad,
  type Holding,
} from './overload';

type Load = NonNullable<MemberView['encumbrance']>;

function member(name: string, load: Partial<Load> | null, rate = 60, conditions: string[] = []): MemberView {
  return {
    id: name.toLowerCase(),
    name,
    movement_rate_feet: rate,
    conditions,
    ...(load === null
      ? {}
      : {
          encumbrance: {
            mode: 'basic',
            carried_coins: 0,
            max_load_coins: 1600,
            movement_bands: [],
            carrying_treasure: false,
            ...load,
          },
        }),
  } as unknown as MemberView;
}

function valuable(id: string, valueGp: number, weightCoins: number | null, valueStated = true): Valuable {
  return { instanceId: id, kind: 'jewellery', name: id, valueGp, valueStated, weightCoins };
}

describe('isOverloaded', () => {
  it('reads a rate of 0 on a living member, and nothing else', () => {
    expect(isOverloaded(member('Flarg', null, 0))).toBe(true);
    expect(isOverloaded(member('Flarg', null, 30))).toBe(false);
    expect(isOverloaded(member('Flarg', null, 0, ['dead']))).toBe(false);
  });
});

describe('readLoad', () => {
  it('gives the figures the view states', () => {
    expect(readLoad(member('Flarg', { mode: 'basic', carried_coins: 49, carrying_treasure: true }))).toEqual({
      mode: 'basic',
      carried: 49,
      max: 1600,
      bands: [],
      carryingTreasure: true,
    });
  });

  it('gives nothing under no encumbrance, without a limit, or for a view that has no encumbrance', () => {
    expect(readLoad(member('Flarg', { mode: 'none', max_load_coins: null }))).toBeNull();
    expect(readLoad(member('Flarg', { mode: 'basic', max_load_coins: null }))).toBeNull();
    expect(readLoad(member('Flarg', null))).toBeNull();
  });
});

describe('currentBandIndex', () => {
  const bands = [
    { upToCoins: 400, feet: 120 },
    { upToCoins: 600, feet: 90 },
    { upToCoins: 800, feet: 60 },
    { upToCoins: 1600, feet: 30 },
  ];

  it('picks the first band whose limit is at least what the member carries', () => {
    expect(currentBandIndex(bands, 659)).toBe(2);
    expect(currentBandIndex(bands, 400)).toBe(0);
    expect(currentBandIndex(bands, 401)).toBe(1);
  });

  it('picks none when the member carries more than every band', () => {
    expect(currentBandIndex(bands, 1601)).toBeNull();
    expect(currentBandIndex([], 10)).toBeNull();
  });
});

describe('the warning before a sale', () => {
  const party = (carried: number, extra: Partial<Load> = {}) => [
    member('Flarg', { carried_coins: carried, ...extra }),
    member('Tinks', { carried_coins: 100 }),
  ];
  const holdings = (flarg: Valuable[], tinks: Valuable[] = []): Holding[] => [
    { id: 'flarg', valuables: flarg },
    { id: 'tinks', valuables: tinks },
  ];

  it('names a member whose sale takes them past the limit', () => {
    // 49 + (2,000 - 10) = 2,039, above 1,600.
    expect(membersOverloadedBySale(party(49), holdings([valuable('ring', 2000, 10)]), null)).toEqual([
      'Flarg',
    ]);
  });

  it('is silent when the sale leaves the member exactly at the limit, and warns one coin past it', () => {
    // 49 + (1,561 - 10) = 1,600, which is not above the limit.
    expect(membersOverloadedBySale(party(49), holdings([valuable('ring', 1561, 10)]), null)).toEqual([]);
    expect(membersOverloadedBySale(party(49), holdings([valuable('ring', 1562, 10)]), null)).toEqual([
      'Flarg',
    ]);
  });

  it('warns only about the member the sale overloads when the sale is split', () => {
    const both = holdings([valuable('ring', 2000, 10)], [valuable('pearl', 100, 1)]);
    expect(membersOverloadedBySale(party(49), both, null)).toEqual(['Flarg']);
    expect(membersOverloadedBySale(party(49), both, new Set(['pearl']))).toEqual([]);
    expect(membersOverloadedBySale(party(49), both, new Set(['ring']))).toEqual(['Flarg']);
  });

  it("never names a member who already can't move", () => {
    const stuck = [member('Flarg', { carried_coins: 1700 }, 0)];
    expect(membersOverloadedBySale(stuck, holdings([valuable('ring', 2000, 10)]), null)).toEqual([]);
  });

  it('reads the room the view states, which counts an identified bag of holding', () => {
    // A bag of holding lets Flarg carry the full 1,600 coins and still take 500 more.
    const bag = party(1600, { treasure_room_coins: 500 });
    expect(membersOverloadedBySale(bag, holdings([valuable('ring', 510, 10)]), null)).toEqual([]);
    expect(membersOverloadedBySale(bag, holdings([valuable('ring', 511, 10)]), null)).toEqual(['Flarg']);
  });

  it('never names a member who is dead', () => {
    const dead = [member('Flarg', { carried_coins: 49 }, 0, ['dead'])];
    expect(
      membersOverloadedBySale(dead, [{ id: 'flarg', valuables: [valuable('ring', 2000, 10)] }], null),
    ).toEqual([]);
  });

  it('is silent when a valuable has no weight or no value', () => {
    expect(membersOverloadedBySale(party(49), holdings([valuable('ring', 2000, null)]), null)).toEqual([]);
    expect(membersOverloadedBySale(party(49), holdings([valuable('ring', 0, 10, false)]), null)).toEqual([]);
  });

  it('is silent under no encumbrance and for a view that has none', () => {
    const sale = holdings([valuable('ring', 2000, 10)]);
    expect(membersOverloadedBySale(party(0, { mode: 'none', max_load_coins: null }), sale, null)).toEqual([]);
    expect(membersOverloadedBySale([member('Flarg', null)], sale, null)).toEqual([]);
  });

  it('is silent when a member has nothing in the set', () => {
    expect(membersOverloadedBySale(party(49), holdings([valuable('ring', 2000, 10)]), new Set())).toEqual([]);
  });
});

describe('granting coins', () => {
  it('warns when the coins take a member who can move past the limit', () => {
    const flarg = member('Flarg', { carried_coins: 1500 });
    expect(grantOverloads(flarg, { gp: 100 })).toBe(false);
    expect(grantOverloads(flarg, { gp: 100, sp: 1 })).toBe(true);
  });

  it("is silent for a member who already can't move, or under no encumbrance", () => {
    expect(grantOverloads(member('Flarg', { carried_coins: 1700 }, 0), { gp: 1 })).toBe(false);
    expect(grantOverloads(member('Flarg', null), { gp: 5000 })).toBe(false);
  });

  it('reads the room the view states, which counts an identified bag of holding', () => {
    const flarg = member('Flarg', { carried_coins: 1600, treasure_room_coins: 300 });
    expect(grantOverloads(flarg, { gp: 300 })).toBe(false);
    expect(grantOverloads(flarg, { gp: 300, cp: 1 })).toBe(true);
  });
});
