import { describe, expect, it } from 'vitest';
import type { TacticalTurnPreview } from '../bxapi';
import { membersDue, work, type Phase } from './turns';

/** A turn with the fields given and nothing else in it. */
const turn = (patch: Record<string, unknown>): TacticalTurnPreview =>
  ({ moves: [], attacks: [], magic: [], rejection: null, ...patch }) as unknown as TacticalTurnPreview;

const moves = [{ square: [1, 1], via: [0, 0], cost: 2 }];
const blow = [{ target_id: 'monster-0001', weapon_id: 'sword', kind: 'melee' }];
const spell = [{ action: 'cast', spell_id: 'sleep', targets: ['monster-0001'], rejection: null }];
const gift = [{ action: 'give_item', item_id: 'torch', targets: ['elf'], rejection: null }];

const due = (phase: Phase | null, turns: Record<string, TacticalTurnPreview>) =>
  membersDue({ acting: Object.keys(turns), phase, workOf: (id) => work(turns[id]) });

describe('membersDue', () => {
  it('waits for the caster and not for those who hold a blow, although they could hand something over', () => {
    expect(
      due('spells', {
        fighter: turn({ attacks: blow, magic: gift }),
        thief: turn({ attacks: blow }),
        elf: turn({ magic: spell }),
      }),
    ).toEqual(['elf']);
  });

  it('waits for those who can move and not for someone in melee, before anyone acts', () => {
    expect(
      due('movement', {
        fighter: turn({ attacks: blow }),
        elf: turn({ moves, magic: spell }),
        thief: turn({ moves }),
      }),
    ).toEqual(['elf', 'thief']);
  });

  it('waits for the last one, whatever they have left', () => {
    expect(due('spells', { fighter: turn({ attacks: blow }) })).toEqual(['fighter']);
    expect(due('melee', { fighter: turn({}) })).toEqual(['fighter']);
  });

  it('puts those with nothing left after the others', () => {
    expect(due('melee', { cleric: turn({}), fighter: turn({ attacks: blow }) })).toEqual(['fighter']);
  });

  it('waits for everyone who acts in a turn with no phases', () => {
    expect(due(null, { fighter: turn({ attacks: blow }), elf: turn({ magic: spell }) })).toEqual([
      'fighter',
      'elf',
    ]);
  });
});
