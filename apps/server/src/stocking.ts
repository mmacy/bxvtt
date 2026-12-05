import type { GeneratedAdventureResponse } from '@bxvtt/shared/bxapi';
import { ROLLED_NAME_MAX, type Stocking, type StockingRoom } from '@bxvtt/shared/protocol';
import { prettifyId } from '@bxvtt/shared/text';

/**
 * A setting's name as the lobby and the feed show it: the SRD's name before any parenthesis, such as "Settlement"
 * for "Settlement (e.g. stronghold, city)".
 *
 * @param name - The name from bxapi's dungeon setting table.
 */
export function settingName(name: string): string {
  const cut = name.indexOf(' (');
  return (cut < 0 ? name : name.slice(0, cut)).trim();
}

/**
 * The name of a rolled dungeon whose referee left the name empty: the setting's name, or, when the table already
 * has an adventure of that name, the setting near the town ("Temple near Hollin"), and then that name with a
 * number. When the town makes the name longer than a referee could type, the number goes after the setting's name
 * instead ("Temple 2"). Names that differ only in case count as the same name.
 *
 * @param setting - The setting's name, cut before any parenthesis.
 * @param town - The town's name.
 * @param taken - The names of the table's adventures.
 */
export function defaultDungeonName(setting: string, town: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((name) => name.toLowerCase()));
  const free = (name: string) => !used.has(name.toLowerCase());
  if (free(setting)) return setting;
  const near = `${setting} near ${town}`;
  if (near.length <= ROLLED_NAME_MAX && free(near)) return near;
  for (let number = 2; ; number += 1) {
    const numbered = `${near} ${number}`;
    const name = numbered.length <= ROLLED_NAME_MAX ? numbered : `${setting} ${number}`;
    if (free(name)) return name;
  }
}

/**
 * Builds the stocking of a rolled dungeon from bxapi's generator response: each room of each level, in the
 * document's area order, with what the dice put there.
 *
 * The document is what the table plays, so every fact that the document states comes from it: the monsters of a
 * room's keyed encounter, and whether the room holds treasure. The engine's report of each room says what the
 * stocking dice gave before the hidden rooms got their treasure, and it gives the lair no row at all. The report
 * supplies only what the document doesn't state by room: the kind of room, an NPC party (which the document keeps in
 * a trigger) and the treasure it carries, and a trap room's example trap.
 *
 * @param response - bxapi's response to `POST /v1/generate/adventure`, with the document as the server will store it.
 * @param trapNames - The names of the SRD's example room traps, by ID.
 */
export function buildStocking(
  response: GeneratedAdventureResponse,
  trapNames: ReadonlyMap<string, string>,
): Stocking {
  const dungeon = response.document.payload.dungeons[0];
  const levels = (dungeon?.levels ?? []).map((level, index) => {
    const stocked = new Map((response.levels[index]?.rooms ?? []).map((room) => [room.area_id, room]));
    const hidden = new Set(response.hidden_room_ids[index] ?? []);
    const lairId = response.lair_room_ids[index] ?? null;
    const rooms = level.areas.map((area): StockingRoom => {
      const stock = stocked.get(area.id)?.stocked ?? null;
      const trapId = stocked.get(area.id)?.trap_example ?? null;
      const encounter = area.encounter ?? null;
      const npcParty = (stock?.npc_party ?? null) !== null;
      const lair = area.id === lairId;
      return {
        area_id: area.id,
        name: area.name,
        contents: lair ? 'lair' : (stock?.contents ?? 'empty'),
        monsters: (encounter?.monsters ?? []).map((monster) => ({
          template_id: monster.template_id,
          count_fixed: monster.count_fixed ?? null,
          count_dice: monster.count_dice ?? null,
        })),
        npc_party: npcParty,
        treasure:
          (area.treasure ?? null) !== null ||
          encounter?.hoard === true ||
          (npcParty && stock?.treasure_present === true),
        trap_example:
          lair || trapId === null ? null : { id: trapId, name: trapNames.get(trapId) ?? prettifyId(trapId) },
        hidden: hidden.has(area.id),
      };
    });
    return { number: level.number, rooms };
  });
  return {
    setting: { id: response.setting.id, name: settingName(response.setting.name) },
    dungeon_id: dungeon?.id ?? '',
    levels,
  };
}
