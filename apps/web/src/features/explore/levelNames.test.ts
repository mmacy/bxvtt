import { describe, expect, it, vi } from 'vitest';
import { exploredLevel } from '@/app/testing/views';
import {
  UNVISITED_MARK,
  dungeonInSentence,
  offLevelText,
  pingText,
  playerLevelNames,
  qualifiedLevelLabel,
  refereeLevelNames,
  switcherEntries,
  type LevelNames,
} from './levelNames';
import type { LevelOption } from './levels';

const saltworks = { id: 'saltworks', name: 'The Old Saltworks', description: '' };
const gull = { id: 'gull_tower', name: 'The Gull Tower', description: '' };

/** A party that has reached two named levels of the saltworks and the unnamed first level of the tower. */
function twoDungeons(): LevelNames {
  return playerLevelNames({
    dungeons: [saltworks, gull],
    explored: [
      exploredLevel({ dungeon_id: 'saltworks', level_number: 1, name: 'The Brine Galleries' }),
      exploredLevel({ dungeon_id: 'saltworks', level_number: 2, name: 'The Pan Halls' }),
      exploredLevel({ dungeon_id: 'gull_tower', level_number: 1 }),
    ],
  });
}

function oneDungeon(): LevelNames {
  return playerLevelNames({
    dungeons: [saltworks],
    explored: [
      exploredLevel({ dungeon_id: 'saltworks', level_number: 2, name: 'The Pan Halls' }),
      exploredLevel({ dungeon_id: 'saltworks', level_number: 3 }),
    ],
  });
}

const pan = { dungeonId: 'saltworks', levelNumber: 2 };
const brine = { dungeonId: 'saltworks', levelNumber: 1 };
const tower = { dungeonId: 'gull_tower', levelNumber: 1 };

function option(dungeonId: string, levelNumber: number, partyHere = false): LevelOption {
  return { key: `${dungeonId}:${levelNumber}`, dungeonId, levelNumber, partyHere };
}

describe('the level chip and the switcher button (M-01, M-02)', () => {
  it('reads the level’s name, or its number, when the party knows one dungeon', () => {
    const names = oneDungeon();
    expect(qualifiedLevelLabel(names, pan)).toBe('The Pan Halls');
    expect(qualifiedLevelLabel(names, { dungeonId: 'saltworks', levelNumber: 3 })).toBe('Level 3');
  });

  it('puts the level first and its dungeon after "in" when the party knows two dungeons', () => {
    const names = twoDungeons();
    expect(qualifiedLevelLabel(names, pan)).toBe('The Pan Halls in the Old Saltworks');
    expect(qualifiedLevelLabel(names, tower)).toBe('Level 1 in the Gull Tower');
  });

  it('gives a player no name for a level the party hasn’t reached', () => {
    expect(qualifiedLevelLabel(oneDungeon(), brine)).toBe('Level 1');
  });

  it('gives a referee with the lens on every level’s name, and names the dungeon when the adventure has two', () => {
    const names = refereeLevelNames({
      dungeons: [
        { id: 'saltworks', name: 'The Old Saltworks', levels: [{ number: 1, name: 'The Brine Galleries' }] },
        // A sample read from its file can lack a level's name.
        { id: 'gull_tower', name: 'The Gull Tower', levels: [{ number: 1 }] },
      ],
    });
    expect(qualifiedLevelLabel(names, brine)).toBe('The Brine Galleries in the Old Saltworks');
    expect(qualifiedLevelLabel(names, tower)).toBe('Level 1 in the Gull Tower');
  });

  it('names a level once when it has its dungeon’s name', () => {
    const names = (level: string) =>
      refereeLevelNames({
        dungeons: [
          { id: 'saltworks', name: 'The Old Saltworks', levels: [{ number: 1, name: level }] },
          { id: 'gull_tower', name: 'The Gull Tower', levels: [{ number: 1 }] },
        ],
      });
    expect(qualifiedLevelLabel(names('The Old Saltworks'), brine)).toBe('The Old Saltworks');
    expect(qualifiedLevelLabel(names('old saltworks'), brine)).toBe('old saltworks');
    expect(qualifiedLevelLabel(names('The Old Salt Pans'), brine)).toBe(
      'The Old Salt Pans in the Old Saltworks',
    );
  });
});

describe('the off-level banner (M-08, M-09)', () => {
  it('names another level of the same dungeon, with only a leading "The" lowered', () => {
    expect(offLevelText(twoDungeons(), 'saltworks', pan)).toBe(
      'The party is on another level, the Pan Halls.',
    );
    expect(offLevelText(twoDungeons(), 'saltworks', brine)).toBe(
      'The party is on another level, the Brine Galleries.',
    );
  });

  it('keeps the capitals of a name without "The"', () => {
    const names = playerLevelNames({
      dungeons: [saltworks],
      explored: [exploredLevel({ dungeon_id: 'saltworks', level_number: 3, name: 'Catacombs' })],
    });
    expect(offLevelText(names, 'saltworks', { dungeonId: 'saltworks', levelNumber: 3 })).toBe(
      'The party is on another level, Catacombs.',
    );
  });

  it('numbers an unnamed level', () => {
    expect(offLevelText(oneDungeon(), 'saltworks', { dungeonId: 'saltworks', levelNumber: 3 })).toBe(
      'The party is on level 3.',
    );
  });

  it('names the other dungeon when the party is in one', () => {
    expect(offLevelText(twoDungeons(), 'saltworks', tower)).toBe(
      'The party is in another dungeon, the Gull Tower.',
    );
    expect(offLevelText(twoDungeons(), 'gull_tower', pan)).toBe(
      'The party is in another dungeon, the Old Saltworks.',
    );
  });
});

describe('the ping announcement (A-05, A-07)', () => {
  it('says nothing about the place of a ping on the level shown', () => {
    expect(pingText(twoDungeons(), 'Ruth', pan, pan)).toBe('Ruth pinged the map.');
    expect(pingText(twoDungeons(), 'Ruth', null, pan)).toBe('Ruth pinged the map.');
  });

  it('names another level of the same dungeon, or numbers it', () => {
    expect(pingText(twoDungeons(), 'Ruth', brine, pan)).toBe(
      'Ruth pinged the map on another level, the Pan Halls.',
    );
    expect(pingText(oneDungeon(), 'Ruth', pan, { dungeonId: 'saltworks', levelNumber: 3 })).toBe(
      'Ruth pinged the map on level 3.',
    );
  });

  it('compares the dungeon as well as the level number', () => {
    expect(pingText(twoDungeons(), 'Ruth', brine, tower)).toBe(
      'Ruth pinged the map in another dungeon, the Gull Tower.',
    );
  });
});

describe('the switcher’s menu (M-04 to M-07)', () => {
  const noMarks = { lightMark: () => null, unvisited: () => false, onSelect: () => {} };

  it('groups levels by dungeon, the party’s dungeon first, with a named level’s number as secondary text', () => {
    const entries = switcherEntries(
      [option('gull_tower', 1, true), option('saltworks', 2), option('saltworks', 1)],
      twoDungeons(),
      { ...noMarks, viewedKey: 'saltworks:2' },
    );
    expect(entries).toMatchObject([
      { type: 'label', label: 'The Gull Tower' },
      { type: 'checkbox', label: 'Level 1 (party)', checked: false },
      { type: 'separator' },
      { type: 'label', label: 'The Old Saltworks' },
      { type: 'checkbox', label: 'The Brine Galleries', secondary: 'Level 1', checked: false },
      { type: 'checkbox', label: 'The Pan Halls', secondary: 'Level 2', checked: true },
    ]);
    expect(entries[1]).not.toHaveProperty('secondary');
  });

  it('labels one dungeon’s group too, and calls an unnamed dungeon "The dungeon"', () => {
    const names: LevelNames = { levels: new Map(), dungeons: {}, qualify: false };
    const entries = switcherEntries([option('cave', 1, true), option('cave', 2)], names, {
      ...noMarks,
      viewedKey: 'cave:1',
    });
    expect(entries[0]).toEqual({ type: 'label', label: 'The dungeon' });
    expect(entries.filter((entry) => entry.type === 'separator')).toHaveLength(0);
  });

  it('marks an unvisited level after its light, and chooses the level', () => {
    const onSelect = vi.fn();
    const sun = { icon: 'sun' as const, label: 'Daylight' };
    const entries = switcherEntries([option('saltworks', 1, true), option('saltworks', 2)], twoDungeons(), {
      viewedKey: 'saltworks:1',
      lightMark: () => sun,
      unvisited: (level) => level.levelNumber === 2,
      onSelect,
    });
    const last = entries.at(-1);
    expect(last).toMatchObject({ after: [sun, UNVISITED_MARK] });
    expect(entries[1]).toMatchObject({ after: [sun] });
    if (last?.type === 'checkbox') last.onCheckedChange(true);
    expect(onSelect).toHaveBeenCalledWith(option('saltworks', 2));
  });
});

describe('the sources of names', () => {
  it('gives a referee with the lens on the name of a level the party hasn’t reached, from the document', () => {
    const document = {
      dungeons: [
        {
          id: 'saltworks',
          name: 'The Old Saltworks',
          levels: [
            { number: 1, name: 'The Brine Galleries' },
            { number: 3, name: 'Catacombs' },
          ],
        },
      ],
    };
    // The party has reached only the first level.
    const player = playerLevelNames({
      dungeons: [saltworks],
      explored: [exploredLevel({ dungeon_id: 'saltworks', level_number: 1, name: 'The Brine Galleries' })],
    });
    const catacombs = { dungeonId: 'saltworks', levelNumber: 3 };
    expect(qualifiedLevelLabel(player, catacombs)).toBe('Level 3');
    expect(qualifiedLevelLabel(refereeLevelNames(document), catacombs)).toBe('Catacombs');
  });

  it('treats a whitespace-only name as none from either source', () => {
    const player = playerLevelNames({
      dungeons: [saltworks],
      explored: [exploredLevel({ dungeon_id: 'saltworks', level_number: 2, name: '   ' })],
    });
    const referee = refereeLevelNames({
      dungeons: [{ id: 'saltworks', name: 'The Old Saltworks', levels: [{ number: 2, name: ' \t ' }] }],
    });
    expect(qualifiedLevelLabel(player, pan)).toBe('Level 2');
    expect(qualifiedLevelLabel(referee, pan)).toBe('Level 2');
    expect(offLevelText(player, 'saltworks', pan)).toBe('The party is on level 2.');
  });

  it('names a rolled dungeon as a sentence does', () => {
    const names: LevelNames = { levels: new Map(), dungeons: { rolled: 'Temple' }, qualify: true };
    expect(dungeonInSentence(names, 'rolled')).toBe('the temple');
    expect(qualifiedLevelLabel(names, { dungeonId: 'rolled', levelNumber: 1 })).toBe('Level 1 in the temple');
  });
});
