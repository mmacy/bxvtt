import { describe, expect, it } from 'vitest';
import { levelAndRoom, levelNamesOf, keyLevelHeading, pickerPlace, wayOutPlace } from './levelNames';
import type { Adventure } from './adventure';

/** The Old Saltworks with a named level 2 and an unnamed level 1, and the Gull Tower with one unnamed level. */
function adventure(dungeons: 'both' | 'saltworks'): Adventure {
  const saltworks = {
    id: 'saltworks',
    name: 'The Old Saltworks',
    levels: [
      { number: 1, name: '' },
      { number: 2, name: 'The Pan Halls' },
      { number: 3, name: 'The Old Saltworks' },
    ],
  };
  const tower = { id: 'tower', name: 'The Gull Tower', levels: [{ number: 1, name: '' }] };
  return { dungeons: dungeons === 'both' ? [saltworks, tower] : [saltworks] } as unknown as Adventure;
}

const pan = { dungeonId: 'saltworks', levelNumber: 2 };
const brine = { dungeonId: 'saltworks', levelNumber: 1 };
const tower = { dungeonId: 'tower', levelNumber: 1 };

describe('the Key’s level heading', () => {
  it('heads a named level with its name and puts its number in the muted line', () => {
    expect(keyLevelHeading(levelNamesOf(adventure('saltworks')), pan)).toEqual({
      heading: 'The Pan Halls',
      muted: 'Level 2',
    });
  });

  it('names the dungeon in the muted line when the adventure has two', () => {
    expect(keyLevelHeading(levelNamesOf(adventure('both')), pan)).toEqual({
      heading: 'The Pan Halls',
      muted: 'The Old Saltworks, level 2',
    });
  });

  it('heads an unnamed level with its number, and with its dungeon when the adventure has two', () => {
    expect(keyLevelHeading(levelNamesOf(adventure('saltworks')), brine)).toEqual({
      heading: 'Level 1',
      muted: null,
    });
    expect(keyLevelHeading(levelNamesOf(adventure('both')), tower)).toEqual({
      heading: 'The Gull Tower, level 1',
      muted: null,
    });
  });

  it('leaves the dungeon out of the muted line for a level named the same as its dungeon', () => {
    expect(
      keyLevelHeading(levelNamesOf(adventure('both')), { dungeonId: 'saltworks', levelNumber: 3 }),
    ).toEqual({
      heading: 'The Old Saltworks',
      muted: 'Level 3',
    });
  });
});

describe('the Act tab’s place', () => {
  it('joins the level and the room, or the unkeyed square', () => {
    const names = levelNamesOf(adventure('saltworks'));
    expect(levelAndRoom(names, pan, 'Warden’s office')).toBe('The Pan Halls, Warden’s office');
    expect(levelAndRoom(names, brine, null)).toBe('Level 1, unkeyed square');
  });

  it('names the dungeon after the level when the adventure has two', () => {
    const names = levelNamesOf(adventure('both'));
    expect(levelAndRoom(names, pan, 'Warden’s office')).toBe(
      'The Pan Halls in the Old Saltworks, Warden’s office',
    );
    expect(levelAndRoom(names, tower, null)).toBe('Level 1 in the Gull Tower, unkeyed square');
  });
});

describe('an area picker’s secondary text', () => {
  it('adds the number to a named level and leaves an unnamed level as it is', () => {
    const names = levelNamesOf(adventure('saltworks'));
    expect(pickerPlace(names, pan)).toBe('The Pan Halls, level 2');
    expect(pickerPlace(names, brine)).toBe('Level 1');
  });

  it('names the dungeon after the level when the adventure has two', () => {
    const names = levelNamesOf(adventure('both'));
    expect(pickerPlace(names, pan)).toBe('The Pan Halls in the Old Saltworks, level 2');
    expect(pickerPlace(names, tower)).toBe('Level 1 in the Gull Tower');
  });
});

describe('where a way out leads', () => {
  it('names the level and the room, with no dungeon on the same dungeon', () => {
    const names = levelNamesOf(adventure('both'));
    expect(wayOutPlace(names, 'saltworks', pan, 'Stair foot')).toBe('The Pan Halls, Stair foot');
    expect(wayOutPlace(names, 'saltworks', brine, null)).toBe('Level 1, unkeyed square');
  });

  it('names the dungeon after the level on a way to another dungeon', () => {
    const names = levelNamesOf(adventure('both'));
    expect(wayOutPlace(names, 'saltworks', tower, 'Stair foot')).toBe(
      'Level 1 in the Gull Tower, Stair foot',
    );
    expect(wayOutPlace(names, 'tower', pan, 'Stair foot')).toBe(
      'The Pan Halls in the Old Saltworks, Stair foot',
    );
  });

  it('names a level once when it is named the same as its dungeon', () => {
    const names = levelNamesOf(adventure('both'));
    expect(wayOutPlace(names, 'tower', { dungeonId: 'saltworks', levelNumber: 3 }, 'Hall')).toBe(
      'The Old Saltworks, Hall',
    );
  });
});
