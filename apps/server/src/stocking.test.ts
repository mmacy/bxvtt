import { describe, expect, it } from 'vitest';
import { ROLLED_NAME_MAX } from '@bxvtt/shared/protocol';
import { defaultDungeonName } from './stocking';

describe('the default name of a rolled dungeon', () => {
  it('ignores case when it checks the names the table already has', () => {
    expect(defaultDungeonName('Natural caverns', 'Hollin', ['natural caverns'])).toBe(
      'Natural caverns near Hollin',
    );
    expect(
      defaultDungeonName('Temple', 'Hollin', ['Temple', 'TEMPLE NEAR HOLLIN', 'temple near hollin 2']),
    ).toBe('Temple near Hollin 3');
  });

  it('numbers the setting alone when the town would make the name too long', () => {
    const town = 'T'.repeat(ROLLED_NAME_MAX);
    expect(defaultDungeonName('Temple', town, ['Temple'])).toBe('Temple 2');
    expect(defaultDungeonName('Temple', town, ['Temple', 'temple 2'])).toBe('Temple 3');
  });

  it('keeps a near name that fits exactly, and numbers the setting alone after it', () => {
    const town = 'T'.repeat(ROLLED_NAME_MAX - 'Temple near '.length);
    const near = `Temple near ${town}`;
    expect(near).toHaveLength(ROLLED_NAME_MAX);
    expect(defaultDungeonName('Temple', town, ['Temple'])).toBe(near);
    expect(defaultDungeonName('Temple', town, ['Temple', near])).toBe('Temple 2');
  });
});
