import { describe, expect, it } from 'vitest';
import { contextFromPlayerView, emptyContext, extendContextWithReferee, type TextContext } from './context';
import { describeEvent, describeGameEntry } from './events';
import { humanizeMessage } from './humanize';

/**
 * The feed's location lines with level names (F-06, F-20 to F-35, F-37, F-38 in the adventure text spec). The
 * fixture's names: the Old Saltworks has "The Pan Halls" on level 2 and "Catacombs" on level 3, and the Gull Tower
 * has "Upper Deck" on level 2 and an unnamed level 1.
 */
const DUNGEONS = { saltworks: 'The Old Saltworks', gull: 'The Gull Tower' };
const LEVELS = {
  'saltworks:1': '',
  'saltworks:2': 'The Pan Halls',
  'saltworks:3': 'Catacombs',
  'gull:1': '',
  'gull:2': 'Upper Deck',
};

/** A context that knows both dungeons, with the level names a feed entry recorded. */
function context(levels: Record<string, string> = LEVELS): TextContext {
  return { ...emptyContext(), dungeons: { ...DUNGEONS }, levels };
}

function entered(kind: 'level' | 'dungeon', dungeon: string, level: number, via: string | null) {
  return {
    event_type: 'location_entered',
    code: 'exploration.location.entered',
    visibility: 'player',
    location_kind: kind,
    location_id: dungeon,
    level_number: level,
    dungeon_id: null,
    display_name: DUNGEONS[dungeon as keyof typeof DUNGEONS] ?? '',
    area_name: '',
    narrative: null,
    via,
    transition_ref: null,
  } as unknown as Parameters<typeof describeEvent>[0];
}

function text(event: Parameters<typeof describeEvent>[0], ctx: TextContext = context()): string {
  return describeEvent(event, ctx).text;
}

describe('a change of level names the level (F-28 to F-35)', () => {
  const rows: Array<[string | null, string, string]> = [
    [
      'stairs_down',
      'The party descends to the Pan Halls in the Old Saltworks.',
      'The party descends to level 1 of the Old Saltworks.',
    ],
    [
      'stairs_up',
      'The party climbs to the Pan Halls in the Old Saltworks.',
      'The party climbs to level 1 of the Old Saltworks.',
    ],
    [
      'trapdoor',
      'The party goes through a trapdoor to the Pan Halls in the Old Saltworks.',
      'The party goes through a trapdoor to level 1 of the Old Saltworks.',
    ],
    [
      'chute',
      'The party slides down a chute to the Pan Halls in the Old Saltworks.',
      'The party slides down a chute to level 1 of the Old Saltworks.',
    ],
    [
      'passage',
      'The party takes a passage to the Pan Halls in the Old Saltworks.',
      'The party takes a passage to level 1 of the Old Saltworks.',
    ],
    [
      'trap',
      'A trap sends the party to the Pan Halls in the Old Saltworks.',
      'A trap sends the party to level 1 of the Old Saltworks.',
    ],
    [
      'placed',
      'The party is moved to the Pan Halls in the Old Saltworks.',
      'The party is moved to level 1 of the Old Saltworks.',
    ],
    [
      null,
      'The party goes to the Pan Halls in the Old Saltworks.',
      'The party goes to level 1 of the Old Saltworks.',
    ],
    [
      'something_new',
      'The party goes to the Pan Halls in the Old Saltworks.',
      'The party goes to level 1 of the Old Saltworks.',
    ],
  ];

  it.each(rows)('words via %s for a named and an unnamed level', (via, named, unnamed) => {
    expect(text(entered('level', 'saltworks', 2, via))).toBe(named);
    expect(text(entered('level', 'saltworks', 1, via))).toBe(unnamed);
  });

  it('prints a level name as written, lowering only a leading "The"', () => {
    expect(text(entered('level', 'saltworks', 3, 'stairs_down'))).toBe(
      'The party descends to Catacombs in the Old Saltworks.',
    );
    expect(text(entered('level', 'gull', 2, 'stairs_up'))).toBe(
      'The party climbs to Upper Deck in the Gull Tower.',
    );
  });
});

describe('entering a dungeon names the level (F-20 to F-27)', () => {
  const rows: Array<[string | null, string, string]> = [
    [
      'entrance',
      'The party enters the Pan Halls in the Old Saltworks.',
      'The party enters the Old Saltworks, level 1.',
    ],
    [
      null,
      'The party enters the Pan Halls in the Old Saltworks.',
      'The party enters the Old Saltworks, level 1.',
    ],
    [
      'stairs_down',
      'The party descends into the Pan Halls in the Old Saltworks.',
      'The party descends into the Old Saltworks, level 1.',
    ],
    [
      'stairs_up',
      'The party climbs into the Pan Halls in the Old Saltworks.',
      'The party climbs into the Old Saltworks, level 1.',
    ],
    [
      'trapdoor',
      'The party goes through a trapdoor into the Pan Halls in the Old Saltworks.',
      'The party goes through a trapdoor into the Old Saltworks, level 1.',
    ],
    [
      'chute',
      'The party slides down a chute into the Pan Halls in the Old Saltworks.',
      'The party slides down a chute into the Old Saltworks, level 1.',
    ],
    [
      'passage',
      'The party takes a passage into the Pan Halls in the Old Saltworks.',
      'The party takes a passage into the Old Saltworks, level 1.',
    ],
    [
      'trap',
      'A trap sends the party into the Pan Halls in the Old Saltworks.',
      'A trap sends the party into the Old Saltworks, level 1.',
    ],
    [
      'placed',
      'The party is moved to the Pan Halls in the Old Saltworks.',
      'The party is moved to the Old Saltworks, level 1.',
    ],
  ];

  it.each(rows)('words via %s for a named and an unnamed level', (via, named, unnamed) => {
    expect(text(entered('dungeon', 'saltworks', 2, via))).toBe(named);
    expect(text(entered('dungeon', 'saltworks', 1, via))).toBe(unnamed);
  });

  it('names each level in its own dungeon', () => {
    expect(text(entered('dungeon', 'gull', 2, 'entrance'))).toBe(
      'The party enters Upper Deck in the Gull Tower.',
    );
    expect(text(entered('dungeon', 'gull', 1, 'entrance'))).toBe('The party enters the Gull Tower, level 1.');
    expect(text(entered('dungeon', 'saltworks', 3, 'passage'))).toBe(
      'The party takes a passage into Catacombs in the Old Saltworks.',
    );
  });

  it("keeps the author's text after the line", () => {
    const gated = { ...entered('dungeon', 'saltworks', 2, 'entrance'), narrative: 'The gate swings open.' };
    expect(text(gated)).toBe('The party enters the Pan Halls in the Old Saltworks. The gate swings open.');
  });
});

describe('a rolled dungeon', () => {
  it('names the dungeon after its setting, with an article, and its levels by number', () => {
    // The server names an unnamed rolled dungeon after its setting, and a rolled level has no name.
    const ctx: TextContext = {
      ...emptyContext(),
      dungeons: { rolled: 'Temple' },
      levels: { 'rolled:2': '' },
    };
    const rolled = (kind: 'level' | 'dungeon', level: number, via: string) => ({
      ...entered(kind, 'rolled', level, via),
      display_name: 'Temple',
    });
    expect(text(rolled('dungeon', 1, 'entrance'), ctx)).toBe('The party enters the temple, level 1.');
    expect(text(rolled('level', 2, 'stairs_down'), ctx)).toBe('The party descends to level 2 of the temple.');
  });
});

describe('a line names only the levels its entry recorded', () => {
  /** A player view after the party has reached both levels of the Old Saltworks and learned their names. */
  const VIEW = {
    dungeons: [{ id: 'saltworks', name: 'The Old Saltworks' }],
    explored: [
      { dungeon_id: 'saltworks', level_number: 1, name: 'The Brine Galleries', areas: [] },
      { dungeon_id: 'saltworks', level_number: 2, name: 'The Pan Halls', areas: [] },
    ],
  };
  const entry = (levels?: Record<string, string>) => ({
    command_type: 'use_stairs',
    events: [entered('level', 'saltworks', 2, 'stairs_down')],
    names: {
      members: {},
      groups: {},
      monsters: {},
      items: {},
      dungeons: { saltworks: 'The Old Saltworks' },
      ...(levels === undefined ? {} : { levels }),
    },
  });
  const lines = (levels?: Record<string, string>) =>
    describeGameEntry(entry(levels), contextFromPlayerView(VIEW)).map((line) => line.text);

  it('reads a name the entry recorded', () => {
    expect(lines({ 'saltworks:2': 'The Pan Halls' })).toEqual([
      'The party descends to the Pan Halls in the Old Saltworks.',
    ]);
  });

  it('keeps an older line as it was when the party learns the name later', () => {
    // The view now names level 2, and the entry recorded no name for it.
    expect(lines()).toEqual(['The party descends to level 2 of the Old Saltworks.']);
    expect(lines({ 'saltworks:2': '' })).toEqual(['The party descends to level 2 of the Old Saltworks.']);
  });

  it('reads "level {n}" for a level the entry has no key for', () => {
    expect(lines({ 'saltworks:1': 'The Brine Galleries' })).toEqual([
      'The party descends to level 2 of the Old Saltworks.',
    ]);
  });
});

describe("a room line's detail names the level (F-06)", () => {
  function room(dungeon: string | null, level: number) {
    return {
      event_type: 'location_entered',
      code: 'exploration.location.entered',
      visibility: 'player',
      location_kind: 'area',
      location_id: 'warden_office',
      level_number: level,
      dungeon_id: dungeon,
      display_name: '',
      area_name: "Warden's office",
      narrative: null,
      via: null,
      transition_ref: null,
    } as unknown as Parameters<typeof describeEvent>[0];
  }

  it('names a named level and its dungeon', () => {
    expect(describeEvent(room('saltworks', 2), context()).detail).toBe(
      'The Pan Halls, a level of the Old Saltworks.',
    );
    expect(describeEvent(room('saltworks', 3), context()).detail).toBe(
      'Catacombs, a level of the Old Saltworks.',
    );
    expect(describeEvent(room('gull', 2), context()).detail).toBe('Upper Deck, a level of the Gull Tower.');
  });

  it('names an unnamed level by number', () => {
    expect(describeEvent(room('gull', 1), context()).detail).toBe('Level 1 of the Gull Tower.');
    expect(describeEvent(room('saltworks', 2), context({})).detail).toBe('Level 2 of the Old Saltworks.');
  });

  it('names the level alone when the event names no dungeon', () => {
    expect(describeEvent(room(null, 2), context()).detail).toBe('Level 2.');
  });
});

describe("the engine's messages name the level as the feed does (F-37, F-38)", () => {
  it('names a named level and keeps the number for an unnamed one', () => {
    expect(humanizeMessage('The party enters dungeon saltworks (level 2).', context())).toBe(
      'The party enters the Pan Halls in the Old Saltworks.',
    );
    expect(humanizeMessage('The party enters dungeon saltworks (level 1).', context())).toBe(
      'The party enters the Old Saltworks, level 1.',
    );
    expect(humanizeMessage('The party enters level saltworks (level 3).', context())).toBe(
      'The party reaches Catacombs in the Old Saltworks.',
    );
    expect(humanizeMessage('The party enters level gull (level 1).', context())).toBe(
      'The party reaches level 1 of the Gull Tower.',
    );
  });
});

describe('a level named the same as its dungeon is named once (ruling 97)', () => {
  const same = (level: string): TextContext => context({ ...LEVELS, 'saltworks:2': level });

  it('leaves the dungeon out of a level or dungeon line', () => {
    expect(text(entered('dungeon', 'saltworks', 2, 'entrance'), same('The Old Saltworks'))).toBe(
      'The party enters the Old Saltworks.',
    );
    expect(text(entered('level', 'saltworks', 2, 'stairs_down'), same('The Old Saltworks'))).toBe(
      'The party descends to the Old Saltworks.',
    );
  });

  it('compares the names without regard to capitals or a leading "The"', () => {
    expect(text(entered('level', 'saltworks', 2, 'placed'), same('old saltworks'))).toBe(
      'The party is moved to old saltworks.',
    );
  });

  it('keeps the dungeon for a different name', () => {
    expect(text(entered('level', 'saltworks', 2, 'trap'), same('The Old Salt Pans'))).toBe(
      'A trap sends the party to the Old Salt Pans in the Old Saltworks.',
    );
  });

  it("names the level once in bxapi's messages", () => {
    expect(humanizeMessage('The party enters dungeon saltworks (level 2).', same('The Old Saltworks'))).toBe(
      'The party enters the Old Saltworks.',
    );
    expect(humanizeMessage('The party enters level saltworks (level 2).', same('OLD SALTWORKS'))).toBe(
      'The party reaches OLD SALTWORKS.',
    );
  });

  it("names the level once in a room line's detail", () => {
    const room = {
      event_type: 'location_entered',
      code: 'exploration.location.entered',
      visibility: 'player',
      location_kind: 'area',
      location_id: 'warden_office',
      level_number: 2,
      dungeon_id: 'saltworks',
      area_name: "Warden's office",
      via: null,
    } as unknown as Parameters<typeof describeEvent>[0];
    expect(describeEvent(room, same('The Old Saltworks')).detail).toBe('The Old Saltworks.');
    expect(describeEvent(room, same('old saltworks')).detail).toBe('Old saltworks.');
    expect(describeEvent(room, same('The Old Salt Pans')).detail).toBe(
      'The Old Salt Pans, a level of the Old Saltworks.',
    );
  });
});

describe('the edges of a recorded name', () => {
  function room(level: string) {
    const event = {
      event_type: 'location_entered',
      code: 'exploration.location.entered',
      visibility: 'player',
      location_kind: 'area',
      location_id: 'warden_office',
      level_number: 2,
      dungeon_id: 'saltworks',
      area_name: "Warden's office",
      via: null,
    } as unknown as Parameters<typeof describeEvent>[0];
    return describeEvent(event, context({ ...LEVELS, 'saltworks:2': level }));
  }

  it("starts a room line's detail with a capital, and keeps the name's other capitals", () => {
    expect(room('the undercroft').detail).toBe('The undercroft, a level of the Old Saltworks.');
    expect(room('catacombs of the Old King').detail).toBe(
      'Catacombs of the Old King, a level of the Old Saltworks.',
    );
  });

  it('reads a name of spaces alone as no name', () => {
    expect(room('   ').detail).toBe('Level 2 of the Old Saltworks.');
    expect(text(entered('level', 'saltworks', 2, 'stairs_down'), context({ 'saltworks:2': ' \t ' }))).toBe(
      'The party descends to level 2 of the Old Saltworks.',
    );
  });

  it("doesn't take a level's name from the referee's adventure when the entry recorded none", () => {
    const referee = extendContextWithReferee(context({}), {
      adventure: {
        dungeons: [
          {
            id: 'saltworks',
            name: 'The Old Saltworks',
            levels: [{ number: 2, name: 'The Pan Halls', areas: [] }],
          },
        ],
      },
    });
    expect(text(entered('level', 'saltworks', 2, 'stairs_down'), referee)).toBe(
      'The party descends to level 2 of the Old Saltworks.',
    );
  });
});
