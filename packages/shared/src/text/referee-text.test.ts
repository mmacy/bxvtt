import { describe, expect, it } from 'vitest';
import { refereeTextLine } from './referee-text';

/** The counts of one row of the table in `final/content.md` part 5.4. */
function counts(sections: number, npcs: number, factions: number, withNotes: number, rooms: number) {
  return { sections, npcs, factions, rooms, rooms_with_notes: withNotes };
}

describe('refereeTextLine', () => {
  it.each([
    [counts(7, 12, 3, 21, 23), 'Referee text: 7 sections, 12 NPCs, 3 factions, notes on 21 of 23 rooms.'],
    [counts(7, 12, 3, 23, 23), 'Referee text: 7 sections, 12 NPCs, 3 factions, notes on all 23 rooms.'],
    [counts(7, 12, 3, 0, 23), 'Referee text: 7 sections, 12 NPCs, 3 factions, notes on 0 of 23 rooms.'],
    [counts(1, 1, 1, 1, 1), 'Referee text: 1 section, 1 NPC, 1 faction, notes on 1 room.'],
    [counts(0, 12, 3, 21, 23), 'Referee text: 12 NPCs, 3 factions, notes on 21 of 23 rooms.'],
    [counts(7, 0, 0, 21, 23), 'Referee text: 7 sections, notes on 21 of 23 rooms.'],
    [counts(0, 0, 3, 0, 23), 'Referee text: 3 factions, notes on 0 of 23 rooms.'],
    [counts(0, 0, 0, 21, 23), 'Referee text: notes on 21 of 23 rooms.'],
    [counts(2, 0, 0, 0, 1), 'Referee text: 2 sections, notes on 0 of 1 room.'],
  ])('writes the line for %o', (value, line) => {
    expect(refereeTextLine(value)).toBe(line);
  });

  it('writes no line when the author wrote no text for the referee', () => {
    expect(refereeTextLine(counts(0, 0, 0, 0, 23))).toBeNull();
    expect(refereeTextLine(counts(0, 0, 0, 0, 0))).toBeNull();
  });

  it('leaves the rooms out of an adventure with no rooms', () => {
    expect(refereeTextLine(counts(7, 12, 3, 0, 0))).toBe('Referee text: 7 sections, 12 NPCs, 3 factions.');
  });
});
