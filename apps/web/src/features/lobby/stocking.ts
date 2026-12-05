/**
 * Text for a rolled dungeon's stocking in the lobby: the counts of a level's rooms, a room's notes, and its badges,
 * and the level of the document that the map beside it draws.
 */
import type { RolledDungeon, StockingContents, StockingLevel, StockingRoom } from '@bxvtt/shared/protocol';
import { fromLevelSpec, type LevelMap, type LevelSpec } from '@/map';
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

/**
 * The `LevelSpec` of one level of a rolled dungeon, from its document, for the map beside the stocking. Returns
 * `null` when the document has no such level, and then the stocking shows without the map.
 *
 * @param rolled - The rolled dungeon: its document and its stocking.
 * @param levelNumber - The level's number, as the stocking lists it.
 */
export function levelSpecOf(rolled: RolledDungeon, levelNumber: number): LevelSpec | null {
  const payload: unknown = rolled.document['payload'];
  if (!isRecord(payload) || !Array.isArray(payload['dungeons'])) return null;
  const dungeon: unknown = payload['dungeons'].find(
    (candidate: unknown) => isRecord(candidate) && candidate['id'] === rolled.stocking.dungeon_id,
  );
  if (!isRecord(dungeon) || !Array.isArray(dungeon['levels'])) return null;
  const level: unknown = dungeon['levels'].find(
    (candidate: unknown) => isRecord(candidate) && candidate['number'] === levelNumber,
  );
  // bxapi wrote the document, so a level with its areas and edges is a `LevelSpec`.
  if (!isRecord(level) || !Array.isArray(level['areas']) || !isRecord(level['edges'])) return null;
  return level as unknown as LevelSpec;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The map of one level of a rolled dungeon, or `null` when the document has no such level or holds one the map
 * can't draw. Without it the stocking shows its table alone, as it does without a map.
 *
 * @param rolled - The rolled dungeon.
 * @param levelNumber - The level's number, as the stocking lists it.
 */
export function stockingMap(rolled: RolledDungeon, levelNumber: number): LevelMap | null {
  const spec = levelSpecOf(rolled, levelNumber);
  if (spec === null) return null;
  try {
    return fromLevelSpec(spec, { dungeonId: rolled.stocking.dungeon_id });
  } catch {
    return null;
  }
}

/** Whether the stocking step of a rolled dungeon shows a map: whether its first level can be drawn. */
export function hasStockingMap(rolled: RolledDungeon): boolean {
  const first = rolled.stocking.levels[0];
  return first !== undefined && stockingMap(rolled, first.number) !== null;
}
