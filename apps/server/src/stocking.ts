import type { GeneratedAdventureResponse } from '@bxvtt/shared/bxapi';
import type { Stocking, StockingRoom } from '@bxvtt/shared/protocol';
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
 * number.
 *
 * @param setting - The setting's name, cut before any parenthesis.
 * @param town - The town's name.
 * @param taken - The names of the table's adventures.
 */
export function defaultDungeonName(setting: string, town: string, taken: ReadonlySet<string>): string {
  if (!taken.has(setting)) return setting;
  const near = `${setting} near ${town}`;
  if (!taken.has(near)) return near;
  for (let number = 2; ; number += 1) {
    const numbered = `${near} ${number}`;
    if (!taken.has(numbered)) return numbered;
  }
}

/**
 * Builds the stocking of a rolled dungeon from bxapi's generator response: each room of each level, in the
 * document's area order, with what the dice put there. The lair, whose `stocked` is `null`, takes its monsters
 * from its area's keyed encounter and its treasure from that encounter's hoard.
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
      const room = stocked.get(area.id);
      const base = { area_id: area.id, name: area.name, hidden: hidden.has(area.id) };
      if (area.id === lairId) {
        const encounter = area.encounter ?? null;
        return {
          ...base,
          contents: 'lair',
          monsters: (encounter?.monsters ?? []).map((monster) => ({
            template_id: monster.template_id,
            count_fixed: monster.count_fixed ?? null,
            count_dice: monster.count_dice ?? null,
          })),
          npc_party: false,
          treasure: encounter?.hoard === true || (area.treasure ?? null) !== null,
          trap_example: null,
        };
      }
      const stock = room?.stocked ?? null;
      const trapId = room?.trap_example ?? null;
      return {
        ...base,
        contents: stock?.contents ?? 'empty',
        monsters: (stock?.encounter?.monsters ?? []).map((monster) => ({
          template_id: monster.template_id,
          count_fixed: monster.count_fixed ?? null,
          count_dice: monster.count_dice ?? null,
        })),
        npc_party: (stock?.npc_party ?? null) !== null,
        treasure: stock?.treasure_present === true,
        trap_example:
          trapId === null ? null : { id: trapId, name: trapNames.get(trapId) ?? prettifyId(trapId) },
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
