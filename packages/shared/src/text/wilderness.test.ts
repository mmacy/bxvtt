import { describe, expect, it } from 'vitest';
import {
  contextFromPlayerView,
  describeEvents,
  describeGameEntry,
  describeRejection,
  emptyContext,
  extendContextWithReferee,
  type GameEntryLike,
  type TextContext,
} from './index';
import type { LooseEvent } from './types';

const event = (fields: Record<string, unknown>): LooseEvent =>
  ({ visibility: 'player', ...fields }) as unknown as LooseEvent;

const group = (label: string, count = 4) => ({ label, label_plural: `${label}s`, count, size: count });
const GROUPS = { 'group-0001': group('goblin'), 'group-0002': group('orc') };

/** The lines of an entry with these events, with each line's detail. */
const told = (events: Record<string, unknown>[], rest: Partial<GameEntryLike> = {}, ctx = emptyContext()) =>
  describeGameEntry({ command_type: 'travel', events: events.map(event), ...rest }, ctx).map(
    ({ text, detail }) => (detail === undefined ? text : `${text} (${detail})`),
  );

const entered = (at: string, name = '') => ({
  event_type: 'hex_entered',
  code: 'travel.hex.entered',
  at,
  terrain: 'forest',
  name,
});
const flight = (code: string, direction: string | null) => ({
  event_type: 'flight',
  code: `encounter.flight.${code}`,
  day: 2,
  direction,
});
const field = (code: string) => ({
  event_type: 'battlefield_set',
  code: `tactical.field.${code}`,
  width: 62,
  height: 62,
});
const moved = (distance_feet: number, group_id = 'group-0001') => ({
  event_type: 'group_moved',
  code: 'battle.group.moved',
  group_id,
  distance_feet,
  party_ranks: [],
  front_rank: [],
});
const approached = (distance_feet: number, group_id: keyof typeof GROUPS = 'group-0001') => ({
  event_type: 'group_approached',
  code: 'tactical.group.approached',
  group_id,
  label: GROUPS[group_id].label,
  label_plural: GROUPS[group_id].label_plural,
  count: 4,
  distance_feet,
});
const BATTLE_STARTED = { event_type: 'battle_started', code: 'battle.started' };
const TO_THE_GRID = { from: 'battle', to: 'tactical' };

describe('the hex that the party reaches', () => {
  it("has the town's name, then the place's, then the terrain", () => {
    const names = { towns: { '0302': 'Wethercote' } };
    expect(told([entered('0302', 'The Old Ford')], { names })).toEqual([
      "The party reaches Wethercote. (Hex 0302 on the party's map, a forest.)",
    ]);
    expect(told([entered('0303', 'The Old Ford')], { names })).toEqual([
      "The party reaches the Old Ford. (Hex 0303 on the party's map, a forest.)",
    ]);
    expect(told([entered('0303')], { names })).toEqual([
      "The party reaches a forest. (Hex 0303 on the party's map.)",
    ]);
  });

  it("keeps an entry's town out of the next one", () => {
    const events = [event(entered('0302'))];
    const ctx: TextContext = { ...emptyContext(), hexTowns: { '0302': 'Wethercote' } };
    expect(describeGameEntry({ command_type: 'travel', events, names: { towns: {} } }, ctx)[0]?.text).toBe(
      'The party reaches a forest.',
    );
  });
});

describe('a line about a place where the party no longer is', () => {
  const view = { party: [], town_name: 'Rushford' };
  const readers: [string, TextContext][] = [
    ['a player', contextFromPlayerView(view)],
    // An adventure with a map has a town of its own that is on no hex.
    [
      'the referee',
      extendContextWithReferee(contextFromPlayerView(view), { adventure: { town: { name: 'Anytown' } } }),
    ],
  ];
  const leaves = (reason: string) => [
    { event_type: 'member_removed', code: 'session.member.removed', name: 'Osric', reason },
  ];

  it.each(readers)('keeps the town where a character waits, for %s', (_, ctx) => {
    expect(ctx.townName).toBe('Rushford');
    const entry = { names: { town: 'Alder' }, waits_in_town: true };
    expect(told(leaves('retired'), entry, ctx)).toEqual(['Osric waits in Alder.']);
    expect(told(leaves('left_behind'), entry, ctx)).toEqual(['The party leaves Osric in Alder.']);
  });

  it("keeps each line's own town in a list of several commands", () => {
    const events = [...leaves('retired'), ...leaves('retired')].map(event);
    const recorded = [
      { command: 1, waitsInTown: true, townName: 'Alder' },
      { command: 2, waitsInTown: true, townName: 'Wethercote' },
    ];
    const lines = describeEvents(events, contextFromPlayerView(view), { recorded });
    expect(lines.map(({ text }) => text)).toEqual(['Osric waits in Alder.', 'Osric waits in Wethercote.']);
  });

  it("keeps the room's name when the game is back at a moment before the party found the room", () => {
    const room = (area_name: string) => [
      {
        event_type: 'location_entered',
        code: 'exploration.location.entered',
        location_kind: 'area',
        location_id: 'area_7',
        dungeon_id: 'hall',
        level_number: 1,
        display_name: '',
        area_name,
      },
    ];
    const says = (name: string) => told(room(name), { names: { dungeons: { hall: 'The Long Hall' } } })[0];
    expect(says('Guard room')).toMatch(/^The party enters the guard room\./);
    expect(says('4')).toMatch(/^The party enters Room 4\./);
  });
});

describe('a day of flight', () => {
  it('says which way the party ran and how it ended', () => {
    expect(told([flight('pursued', 'northeast')])).toEqual([
      'The party flees northeast, but the pursuit continues. (Day 2 of the flight.)',
    ]);
    expect(told([flight('pursued', null)])).toEqual(['The pursuit continues. (Day 2 of the flight.)']);
    expect(told([flight('caught', 'south')])).toEqual([
      'The pursuers catch the party as it flees south. (Day 2 of the flight.)',
    ]);
    expect(told([flight('caught', null)])).toEqual(['The pursuers catch the party. (Day 2 of the flight.)']);
  });

  it('names the town that sheltered the party, and says the end once', () => {
    const towns = { '0302': 'Wethercote', '0303': 'Alder' };
    const end = { event_type: 'encounter_ended', code: 'encounter.ended', outcome: 'escaped' };
    expect(
      told([entered('0302'), flight('sheltered', 'south'), end], { names: { towns, groups: GROUPS } }),
    ).toEqual([
      "The party reaches Wethercote. (Hex 0302 on the party's map, a forest.)",
      'The party flees south and escapes pursuit at Wethercote. (Day 2 of the flight.)',
    ]);
    // The party can be in the town's hex when the flight begins.
    expect(told([flight('sheltered', null)], { names: { towns: { '0303': 'Alder' } } })).toEqual([
      'The party escapes pursuit at Alder. (Day 2 of the flight.)',
    ]);
    expect(told([entered('0401'), flight('sheltered', 'south')], { names: { towns } }).at(-1)).toBe(
      'The party flees south and escapes pursuit at a town. (Day 2 of the flight.)',
    );
    expect(told([end], { names: { groups: { 'group-0001': group('goblin') } } })).toEqual([
      'The encounter ends. (The party gets away from the goblins.)',
    ]);
  });

  it('names the pursuers only when one group can be meant', () => {
    const chase = { event_type: 'evasion', code: 'encounter.evasion.pursuit' };
    const read = (groups: Record<string, ReturnType<typeof group>>) => told([chase], { names: { groups } });
    expect(read({ 'group-0001': group('goblin') })).toEqual(['The goblins give chase.']);
    expect(read({ 'group-0001': group('goblin', 1) })).toEqual(['The goblin gives chase.']);
    expect(read(GROUPS)).toEqual(['The pursuit begins.']);
    expect(read({})).toEqual(['The pursuit begins.']);
  });
});

describe('a rest that a tired party owed', () => {
  const rested = (code = 'rested') => ({
    event_type: 'rested',
    code: `exploration.rest.${code}`,
    kind: 'day',
  });
  const taken = { event_type: 'rest_owed', code: 'travel.rest.taken' };

  it('has one line', () => {
    expect(told([rested(), taken])).toEqual(['The party rests for a full day.']);
    expect(told([rested()])).toEqual(['The party rests for a full day.']);
    const ended = {
      event_type: 'rest_ended',
      code: 'exploration.rest.ended',
      days: 2,
      days_asked: 2,
      reason: 'completed',
      rounds_total: 17280,
    };
    expect(told([rested(), taken, rested(), ended])).toEqual(['The party rests for 2 days.']);
  });

  it('keeps each rest of a log that runs over several commands', () => {
    const events = [rested(), rested(), taken].map(event);
    const recorded = [{ command: 1 }, { command: 2 }, { command: 2 }];
    expect(
      describeEvents(events, emptyContext(), { recorded }).map(({ text, code }) => [code, text]),
    ).toEqual([
      ['exploration.rest.rested', 'The party rests for a full day.'],
      ['travel.rest.taken', 'The party rests for a full day.'],
    ]);
  });

  it('ends early when something interrupts it', () => {
    expect(told([rested('interrupted')])).toEqual(["The party's rest ends early."]);
  });
});

describe('a fight that moves to the battlefield', () => {
  const read = (events: Record<string, unknown>[], mode_change?: { from: string; to: string }) =>
    told(events, { names: { groups: GROUPS }, ...(mode_change === undefined ? {} : { mode_change }) });

  it('has a line where the battlefield opens', () => {
    expect(read([moved(120), field('open')], TO_THE_GRID)).toEqual([
      'The goblins are 120 feet away.',
      'The fight continues on open ground.',
    ]);
    expect(read([field('supplied')], TO_THE_GRID)).toEqual(["The fight continues on the referee's field."]);
  });

  it("has a line for the referee's new battlefield, and none for one that is put away for later", () => {
    expect(read([field('supplied')])).toEqual(['The referee lays out the battlefield again.']);
    expect(read([field('stored')])).toEqual([]);
  });

  it('says nothing of the battlefield where a battle starts on it, or when an old entry leaves it open', () => {
    expect(read([BATTLE_STARTED, field('supplied')], { from: 'encounter', to: 'tactical' })).toEqual([
      'Battle is joined.',
    ]);
    expect(read([BATTLE_STARTED, field('open')])).toEqual(['Battle is joined.']);
    expect(read([field('open')])).toEqual([]);
    expect(read([field('supplied')], { from: 'encounter', to: 'tactical' })).toEqual([]);
  });

  it("reads each command of the referee's log by its own record", () => {
    const events = [field('supplied'), field('supplied'), field('supplied'), entered('0302')].map(event);
    const recorded = [
      undefined,
      { command: 1, modeChange: TO_THE_GRID },
      { command: 2 },
      { command: 3, hexTowns: { '0302': 'Wethercote' } },
    ];
    expect(describeEvents(events, emptyContext(), { recorded }).map(({ text }) => text)).toEqual([
      "The fight continues on the referee's field.",
      'The referee lays out the battlefield again.',
      'The party reaches Wethercote.',
    ]);
  });

  it('says how far a group is once, after the line of the move', () => {
    const events = [moved(120), moved(340, 'group-0002'), field('open'), approached(340, 'group-0002')];
    expect(read(events, TO_THE_GRID)).toEqual([
      'The goblins are 120 feet away.',
      'The fight continues on open ground.',
      'The orcs are 340 feet from where the party formed up.',
    ]);
    // Part of an entry reads by the whole of it.
    const whole = events.map(event);
    expect(
      describeEvents(whole.slice(0, 2), emptyContext(), { entry: whole }).map(({ code }) => code),
    ).toEqual(['battle.group.moved']);
    // The field measures from the nearest member, so the two distances can differ.
    expect(read([moved(345), field('open'), approached(340)], TO_THE_GRID)).toHaveLength(3);
    expect(read([approached(280), approached(280), approached(220)])).toEqual([
      'The goblins are 280 feet from where the party formed up.',
      'The goblins are 220 feet from where the party formed up.',
    ]);
  });
});

describe("the dice behind a day's events", () => {
  const detail = (fields: Record<string, unknown>) => told([fields])[0];

  it('states the roll of a surprise and what would surprise', () => {
    const surprise = (roll: number | null, threshold?: number) =>
      detail({
        event_type: 'surprise_rolled',
        code: 'encounter.surprise.rolled',
        side: 'party',
        surprised: false,
        roll,
        threshold,
      });
    expect(surprise(4, 2)).toBe('The party is not surprised. (Surprise roll · 4. Surprise on 1 to 2.)');
    expect(surprise(4, 1)).toBe('The party is not surprised. (Surprise roll · 4. Surprise on 1.)');
    expect(surprise(4, 0)).toBe('The party is not surprised. (Surprise roll · 4)');
    expect(surprise(4)).toBe('The party is not surprised. (Surprise roll · 4)');
    expect(surprise(null, 2)).toBe('The party is not surprised. (No roll.)');
  });

  it("states a referee's rolls without a percentage", () => {
    const referee = (fields: Record<string, unknown>) => detail({ visibility: 'referee', ...fields });
    const course = { event_type: 'course_rolled', code: 'travel.course.lost', roll: 1, chance: 2, veer: 1 };
    expect(referee(course)).toBe(
      'The course roll calls for a turn to the right. (Course roll · 1. Losing direction · 2 in 6.)',
    );
    const check = {
      event_type: 'encounter_check',
      code: 'travel.encounter.checked',
      at: '0302',
      chance: 2,
      encounter: false,
      absent_row: '',
    };
    expect(referee({ ...check, roll: 5 })).toBe(
      'No wandering group appears in hex 0302. (Encounter roll · 5. Chance · 2 in 6.)',
    );
    expect(referee({ ...check, roll: null, absent_row: 'the ferry guard' })).toBe(
      'No wandering group appears in hex 0302. (No roll. Chance · 2 in 6. The condition for “the ferry guard” fails.)',
    );
    const evasion = { event_type: 'evasion_rolled', code: 'encounter.evasion.rolled', chance: 35 };
    expect(referee({ ...evasion, roll: 71, escaped: false })).toBe(
      'The party fails to evade pursuit. (Evasion roll · 71)',
    );
  });

  it('counts nobody whom the food would feed', () => {
    const foraged = { event_type: 'foraging', code: 'travel.foraging.found', roll: 1, people: 3 };
    expect(detail(foraged)).toBe('The party finds food. (Foraging roll · 1)');
    expect(detail({ ...foraged, code: 'travel.foraging.nothing', people: 0, roll: 4 })).toBe(
      'The party forages but finds no food. (Foraging roll · 4)',
    );
  });
});

describe('a refusal on the map', () => {
  const ctx = contextFromPlayerView({
    party: [],
    away: [{ id: 'character-0002', name: 'Osk' }],
    travel: {
      chart: {
        hexes: [
          { town_id: 'alder', town_name: 'Alder' },
          { town_id: null, town_name: '' },
        ],
      },
    },
  });

  it("names the town where someone waits, once it's on the party's map", () => {
    const refusal = (town: string) => ({
      code: 'party.rejoin.other_town',
      params: { character: 'character-0002', town },
    });
    expect(describeRejection(refusal('alder'), ctx)).toBe('Osk is in Alder.');
    expect(describeRejection(refusal('bell'), ctx)).toBe('Osk is in another town.');
  });

  it('tells a hex from a square', () => {
    const refusal = { code: 'session.command.out_of_bounds', params: {} };
    expect(describeRejection(refusal, ctx, { hex: true })).toBe("The party can't stand on that hex.");
    expect(describeRejection(refusal, ctx)).toBe('That square is outside the level map.');
  });

  it('says how far off an attack would leave its member, and from whom', () => {
    const far = { attacker: 'character-0002', distance_feet: 300 };
    const groups: TextContext = {
      ...ctx,
      groups: { 'group-0001': { label: 'goblin', labelPlural: 'goblins', count: 4 } },
    };
    const refuse = (code: string, params: Record<string, string | number>) =>
      describeRejection({ code: `combat.attack.${code}`, params }, groups);
    expect(refuse('out_of_range', { ...far, target: 'group-0001' })).toBe(
      "Osk would be 300 feet from the goblins, beyond the weapon's range.",
    );
    expect(refuse('out_of_range', far)).toBe(
      "Osk would be 300 feet from the target, beyond the weapon's range.",
    );
    expect(refuse('out_of_range', {})).toBe("The target is beyond the weapon's range.");
    expect(refuse('out_of_reach', { ...far, target: 'group-0001' })).toBe(
      'Osk would be 300 feet from the goblins, too far to attack in melee.',
    );
    expect(refuse('out_of_reach', { target: 'group-0001', distance_feet: 20 })).toBe(
      'The goblins would be 20 feet away, beyond reach.',
    );
    expect(refuse('out_of_reach', { target: 'group-0001' })).toBe('The goblins would be out of reach.');
    expect(refuse('out_of_range', { target: 'group-0001' })).toBe(
      "The goblins would be beyond the weapon's range.",
    );
    expect(refuse('out_of_reach', {})).toBe('The target is out of reach.');
  });
});
