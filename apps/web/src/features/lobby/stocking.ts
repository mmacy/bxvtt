/**
 * Text for a rolled dungeon's stocking in the lobby: the counts of a level's rooms, a room's notes, and its badges.
 */
import type { StockingContents, StockingLevel, StockingRoom } from '@bxvtt/shared/protocol';
import { formatDice, monsterTemplateLabels, prettifyId } from '@bxvtt/shared/text';
import type { BadgeTone } from '@/ui';

/** The order the counts list the kinds of room in. */
const COUNT_ORDER: StockingContents[] = ['lair', 'monster', 'trap', 'special', 'empty'];

/** One kind's count, such as "4 with monsters". */
function countOf(contents: StockingContents, count: number): string {
  switch (contents) {
    case 'lair':
      return count === 1 ? '1 lair' : `${count} lairs`;
    case 'monster':
      return `${count} with monsters`;
    case 'trap':
      return count === 1 ? '1 trap' : `${count} traps`;
    case 'special':
      return `${count} special`;
    case 'empty':
      return `${count} empty`;
  }
}

/**
 * The line that counts a level's rooms by what they hold, such as "13 rooms: 1 lair, 4 with monsters, 2 traps,
 * 3 special, 3 empty." A kind with no rooms is left out.
 *
 * @param level - The level's stocking.
 */
export function stockingCounts(level: StockingLevel): string {
  const total = level.rooms.length;
  const parts = COUNT_ORDER.map((contents) => {
    const count = level.rooms.filter((room) => room.contents === contents).length;
    return count === 0 ? null : countOf(contents, count);
  }).filter((part): part is string => part !== null);
  return `${total} ${total === 1 ? 'room' : 'rooms'}: ${parts.join(', ')}.`;
}

/** The badge word for what a room holds. */
export const CONTENTS_LABEL: Record<StockingContents, string> = {
  empty: 'Empty',
  monster: 'Monster',
  special: 'Special',
  trap: 'Trap',
  lair: 'Lair',
};

/** The badge tone for what a room holds. */
export const CONTENTS_TONE: Record<StockingContents, BadgeTone> = {
  empty: 'neutral',
  monster: 'danger',
  special: 'referee',
  trap: 'warning',
  lair: 'danger',
};

/** A number of one monster, such as "9 stirges", "1 ogre", or "2d4 goblins". */
function monsterText(monster: StockingRoom['monsters'][number]): string {
  const labels = monsterTemplateLabels(monster.template_id);
  const one = labels?.label ?? prettifyId(monster.template_id).toLowerCase();
  const many = labels?.labelPlural ?? `${one}s`;
  if (monster.count_fixed !== null) return `${monster.count_fixed} ${monster.count_fixed === 1 ? one : many}`;
  if (monster.count_dice !== null) return `${formatDice(monster.count_dice)} ${many}`;
  return many;
}

/**
 * A room's notes: who is in a monster room or the lair, or a trap room's example trap. A special or empty room has
 * none.
 *
 * @param room - The room's stocking.
 */
export function roomNotes(room: StockingRoom): string {
  if (room.contents === 'trap') return room.trap_example?.name ?? '';
  if (room.contents !== 'monster' && room.contents !== 'lair') return '';
  const parts = room.monsters.map(monsterText);
  if (room.npc_party) parts.push('NPC adventurers');
  return parts.join(', ');
}

/** Whether a level has a special room, for the hint about describing them. */
export function hasSpecialRoom(level: StockingLevel): boolean {
  return level.rooms.some((room) => room.contents === 'special');
}

/**
 * A setting's name before any parenthesis, such as "Settlement" for "Settlement (e.g. stronghold, city)".
 *
 * @param name - The name from the dungeon setting table.
 */
export function settingLabel(name: string): string {
  const cut = name.indexOf(' (');
  return (cut < 0 ? name : name.slice(0, cut)).trim();
}
