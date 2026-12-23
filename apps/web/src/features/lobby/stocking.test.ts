import type { StockingLevel, StockingRoom } from '@bxvtt/shared/protocol';
import { describe, expect, it } from 'vitest';
import { settingLabel } from './rollValues';
import { roomNotes, stockingCounts } from './stocking';

function room(overrides: Partial<StockingRoom>): StockingRoom {
  return {
    area_id: '1',
    name: '1-1',
    contents: 'empty',
    monsters: [],
    npc_party: false,
    treasure: false,
    trap_example: null,
    hidden: false,
    ...overrides,
  };
}

describe('the stocking text', () => {
  it('counts a level by kind, in order, and leaves out a kind with no rooms', () => {
    const level: StockingLevel = {
      number: 1,
      rooms: [
        room({ contents: 'empty' }),
        room({ contents: 'monster' }),
        room({ contents: 'monster' }),
        room({ contents: 'lair' }),
        room({ contents: 'trap' }),
      ],
    };
    expect(stockingCounts(level)).toBe('5 rooms: 1 lair, 2 with monsters, 1 trap, 1 empty.');
  });

  it('names the monsters by count, one, or dice, and a trap by its example', () => {
    expect(
      roomNotes(
        room({
          contents: 'monster',
          monsters: [
            { template_id: 'stirge', count_fixed: 9, count_dice: null },
            { template_id: 'goblin', count_fixed: null, count_dice: '2d4' },
          ],
        }),
      ),
    ).toBe('9 stirges, 2d4 goblins');
    expect(
      roomNotes(
        room({ contents: 'lair', monsters: [{ template_id: 'ogre', count_fixed: 1, count_dice: null }] }),
      ),
    ).toBe('1 ogre');
    expect(roomNotes(room({ contents: 'monster', npc_party: true }))).toBe('NPC adventurers');
    expect(roomNotes(room({ contents: 'trap', trap_example: { id: 'pit', name: 'Pit' } }))).toBe('Pit');
    expect(roomNotes(room({ contents: 'special' }))).toBe('');
  });

  it('cuts a setting before its parenthesis', () => {
    expect(settingLabel('Settlement (e.g. stronghold, city)')).toBe('Settlement');
    expect(settingLabel('Temple')).toBe('Temple');
  });
});
