/** What three people read when they played the build of mmacy/bxvtt#335, and what they should have read. */
import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../protocol';
import { describeEvents, describeGameEntry, emptyContext, hasAuthorsWords, type TextContext } from './index';

const ctx: TextContext = {
  ...emptyContext(),
  noReferee: true,
  members: {
    'character-0001': { name: 'Tobin' },
    'character-0002': { name: 'Elska Brandt' },
    'character-0003': { name: 'Zella' },
  },
};

const event = (event_type: string, code: string, fields: object = {}) =>
  ({ event_type, code, visibility: 'player', ...fields }) as unknown as GameEvent;
const read = (events: GameEvent[], context = ctx) => describeEvents(events, context).map((line) => line.text);
const NO_COINS = { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 };

describe('what a use asked for', () => {
  const removed = (character_id: string, fields: object) =>
    event('items_removed', 'session.items.removed', {
      character_id,
      item_ids: [],
      coins: NO_COINS,
      coins_gp_value: 0,
      change: NO_COINS,
      ...fields,
    });
  const coin = removed('character-0001', { coins: { ...NO_COINS, ep: 1 } });
  const food = removed('character-0002', { item_ids: ['rations_standard', 'rations_standard'] });
  const used = event('feature_used', 'exploration.feature.used', { narrative: 'He points north.' });

  it('is paid in coin and given in goods', () => {
    expect(read([coin, food, used])).toEqual([
      'Tobin pays 1 electrum piece.',
      expect.stringMatching(/^Elska Brandt gives 2 /),
      'He points north.',
    ]);
  });

  it('is a price also when the use has no text of its own', () => {
    expect(read([coin, event('feature_used', 'exploration.feature.used', { narrative: null })])).toEqual([
      'Tobin pays 1 electrum piece.',
    ]);
  });

  it('is a loss when an effect takes it, after the use or with none', () => {
    expect(read([used, coin])).toEqual(['He points north.', 'Tobin loses 1 electrum piece.']);
    expect(read([food])).toEqual([expect.stringMatching(/^Elska Brandt loses 2 /)]);
    const trap = event('trap', 'exploration.trap.sprung', { narrative: 'A hand closes on a purse.' });
    expect(read([trap, coin]).at(-1)).toBe('Tobin loses 1 electrum piece.');
  });
});

describe('the end of exhaustion', () => {
  const recovered = event('exhaustion', 'encounter.exhaustion.recovered');
  const freed = (target_id: string) =>
    event('condition_removed', 'effects.condition.removed', { target_id, condition: 'exhausted' });

  it('reads once, of the party', () => {
    expect(read([freed('character-0001'), freed('character-0003'), recovered])).toEqual([
      'The party is no longer exhausted.',
    ]);
  });

  it('reads of a member when nothing says it of the party', () => {
    expect(read([freed('character-0003')])).toEqual(['Zella is no longer exhausted.']);
  });
});

describe('people who come and go in town', () => {
  it('has a line for a roll that is true of a character who never joins', () => {
    const rolled = event('recruit_rolled', 'town.recruit.rolled', { ability_rolls: { scores: { str: 9 } } });
    expect(read([rolled])).toEqual(['The party spends a day finding a new character.']);
  });

  it('says whether a character who stays in town can come back, and only that they left when nothing says so', () => {
    const left = event('member_removed', 'session.member.removed', {
      character_id: 'character-0002',
      name: 'Elska Brandt',
      reason: 'retired',
    });
    expect(read([left], { ...ctx, waitsInTown: true })).toEqual(['Elska Brandt waits in town.']);
    expect(read([left], { ...ctx, waitsInTown: true, townName: 'Hollin Ferry' })).toEqual([
      'Elska Brandt waits in Hollin Ferry.',
    ]);
    expect(read([left], { ...ctx, waitsInTown: false })).toEqual(['Elska Brandt leaves the party for good.']);
    expect(read([left])).toEqual(['Elska Brandt leaves the party.']);
  });
});

describe('a sale', () => {
  const sold = (fields: object) =>
    event('treasure_sold', 'town.treasure.sold', {
      character_id: 'character-0002',
      instance_ids: ['valuable-0007'],
      gp_value: 80,
      ...fields,
    });

  it('names the piece when the event does', () => {
    expect(
      read([
        sold({
          item_names: { 'valuable-0007': 'piece of jewellery' },
          item_names_plural: { 'valuable-0007': 'pieces of jewellery' },
          valuable_names: { 'valuable-0007': 'Pair of gilt psalter covers' },
          valuable_phrases: { 'valuable-0007': 'a pair of gilt psalter covers' },
        }),
      ]),
    ).toEqual(['Elska Brandt sells a pair of gilt psalter covers for 80 gp.']);
    expect(read([sold({})])).toEqual(['Elska Brandt sells a valuable for 80 gp.']);
  });
});

describe('an entry whose events also teach names', () => {
  const names = { groups: { 'group-0001': { label: 'goblin', label_plural: 'goblins', count: 1 } } };
  // The name of a thing the reader doesn't know yet.
  const taken = event('item_acquired', 'session.items.acquired', {
    character_id: 'character-0001',
    item_ids: ['item-0009'],
    item_names: { 'item-0009': 'jade idol' },
    item_names_plural: { 'item-0009': 'jade idols' },
    coins: NO_COINS,
    coins_gp_value: 0,
    origin: 'grant',
  });
  const told = (command_type: string, told: GameEvent) =>
    describeGameEntry(
      { command_type, events: [told, taken], names, clock_rounds: 360, start_hour: 8 },
      ctx,
    ).map((line) => line.text)[0];

  it('still says who left whom, and when a rest ended', () => {
    const ended = event('encounter_ended', 'encounter.ended', { outcome: 'departed' });
    expect(told('part_ways', ended)).toBe('The party leaves the goblin.');
    expect(told('wait', ended)).toBe('The party and the goblin part ways.');
    expect(told('rest', event('rested', 'exploration.rest.completed', { kind: 'turn' }))).toBe(
      'The party rests until Day 1, 09:00.',
    );
  });
});

describe('an escape', () => {
  it('has one sentence, before a chase and at the end of one', () => {
    const names = { groups: { 'group-0001': { label: 'goblin', label_plural: 'goblins', count: 1 } } };
    const told = (...events: GameEvent[]) =>
      describeGameEntry({ command_type: 'wait', events, names }, ctx).map((line) => line.text);
    const ended = (outcome: string) => event('encounter_ended', 'encounter.ended', { outcome });
    const escaped = event('pursuit', 'encounter.pursuit.escaped', { round: 4, gap_feet: 90 });
    expect(told(ended('evaded'))).toEqual(['The party gets away from the goblin.']);
    expect(told(escaped, ended('escaped'))).toEqual(['The party gets away from the goblin.']);
  });
});

describe("the traps of one search, with their author's words", () => {
  it('come after the search, in their order', () => {
    const trap = (area: string, narrative: string) =>
      event('trap', 'exploration.trap.found', { area_handle: area, narrative });
    const search = event('search_completed', 'exploration.search.found', {
      character_id: 'character-0001',
      kind: 'room_traps',
      finds: [
        { kind: 'room_trap', area_handle: 'area:1' },
        { kind: 'room_trap', area_handle: 'area:2' },
      ],
    });
    const lines = read([trap('area:1', 'A wire.'), trap('area:2', 'A pit.'), search]);
    expect(lines[0]).toMatch(/^Tobin searches for room traps/);
    expect(lines.slice(1)).toEqual(['A wire.', 'A pit.']);
  });
});

describe("an author's words", () => {
  it('are in what an act did, where a player reads them', () => {
    const trap = (fields: object) => event('trap', 'exploration.trap.sprung', fields);
    expect(hasAuthorsWords([trap({ narrative: 'The floor tips.' })])).toBe(true);
    expect(hasAuthorsWords([trap({ narrative: null }), trap({ narrative: ' ' })])).toBe(false);
    expect(hasAuthorsWords([trap({ narrative: 'The floor tips.', visibility: 'referee' })])).toBe(false);
    // The room shows it, and the journal has a quest's.
    expect(hasAuthorsWords([event('location_entered', 'x', { narrative: 'The gate opens.' })])).toBe(false);
  });
});
