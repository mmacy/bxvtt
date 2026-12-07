import { describe, expect, it } from 'vitest';
import { arrivalPlaces } from './arrival';
import { placeKey } from './places';

describe('placeKey', () => {
  it('tells a level change between two squares off every room apart from a step', () => {
    expect(placeKey('saltworks', 1, null)).not.toBe(placeKey('saltworks', 2, null));
    expect(placeKey('saltworks', 1, null)).not.toBe(placeKey('gull_tower', 1, null));
    expect(placeKey('saltworks', 1, 'B1')).not.toBe(placeKey('saltworks', 1, null));
    expect(placeKey('saltworks', 1, 'B1')).toBe(placeKey('saltworks', 1, 'B1'));
  });
});

describe('arrivalPlaces', () => {
  it('lists the dungeon, then the level, each under its name, and "Level N" for an unnamed level', () => {
    expect(
      arrivalPlaces({
        dungeon: { id: 'saltworks', name: 'The Old Saltworks', description: 'An adit.' },
        level: { dungeon_id: 'saltworks', level_number: 1, name: '', description: 'A gallery.' },
        area_id: null,
      }),
    ).toEqual([
      { name: 'The Old Saltworks', text: 'An adit.' },
      { name: 'Level 1', text: 'A gallery.' },
    ]);
  });

  it('leaves out a place whose text is empty or whitespace, and names a dungeon with no name', () => {
    expect(
      arrivalPlaces({
        dungeon: { id: 'temple', name: ' ', description: 'Columns.' },
        level: { dungeon_id: 'temple', level_number: 1, name: 'Crypt', description: ' \n ' },
        area_id: null,
      }),
    ).toEqual([{ name: 'The dungeon', text: 'Columns.' }]);
    expect(arrivalPlaces(null)).toEqual([]);
  });
});
