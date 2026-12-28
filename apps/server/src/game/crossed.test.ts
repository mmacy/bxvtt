/**
 * What a person's late act may still do after a friend's. `test/no-referee-crossed.test.ts` sends such acts to a real bxapi.
 */
import { describe, expect, it } from 'vitest';
import type { CatalogOrder, Command } from '@bxvtt/shared/protocol';
import { CrossedActs } from './crossed';
import type { LiveGame } from './service';

const WREN = 'character-0001';
const ODO = 'character-0002';

/** The commands of these tests that are the party's. The others order the member in `character_id`. */
const PARTY = new Set([
  'wait',
  'evade',
  'take_treasure',
  'settle_retainers',
  'close_door',
  'wedge_door',
  'rest',
  'end_expedition',
]);

const entryOf = ({ command_type }: Command): CatalogOrder => ({
  command_type,
  kind: 'play',
  order: PARTY.has(command_type) ? 'party' : 'member',
  order_fields: PARTY.has(command_type) ? [] : ['character_id'],
});

interface State {
  mode?: string;
  cell?: [number, number];
  stance?: string;
  gap?: number | null;
  clock?: number;
  wren?: [hitPoints: number, ...conditions: string[]];
}

const live = (revision: number, state: State): LiveGame => {
  const { mode = 'exploring', cell = [1, 1], stance, gap = null, clock = 0, wren = [5] } = state;
  const [current_hp, ...conditions] = wren;
  return {
    tableId: 't',
    sessionId: 's',
    revision,
    mode,
    view: {
      location:
        mode === 'town'
          ? { kind: 'town' }
          : { kind: 'dungeon', dungeon_id: 'd', level_number: 1, position: cell },
      encounter: stance === undefined ? null : { stance, pursuit_gap_feet: gap },
      town_recruit: null,
      clock_rounds: clock,
      party: [
        { id: WREN, current_hp, conditions },
        { id: ODO, current_hp: 6, conditions: [] },
      ],
    },
  } as unknown as LiveGame;
};

/** Whether the late act goes on after a friend's act took the game from one state to another. */
const goesOn = (friends: Command, late: Command, before: State = {}, after: State = before): boolean => {
  const crossed = new CrossedActs();
  crossed.note(live(1, before), entryOf(friends), friends, 2);
  return crossed.stillFits(live(2, after), 1, entryOf(late), late);
};

const town = { mode: 'town' };
const met = { mode: 'encounter', stance: 'hostile' };
const by = (command_type: string, character_id: string, more: object = {}): Command => ({
  command_type,
  character_id,
  ...more,
});
const door = (command_type: string, direction = 'north'): Command => ({ command_type, direction });
const heal = by('purchase_healing', WREN, { service: 'raise_dead' });

describe('a late act never does what the person did not choose', () => {
  it.each<[string, Command, Command, State?, State?]>([
    ['wedges a door open that was closed', door('close_door'), door('wedge_door')],
    [
      'opens a door that a friend heard something at',
      by('listen_at_door', ODO, { direction: 'north' }),
      by('force_door', WREN, { direction: 'north' }),
    ],
    [
      'casts at a door that a friend closed',
      door('close_door'),
      by('cast_spell', WREN, { spell_id: 'hold_portal', targets: ['door:d:1:1,1:north'] }),
    ],
    [
      'takes what a friend dropped since',
      by('drop_items', ODO, { item_ids: ['torch'] }),
      { command_type: 'take_treasure', feature_id: 'pile' },
    ],
    [
      'takes a treasure that a friend found a trap on',
      by('inspect_treasure', ODO, { feature_id: 'feature:1' }),
      { command_type: 'take_treasure', feature_id: 'feature:1' },
    ],
    [
      'lights a second torch',
      by('light_source', ODO, { item_id: 'torch' }),
      by('light_source', WREN, { item_id: 'torch' }),
    ],
    [
      'casts the same spell again',
      by('cast_spell', ODO, { spell_id: 'light' }),
      by('cast_spell', WREN, { spell_id: 'light' }),
    ],
    [
      'heals a member who was healed',
      by('cast_spell', ODO, { spell_id: 'cure_light_wounds', targets: [WREN] }),
      by('use_item', ODO, { item_id: 'item-1', target_id: WREN }),
      { wren: [1] },
      { wren: [5] },
    ],
    [
      'retires a member who was raised',
      heal,
      by('leave_behind', WREN),
      { ...town, wren: [0, 'dead'] },
      { ...town, wren: [1] },
    ],
    [
      'sends a member away with a gift',
      by('give_items', ODO, { recipient_id: WREN, item_ids: ['sword'] }),
      by('leave_behind', WREN),
      town,
    ],
    [
      'pays more wages than it said',
      { command_type: 'rest', kind: 'day' },
      { command_type: 'settle_retainers', bonuses: [] },
      town,
      { ...town, clock: 8640 },
    ],
    [
      'scatters coin before monsters who calmed down',
      by('parley', ODO),
      { command_type: 'evade', drop: 'treasure' },
      met,
      { ...met, stance: 'indifferent' },
    ],
    [
      'turns monsters who calmed down',
      by('parley', ODO),
      by('turn_undead', WREN),
      met,
      { ...met, stance: 'friendly' },
    ],
    [
      'drops goods on the trail of a chase',
      { command_type: 'evade', drop: 'none' },
      by('drop_items', WREN, { item_ids: ['torch'] }),
      met,
      { ...met, gap: 40 },
    ],
  ])('%s', (_, friends, late, before, after) => {
    expect(goesOn(friends, late, before, after)).toBe(false);
  });

  it('acts in an encounter that began after another ended', () => {
    const crossed = new CrossedActs();
    const partWays = { command_type: 'part_ways' };
    const approach = { command_type: 'approach' };
    const calm = { mode: 'encounter', stance: 'friendly' };
    crossed.note(live(1, calm), entryOf(partWays), partWays, 2);
    crossed.note(live(2, {}), entryOf(approach), approach, 3);
    const use = by('use_item', WREN, { item_id: 'item-1' });
    expect(crossed.stillFits(live(3, calm), 1, entryOf(use), use)).toBe(false);
  });
});

it('never settles an expedition that is not the one the person saw', () => {
  const end: Command = { command_type: 'end_expedition' };
  const leave = by('leave_behind', ODO);
  // Who is in town and what the party has spent decide what the end brings.
  expect(goesOn(leave, end, town)).toBe(false);
  expect(goesOn(by('purchase_equipment', ODO, { items: [] }), end, town)).toBe(false);
  expect(goesOn(end, end, town)).toBe(false);
});

it('goes on with a late act that a friend did not change', () => {
  const listen = (member: string) => by('listen_at_door', member, { direction: 'north' });
  expect(goesOn(listen(ODO), listen(WREN))).toBe(true);
  expect(goesOn(door('close_door'), door('wedge_door', 'south'))).toBe(true);
  expect(goesOn(door('open_door'), door('move_party'))).toBe(true);
  // A night's rest heals, and a purchase has nothing to do with that.
  const buy = by('purchase_equipment', WREN, { item_ids: ['sword'] });
  expect(goesOn({ command_type: 'rest', kind: 'day' }, buy, town, { ...town, wren: [6], clock: 8640 })).toBe(
    true,
  );
  // The server doesn't know what happened when something else moved the game on.
  const crossed = new CrossedActs();
  crossed.note(live(1, {}), entryOf(buy), buy, 2);
  expect(crossed.stillFits(live(3, {}), 1, entryOf(listen(WREN)), listen(WREN))).toBe(false);
});
