import { describe, expect, it } from 'vitest';
import { memberTest, redactForPlayers, type GameEvent } from '../protocol';
import {
  areaPlace,
  describeEvent,
  describeEvents,
  emptyContext,
  extendContextWithNames,
  itemList,
  itemName,
  stripAreaKey,
  type TextContext,
} from './index';

// Wording of the feed lines in mmacy/bxvtt#99: numbered area names, groups with one label, experience points,
// possessive item names, trapdoors, and fatigue.

function context(): TextContext {
  const ctx = emptyContext();
  ctx.members['character-0001'] = { name: 'Wren' };
  ctx.dungeons.priory = 'The priory on the Holm';
  ctx.areas = {
    'priory:1:kitchen': '4. Old kitchen',
    'priory:1:hall': '11. Hall of statues',
    'priory:1:warren': '11a. Drain Folk warren',
    'priory:1:post': 'Guard post (5)',
    'priory:1:key_only': '12.',
    'priory:1:plain': 'Gatehouse stair',
  };
  return extendContextWithNames(ctx, {
    jewel_box: "Morla's jewel box",
    strongbox: "Miller Aske's strongbox",
    ring: "abbot's ring",
    lamp: 'Moonstone lamp',
  });
}

function entered(areaId: string): GameEvent {
  return {
    event_type: 'location_entered',
    code: 'exploration.location.entered',
    visibility: 'player',
    location_kind: 'area',
    location_id: areaId,
    dungeon_id: 'priory',
    level_number: 1,
  } as unknown as GameEvent;
}

function text(event: GameEvent): string {
  return describeEvent(event, context()).text;
}

describe('an area with a key number (F-1)', () => {
  it('leaves the key out of the sentence', () => {
    expect(text(entered('kitchen'))).toBe('The party enters the old kitchen.');
    expect(text(entered('hall'))).toBe('The party enters the hall of statues.');
    expect(text(entered('warren'))).toBe('The party enters the Drain Folk warren.');
    expect(text(entered('post'))).toBe('The party enters the guard post.');
    expect(text(entered('plain'))).toBe('The party enters the gatehouse stair.');
  });

  it('keeps a name that is only a key as written', () => {
    expect(text(entered('key_only'))).toBe('The party enters 12.');
    expect(stripAreaKey('12.')).toBe('12.');
    expect(stripAreaKey('(5)')).toBe('(5)');
    expect(areaPlace('(5)')).toBe('(5)');
    expect(areaPlace('12.')).toBe('12');
  });

  it('strips a leading or trailing key', () => {
    expect(stripAreaKey('4. Old kitchen')).toBe('Old kitchen');
    expect(stripAreaKey('11a) Crypt')).toBe('Crypt');
    expect(stripAreaKey('Guard post (5a)')).toBe('Guard post');
    expect(areaPlace('4. Old kitchen')).toBe('the old kitchen');
  });

  it('names the area of a trap the party found, in the same words', () => {
    const search = (reference: string) =>
      describeEvent(
        {
          event_type: 'search_completed',
          code: 'exploration.search.found',
          visibility: 'player',
          character_id: 'character-0001',
          kind: 'room_traps',
          found: [reference],
        } as unknown as GameEvent,
        { ...context(), areas: { ...context().areas, kitchen: '4. Old kitchen' } },
      ).text;
    expect(search('room_trap:kitchen:north')).toContain(
      'finds a trap in the old kitchen beyond the north door',
    );
  });

  it('names the area of a sprung trap without its key', () => {
    const ctx = { ...context(), areas: { ...context().areas, kitchen: '4. Old kitchen' } };
    const line = describeEvent(
      {
        event_type: 'trap',
        code: 'exploration.trap.sprung',
        visibility: 'player',
        character_id: 'character-0001',
        trap_ref: 'priory:1:kitchen',
        feature_id: null,
      } as unknown as GameEvent,
      ctx,
    );
    expect(line.detail).toBe('Trap: Old kitchen.');
  });

  it('writes a sprung trap in an area named only by its key without a doubled period', () => {
    const line = describeEvent(
      {
        event_type: 'trap',
        code: 'exploration.trap.sprung',
        visibility: 'player',
        character_id: 'character-0001',
        trap_ref: 'priory:1:key_only',
        feature_id: null,
      } as unknown as GameEvent,
      context(),
    );
    expect(line.detail).toBe('Trap: 12.');
  });
});

describe('an encounter with groups of one label (F-2)', () => {
  function started(labels: string[], plurals: string[], counts: number[]): GameEvent {
    return {
      event_type: 'encounter_started',
      code: 'encounter.started',
      visibility: 'player',
      monster_name: labels[0],
      monster_name_plural: plurals[0],
      count: counts.reduce((sum, n) => sum + n, 0),
      group_labels: labels,
      group_labels_plural: plurals,
      group_counts: counts,
      distance_feet: 30,
    } as unknown as GameEvent;
  }

  it('merges groups with one label into one count', () => {
    expect(text(started(['giant rat', 'giant rat'], ['giant rats', 'giant rats'], [1, 1]))).toBe(
      'The party meets 2 giant rats, 30 feet away.',
    );
    expect(text(started(['goblin', 'goblin'], ['goblins', 'goblins'], [2, 3]))).toBe(
      'The party meets 5 goblins, 30 feet away.',
    );
  });

  it('merges in first-appearance order and keeps other groups apart', () => {
    expect(
      text(started(['goblin', 'hobgoblin', 'goblin'], ['goblins', 'hobgoblins', 'goblins'], [2, 1, 3])),
    ).toBe('The party meets 5 goblins and a hobgoblin, 30 feet away.');
  });

  it('never merges a proper name', () => {
    expect(text(started(['Mag Corrie', 'goblin'], ['', 'goblins'], [1, 2]))).toBe(
      'The party meets Mag Corrie and 2 goblins, 30 feet away.',
    );
  });

  it('merges the groups the context knows for an event from before osrlib 2.7', () => {
    const ctx = context();
    ctx.groups['group-0001'] = { label: 'goblin', labelPlural: 'goblins', count: 2, size: 2 };
    ctx.groups['group-0002'] = { label: 'goblin', labelPlural: 'goblins', count: 3, size: 3 };
    const event = {
      event_type: 'encounter_started',
      code: 'encounter.started',
      visibility: 'player',
      monster_name: 'goblin',
      monster_name_plural: 'goblins',
      count: 5,
      distance_feet: 30,
    } as unknown as GameEvent;
    expect(describeEvent(event, ctx).text).toBe('The party meets 5 goblins, 30 feet away.');
  });

  it('reads the same through the player redaction', () => {
    const event = started(['goblin', 'goblin'], ['goblins', 'goblins'], [2, 3]);
    const redacted = redactForPlayers([event], [], memberTest(['character-0001'])).events;
    expect(describeEvents(redacted, context()).map((line) => line.text)).toEqual([
      'The party meets 5 goblins, 30 feet away.',
    ]);
  });
});

describe('experience points (F-4)', () => {
  function award(gained: number, modified: number, clamped = false): GameEvent {
    return {
      event_type: 'xp_awarded',
      code: 'xp.awarded',
      visibility: 'player',
      character_id: 'character-0001',
      award: modified,
      modified_award: modified,
      gained,
      clamped,
    } as unknown as GameEvent;
  }

  it('counts one experience point in the singular', () => {
    expect(text(award(1, 1))).toBe('Wren gains 1 experience point.');
    expect(text(award(2, 2))).toBe('Wren gains 2 experience points.');
  });

  it('counts the award of a capped gain the same way', () => {
    expect(text(award(1, 2, true))).toBe('Wren gains 1 of the 2 experience points awarded.');
    expect(text(award(0, 1, true))).toBe('Wren gains 0 of the 1 experience point awarded.');
  });
});

describe('an item whose name has a possessive (F-5)', () => {
  it('reads a capitalized possessive as written, with no article', () => {
    expect(itemName('jewel_box', context())).toBe("Morla's jewel box");
    expect(itemName('strongbox', context())).toBe("Miller Aske's strongbox");
    expect(
      describeEvent(
        {
          event_type: 'item_acquired',
          code: 'exploration.item.acquired',
          visibility: 'player',
          character_id: 'character-0001',
          item_ids: ['jewel_box'],
          origin: 'treasure',
        } as unknown as GameEvent,
        context(),
      ).text,
    ).toBe("Wren takes Morla's jewel box.");
  });

  it('keeps the article for a lower-case possessive and for other names', () => {
    expect(itemName('ring', context())).toBe("the abbot's ring");
    expect(itemName('lamp', context())).toBe('a moonstone lamp');
  });

  it('lists the item as written', () => {
    expect(itemList(['jewel_box', 'lamp'], context())).toEqual(["Morla's jewel box", 'a moonstone lamp']);
  });
});

describe('a trapdoor and a fatigued party (F-6, F-7)', () => {
  function level(via: string): GameEvent {
    return {
      event_type: 'location_entered',
      code: 'exploration.location.entered',
      visibility: 'player',
      location_kind: 'level',
      location_id: 'priory',
      dungeon_id: 'priory',
      level_number: 2,
      via,
    } as unknown as GameEvent;
  }

  it('words a trapdoor without a direction and keeps a trap as a trap', () => {
    expect(text(level('trapdoor'))).toBe(
      'The party goes through a trapdoor to level 2 of the priory on the Holm.',
    );
    expect(text(level('trap'))).toBe(
      'The party is swept away by a trap to level 2 of the priory on the Holm.',
    );
  });

  it('words a trapdoor into a dungeon the same way', () => {
    const event = {
      event_type: 'location_entered',
      code: 'exploration.location.entered',
      visibility: 'player',
      location_kind: 'dungeon',
      location_id: 'priory',
      dungeon_id: 'priory',
      level_number: 1,
      via: 'trapdoor',
    } as unknown as GameEvent;
    expect(text(event)).toBe('The party goes through a trapdoor into the priory on the Holm, level 1.');
  });

  it('states no penalty for fatigue', () => {
    const event = {
      event_type: 'fatigue',
      code: 'exploration.fatigue.gained',
      visibility: 'player',
    } as unknown as GameEvent;
    expect(text(event)).toBe('The party is fatigued until it rests.');
  });
});
