import type {
  TacticalAttackOption,
  TacticalExitOption,
  TacticalMagicOption,
  TacticalMoveOption,
  TacticalTurnPreview,
} from '@bxvtt/shared/bxapi';
import { describe, expect, it } from 'vitest';
import {
  asPhase,
  beyond,
  attackVerb,
  doorways,
  exitEnds,
  exitEdge,
  exitSide,
  hasWork,
  leftBehind,
  nextMember,
  usable,
  wantsTargets,
  work,
  type Work,
} from './tactics';

function preview(fields: Partial<TacticalTurnPreview> = {}): TacticalTurnPreview {
  return {
    character_id: 'c',
    rejection: null,
    move_rejection: null,
    moves: [],
    pass_through: [],
    exits: [],
    attacks: [],
    body_attacks: [],
    can_hide: false,
    doors: [],
    disrupted: false,
    magic: [],
    ...fields,
  };
}

const move: TacticalMoveOption = {
  square: [1, 0],
  via: [0, 0],
  cost: 2,
  movement_left: 10,
  ends_move: false,
  hazards: [],
};
const shot: TacticalAttackOption = {
  target_id: 'monster-0001',
  weapon_id: 'sling',
  kind: 'missile',
  range_band: 'short',
  back_stab: null,
};
const blow: TacticalAttackOption = {
  target_id: 'monster-0001',
  weapon_id: 'sword',
  kind: 'melee',
  back_stab: null,
};
const cast: TacticalMagicOption = {
  action: 'cast',
  spell_id: 'sleep',
  reversed: false,
  targets: ['monster-0001'],
  accepted_untargeted: false,
  aim: null,
  rejection: null,
  puts_away: [],
};

const none: Work = { movement: false, missiles: false, spells: false, melee: false };
const works = (table: Record<string, Partial<Work>>) => (id: string) => ({ ...none, ...table[id] });

describe('work', () => {
  it('is what the preview offers, by phase', () => {
    expect(work(preview({ moves: [move], attacks: [shot, blow], magic: [cast] }))).toEqual({
      movement: true,
      missiles: true,
      spells: true,
      melee: true,
    });
  });

  it('counts no movement after the member has moved', () => {
    expect(work(preview({ moves: [move] }), { moved: true }).movement).toBe(false);
  });

  it('is none for a member the preview refuses or lacks', () => {
    expect(
      hasWork(work(preview({ rejection: { code: 'tactical.turn.not_yours', params: {} }, moves: [move] }))),
    ).toBe(false);
    expect(hasWork(work(undefined))).toBe(false);
  });

  it('counts turning undead only while the party sees undead', () => {
    const turning: TacticalMagicOption = {
      ...cast,
      action: 'turn_undead',
      spell_id: null,
      targets: [],
      accepted_untargeted: true,
    };
    expect(work(preview({ magic: [turning] })).spells).toBe(false);
    expect(work(preview({ magic: [turning] }), { undead: true }).spells).toBe(true);
  });
});

describe('usable and wantsTargets', () => {
  it('takes a spell that asks for several targets, and says how many', () => {
    const missiles: TacticalMagicOption = {
      ...cast,
      targets: [],
      rejection: { code: 'magic.cast.target_count', params: { expected: 3, supplied: 0 } },
    };
    expect(wantsTargets(missiles)).toBe(3);
    expect(usable(missiles)).toBe(true);
    expect(wantsTargets(cast)).toBeNull();
    expect(usable({ ...cast, targets: [] })).toBe(false);
    expect(usable({ ...cast, rejection: { code: 'tactical.action.casting', params: {} } })).toBe(false);
  });
});

describe('nextMember', () => {
  const table = { a: { melee: true }, b: {}, c: { missiles: true } };
  const acting = ['a', 'b', 'c'];

  it('stays on a member with work and passes on from one without', () => {
    const workOf = works(table);
    expect(nextMember({ acting, selected: 'a', phase: null, workOf })).toBe('a');
    expect(nextMember({ acting, selected: 'b', phase: null, workOf })).toBe('c');
    expect(nextMember({ acting, selected: null, phase: null, workOf })).toBe('a');
    expect(nextMember({ acting: ['b'], selected: 'b', phase: null, workOf })).toBe('b');
    expect(nextMember({ acting: [], selected: 'b', phase: null, workOf })).toBe('b');
  });

  it('goes through the phase the party has reached first, under phases', () => {
    const workOf = works({ a: { melee: true }, b: { movement: true }, c: { missiles: true } });
    expect(nextMember({ acting, selected: 'a', phase: 'movement', workOf })).toBe('b');
    expect(nextMember({ acting, selected: 'a', phase: 'missiles', workOf })).toBe('c');
    expect(nextMember({ acting, selected: 'a', phase: 'melee', workOf })).toBe('a');
  });
});

describe('leftBehind', () => {
  const workOf = works({ a: { movement: true, melee: true }, b: { movement: true }, c: { missiles: true } });
  const acting = ['a', 'b', 'c'];

  it('lists those with work in the phases an action passes', () => {
    expect(leftBehind({ acting, actor: 'a', phase: 'movement', actionPhase: 'melee', workOf })).toEqual([
      { phase: 'movement', ids: ['b'] },
      { phase: 'missiles', ids: ['c'] },
    ]);
    expect(leftBehind({ acting, actor: 'c', phase: 'movement', actionPhase: 'missiles', workOf })).toEqual([
      { phase: 'movement', ids: ['a', 'b'] },
    ]);
  });

  it('is empty in the phase itself and without phases', () => {
    expect(leftBehind({ acting, actor: 'a', phase: 'melee', actionPhase: 'melee', workOf })).toEqual([]);
    expect(leftBehind({ acting, actor: 'a', phase: null, actionPhase: 'melee', workOf })).toEqual([]);
  });
});

describe('doorways', () => {
  it('names one way out per side even when the preview reaches only the west edge', () => {
    const view = {
      origin: [3, 7] as [number, number],
      width: 2,
      height: 2,
      seen: null,
      blocked: [],
      combatants: [],
      exits: [
        '3,7:west',
        '3,8:west',
        '5,7:west',
        '5,8:west',
        '3,7:north',
        '4,7:north',
        '3,9:north',
        '4,9:north',
      ],
    };
    const reachable: TacticalExitOption[] = [{ exit: '3,8:west', square: [3, 8], cost: 1, movement_left: 0 }];
    const ends = exitEnds(view, { exits: reachable });
    expect([...ends.values()]).toEqual(Array(8).fill(null));
    expect(doorways(reachable, ends)).toMatchObject([{ side: 'west', end: null }]);
  });
  const exits: TacticalExitOption[] = [
    { exit: '0,3:west', square: [0, 3], cost: 7, movement_left: 1 },
    { exit: '0,4:west', square: [0, 4], cost: 6, movement_left: 2 },
    { exit: '5,0:north', square: [5, 0], cost: 4, movement_left: 4 },
  ];

  it('makes exits on touching squares one doorway, with its cheapest exit', () => {
    const ways = doorways(exits);
    expect(ways.map((way) => [way.side, way.best.exit, way.options.length])).toEqual([
      ['north', '5,0:north', 1],
      ['west', '0,4:west', 2],
    ]);
  });

  it('names each doorway by its end among all the exits of the battlefield, and never by the ones reachable', () => {
    const view = {
      exits: ['0,3:west', '0,6:west', '0,9:west', '2,0:north', '9,0:north'],
      seen: [
        [0, 3],
        [0, 6],
        [0, 9],
        [2, 0],
        [9, 0],
      ],
      combatants: [],
      blocked: [],
    } as never;
    const reachable: TacticalExitOption[] = [
      { exit: '0,6:west', square: [0, 6], cost: 8, movement_left: 0 },
      { exit: '0,9:west', square: [0, 9], cost: 6, movement_left: 2 },
    ];
    const ends = exitEnds(view, { exits: reachable });
    expect(doorways(reachable, ends).map((way) => [way.best.exit, way.end])).toEqual([
      ['0,9:west', 'south'],
      ['0,6:west', 'middle'],
    ]);
    // A different set of reachable exits leaves each doorway's label as it was.
    const other: TacticalExitOption[] = [{ exit: '0,6:west', square: [0, 6], cost: 2, movement_left: 6 }];
    expect(doorways(other, exitEnds(view, { exits: other })).map((way) => way.end)).toEqual(['middle']);
    expect(ends.get('0,3:west')).toBe('north');
    expect(ends.get('2,0:north')).toBe('west');
    expect(ends.get('9,0:north')).toBe('east');
  });

  it('names no end for a side with one doorway, and tells the east and south edges from the west and north', () => {
    expect(doorways(exits).map((way) => way.end)).toEqual([null, null]);
    expect(exitSide({ exit: '8,2:west', square: [7, 2] })).toBe('east');
    expect(exitSide({ exit: '4,9:north', square: [4, 8] })).toBe('south');
    expect(exitSide({ exit: '0,3:west', square: [0, 3] })).toBe('west');
  });

  it('says shoot for a missile with ammunition, throw for one without, and attack for a blow', () => {
    expect(attackVerb({ kind: 'missile', ammunition_id: 'arrows' })).toBe('Shoot');
    expect(attackVerb({ kind: 'missile', ammunition_id: null })).toBe('Throw');
    expect(attackVerb({ kind: 'missile' })).toBe('Throw');
    expect(attackVerb({ kind: 'melee', ammunition_id: null })).toBe('Attack');
  });

  it('splits an exit key and finds the square past it', () => {
    expect(exitEdge('28,19:west')).toEqual({ square: [28, 19], side: 'west' });
    expect(beyond([0, 4], 'west')).toEqual([-1, 4]);
  });
});

describe('asPhase', () => {
  it('reads the four phases and nothing else', () => {
    expect(asPhase('missiles')).toBe('missiles');
    expect(asPhase(null)).toBeNull();
    expect(asPhase('monsters')).toBeNull();
  });
});
