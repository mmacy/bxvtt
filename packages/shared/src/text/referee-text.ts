import type { RefereeTextCounts } from '../protocol/adventures';

/** `1 {one}` or `{n} {many}`. */
function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * The line that counts the text an adventure's author wrote for the referee, such as "Referee text: 7 sections,
 * 12 NPCs, 3 factions, notes on 21 of 23 rooms." It names each count that isn't 0, and the rooms whenever the
 * adventure has a room and another count isn't 0, so "notes on 0 of 72 rooms" shows a conversion that lost the
 * room keys.
 *
 * @param counts - The counts, from `referee_text` on a referee's adventure listing or a valid upload's check.
 * @returns The line, or `null` when the author wrote no text for the referee.
 */
export function refereeTextLine(counts: RefereeTextCounts): string | null {
  const { sections, npcs, factions, rooms, rooms_with_notes: withNotes } = counts;
  if (sections === 0 && npcs === 0 && factions === 0 && withNotes === 0) return null;
  const parts: string[] = [];
  if (sections > 0) parts.push(counted(sections, 'section', 'sections'));
  if (npcs > 0) parts.push(counted(npcs, 'NPC', 'NPCs'));
  if (factions > 0) parts.push(counted(factions, 'faction', 'factions'));
  if (rooms === 1) parts.push(withNotes === 1 ? 'notes on 1 room' : 'notes on 0 of 1 room');
  else if (rooms >= 2) {
    parts.push(
      withNotes === rooms ? `notes on all ${rooms} rooms` : `notes on ${withNotes} of ${rooms} rooms`,
    );
  }
  if (parts.length === 0) return null;
  return `Referee text: ${parts.join(', ')}.`;
}
