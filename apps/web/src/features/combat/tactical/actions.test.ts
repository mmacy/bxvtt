import type { TacticalMagicOption } from '@bxvtt/shared/bxapi';
import { emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import {
  doorLabel,
  exitLabel,
  groupLabel,
  giveOptions,
  magicAction,
  magicGroups,
  magicKind,
  magicVerb,
  pickPlan,
  readyItemOptions,
  wakeTargets,
} from './actions';

/** An option as bxapi sends it: `targets` lists the creatures it accepts alone, and `rejection` comes with none. */
function option(patch: Partial<TacticalMagicOption>): TacticalMagicOption {
  return {
    action: 'cast',
    spell_id: null,
    spell_mode: null,
    reversed: false,
    item_id: null,
    accepted_untargeted: false,
    targets: [],
    aim: null,
    rejection: null,
    ...patch,
  } as TacticalMagicOption;
}

const needs = (expected: number) =>
  option({
    spell_id: 'magic_missile',
    rejection: { code: 'magic.cast.target_count', params: { expected } },
  } as Partial<TacticalMagicOption>);

describe('the pick a magic option starts', () => {
  it('is a single-target pick when the spell wants one target, never "1 targets"', () => {
    expect(pickPlan(needs(1), null).kind).toBe('target');
  });

  it('is a multi-target pick when the spell wants more than one, with no creature listed', () => {
    expect(needs(3).targets).toEqual([]);
    expect(pickPlan(needs(3), null)).toMatchObject({ kind: 'multi', want: 3 });
  });

  it('is an aim for an option with an aim rule, and acts at once for an untargeted item', () => {
    const area = option({ item_id: 'wand', aim: { kind: 'line', range_feet: 60 } });
    expect(pickPlan(area, null)).toMatchObject({ kind: 'aim', rule: { kind: 'line' } });
    expect(
      pickPlan(option({ action: 'use_item', item_id: 'staff', accepted_untargeted: true }), null),
    ).toEqual({
      kind: 'now',
    });
  });

  it('is a single-target pick for an option that lists creatures it accepts alone', () => {
    expect(pickPlan(option({ spell_id: 'sleep', targets: ['monster-0001'] }), null).kind).toBe('target');
  });
});

describe('the body of each action a magic option sends', () => {
  it('sends a scroll with the scroll and the spell it holds', () => {
    const read = option({ action: 'use_item', item_id: 'spell_scroll_1', spell_id: 'sleep' });
    expect(magicAction('character-0004', read)).toEqual({
      character_id: 'character-0004',
      action: 'use_item',
      spell_id: 'sleep',
      item_id: 'spell_scroll_1',
    });
  });

  it('sends the mode and the reversed form of a spell', () => {
    const body = magicAction(
      'character-0003',
      option({ spell_id: 'cure_light_wounds', spell_mode: 'reversed_touch', reversed: true }),
    );
    expect(body).toMatchObject({ spell_mode: 'reversed_touch', reversed: true });
  });

  it('sends a potion and a thrown flask by their item', () => {
    expect(magicAction('character-0002', option({ action: 'use_item', item_id: 'oil_flask' }))).toEqual({
      character_id: 'character-0002',
      action: 'use_item',
      item_id: 'oil_flask',
    });
  });
});

describe('the buttons magic makes', () => {
  const ctx = emptyContext();
  const kindOf = () => null;

  it('groups the modes of one spell into one button and leaves handing over and waking to the other actions', () => {
    const groups = magicGroups(
      [
        option({ spell_id: 'sleep', spell_mode: 'single_4_plus' }),
        option({ spell_id: 'sleep', spell_mode: 'hd_budget' }),
        option({ action: 'give_item', item_id: 'torch', targets: ['character-0001'] }),
        option({ action: 'wake', targets: ['character-0002'] }),
        option({ action: 'turn_undead', accepted_untargeted: true }),
      ],
      kindOf,
    );
    expect(groups.map((group) => [group.kind, group.options.length])).toEqual([
      ['cast', 2],
      ['turn_undead', 1],
    ]);
    expect(groupLabel(groups[1] as never, ctx)).toBe('Turn undead');
  });

  it('leaves readying to the other actions, in the order the preview lists, and confirms with Ready', () => {
    const ready = option({ action: 'ready_item', item_id: 'short_bow', accepted_untargeted: true });
    const torch = option({ action: 'ready_item', item_id: 'torch', accepted_untargeted: true });
    const magic = [ready, option({ action: 'turn_undead', accepted_untargeted: true }), torch];
    expect(magicGroups(magic, kindOf).map((group) => group.kind)).toEqual(['turn_undead']);
    expect(readyItemOptions({ magic } as never)).toEqual([ready, torch]);
    expect(magicVerb(magicKind(ready, null))).toBe('Ready');
  });

  it('lists who an item goes to and who can be woken', () => {
    const preview = {
      magic: [
        option({ action: 'give_item', item_id: 'torch', targets: ['character-0001', 'character-0003'] }),
        option({ action: 'give_item', item_id: 'rope', targets: [] }),
        option({ action: 'wake', targets: ['character-0002'] }),
      ],
    } as never;
    expect(giveOptions(preview)).toHaveLength(1);
    expect(wakeTargets(preview).map((entry) => entry.target)).toEqual(['character-0002']);
  });

  it('words doors and exits by their side', () => {
    expect(doorLabel({ action: 'open_door', door_side: 'west' })).toBe('Open the west door');
    expect(doorLabel({ action: 'close_door', door_side: 'north' })).toBe('Close the north door');
    expect(exitLabel('west')).toBe('Leave by the west exit');
    expect(exitLabel('west', 'north')).toBe('Leave by the west exit (north)');
    expect(exitLabel('north', 'middle')).toBe('Leave by the north exit (middle)');
  });
});
