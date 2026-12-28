/**
 * What the party perceives where it stands, read from bxapi's player view. The player view decides what the party
 * knows and what it can reach. These functions only pick out the parts at the party's cell, so a screen can list
 * them. Whether a command works there is bxapi's decision, and its refusal explains why.
 */
import type {
  AreaGroupView,
  EnteredAreaView,
  MapFeatureView,
  PileView,
  TransitionView,
} from '@bxvtt/shared/bxapi';
import type { PlayerView } from '@bxvtt/shared/protocol';
import { placeKey } from './places';

/** A cell position: `[x, y]`. */
export type Cell = [number, number];

/** The kinds of feature that hold treasure. */
const CACHE_KINDS: ReadonlySet<MapFeatureView['kind']> = new Set(['treasure_cache', 'generated_cache']);

/** A feature of the player view where the party stands. */
export interface HereFeature {
  /** The `feature:` handle that `take_treasure`, `inspect_treasure`, `remove_treasure_trap`, and `use_feature` take. */
  id: string;
  kind: MapFeatureView['kind'];
  /**
   * The author's description as the latest view states it, or an empty string for a rolled cache. The text can
   * change with the state of the game, and no event says so, so a screen reads it from the latest view.
   */
  description: string;
  /** The feature's cell, or `null` for a feature of the whole area. */
  cell: Cell | null;
  areaId: string | null;
  /** The trap state the party knows, or `null` when it knows of no trap. */
  trapState: 'found' | 'sprung' | 'removed' | null;
  /** Whether the treasure commands accept the cache from where the party stands: its ID is in `features_here`. */
  inReach: boolean;
  /** Whether the party has emptied this cache (`MapFeatureView.emptied`). */
  emptied: boolean;
  /**
   * Whether the monsters the party met in the cache's area guard it (`MapFeatureView.guarded`), so the treasure
   * commands refuse it. A view from an older engine lacks the field, and reads as not guarded.
   */
  guarded: boolean;
  /**
   * What the party can do with the feature now (`MapFeatureView.uses`), in the author's order: each use's handle, label,
   * and price, and the rejections that `use_feature` would get. Empty for a feature the party can only read about.
   */
  uses: MapFeatureView['uses'];
}

/** What the party perceives on its current cell. */
export interface Here {
  dungeonId: string;
  levelNumber: number;
  position: Cell;
  /** Whether the game is in the exploring mode, the only mode in which bxapi lists what the party can reach. */
  exploring: boolean;
  /** The entered area that covers the party's cell, or `null` in a passage between areas. */
  area: EnteredAreaView | null;
  /** The treasure caches on the party's cell or in its area, emptied ones included, in the view's order. */
  caches: HereFeature[];
  /** The custom features and found construction tricks on the party's cell or in its area. */
  features: HereFeature[];
  /** The transitions on the party's cell. */
  transitions: TransitionView[];
  /** The state of the trap the party knows in its area (`EnteredAreaView.trap_state`), or `null`. */
  roomTrap: 'found' | 'sprung' | 'removed' | null;
  /** The pile dropped on the party's cell, which `take_treasure` takes with `feature_id: "pile"`, or `null`. */
  pile: PileView | null;
  /** Whether the party stands on the level's entrance. */
  atEntrance: boolean;
}

function sameCell(a: readonly number[] | null | undefined, b: readonly number[]): boolean {
  return a != null && a[0] === b[0] && a[1] === b[1];
}

/**
 * Reads what the party perceives where it stands.
 *
 * The result lists the features on the party's cell and the features of its area. A cache is in reach when its
 * ID is in the view's `features_here`, which bxapi fills only while the party explores.
 *
 * @param view - The player view.
 * @returns `null` in town, or before the view lists the party's level.
 */
export function partyHere(view: PlayerView): Here | null {
  const location = view.location;
  if (location.kind !== 'dungeon' || location.position == null) return null;
  const { dungeon_id: dungeonId, level_number: levelNumber } = location;
  if (dungeonId == null || levelNumber == null) return null;
  const position: Cell = [location.position[0], location.position[1]];
  const level = view.explored.find(
    (entry) => entry.dungeon_id === dungeonId && entry.level_number === levelNumber,
  );
  if (level === undefined) return null;
  const area = level.areas.find((entry) => entry.cells.some((cell) => sameCell(cell, position))) ?? null;
  const reach = new Set(view.features_here);
  const here: HereFeature[] = [];
  for (const feature of level.features) {
    const inReach = reach.has(feature.id);
    const inArea = feature.area_id != null && feature.area_id === area?.id;
    if (!inReach && !inArea && !sameCell(feature.cell, position)) continue;
    here.push({
      id: feature.id,
      kind: feature.kind,
      description: feature.description,
      cell: feature.cell == null ? null : [feature.cell[0], feature.cell[1]],
      areaId: feature.area_id ?? null,
      trapState: feature.trap_state ?? null,
      inReach,
      emptied: feature.emptied,
      guarded: feature.guarded === true,
      uses: feature.uses,
    });
  }
  const pileRef = `cell:${dungeonId}:${levelNumber}:${position[0]},${position[1]}`;
  const roomTrap = area?.trap_state;
  return {
    dungeonId,
    levelNumber,
    position,
    exploring: view.mode === 'exploring',
    area,
    caches: here.filter((feature) => CACHE_KINDS.has(feature.kind)),
    features: here.filter((feature) => !CACHE_KINDS.has(feature.kind)),
    transitions: level.transitions.filter((transition) => sameCell(transition.position, position)),
    roomTrap: roomTrap === 'found' || roomTrap === 'sprung' || roomTrap === 'removed' ? roomTrap : null,
    pile: view.piles[pileRef] ?? null,
    atEntrance: sameCell(level.entrance, position),
  };
}

/**
 * The pile of goods that the party stands on, in a dungeon or on a hex, or `null`. `take_treasure` takes it with
 * `feature_id: "pile"` in both.
 */
export function pileHere(view: PlayerView): PileView | null {
  if (view.location.kind === 'wilderness') return view.piles['pile'] ?? null;
  return partyHere(view)?.pile ?? null;
}

/** The caches the treasure commands accept where the party stands: in reach and not emptied. */
export function cachesToTake(here: Here | null): HereFeature[] {
  return (here?.caches ?? []).filter((cache) => cache.inReach && !cache.emptied);
}

/** The rejection `use_feature` gets for a feature the party can't reach from where it stands. */
const OUT_OF_REACH = 'exploration.feature.unknown';

/**
 * The features where the party stands that it can work with `use_feature`, such as a lever: each has a use, and no use's
 * rejections say the feature is out of reach. A feature elsewhere in the room isn't offered, as bxapi's client guide says,
 * and bxapi's refusal would say only that it isn't here.
 */
export function featuresToUse(here: Here | null): HereFeature[] {
  return (here?.features ?? []).filter(
    ({ uses }) =>
      uses.length > 0 && !uses.some((use) => use.rejections.some(({ code }) => code === OUT_OF_REACH)),
  );
}

/** The caches where the party stands that it hasn't emptied, in reach or not. */
export function cachesNotEmptied(here: Here | null): HereFeature[] {
  return (here?.caches ?? []).filter((cache) => !cache.emptied);
}

/**
 * The number of each rolled treasure (a cache with an empty description) in a list, counting only the rolled
 * ones, in list order, from 1.
 */
export function rolledTreasureNumbers(
  caches: readonly Pick<HereFeature, 'id' | 'description'>[],
): Map<string, number> {
  const numbers = new Map<string, number>();
  for (const cache of caches) {
    if (cache.description.trim() === '') numbers.set(cache.id, numbers.size + 1);
  }
  return numbers;
}

/**
 * The text of a treasure's row in a list: its description, "Treasure lies here." for the one rolled treasure, or
 * "Treasure 2 lies here." when the list has two or more rolled treasures.
 *
 * @param cache - The treasure.
 * @param list - Every treasure on the same list, in order.
 */
export function treasureRowText(
  cache: Pick<HereFeature, 'id' | 'description'>,
  list: readonly Pick<HereFeature, 'id' | 'description'>[],
): string {
  const description = cache.description.trim();
  if (description !== '') return description;
  const numbers = rolledTreasureNumbers(list);
  const n = numbers.get(cache.id);
  return numbers.size > 1 && n !== undefined ? `Treasure ${n} lies here.` : 'Treasure lies here.';
}

// What reads differently ---------------------------------------------------------------------------------------

/** The key under which the town's text is remembered. A dungeon's places use `placeKey`. */
export const TOWN_PLACE = 'town';

/** The text of one place, and of each thing in it, as a view states them. */
export interface PlaceText {
  /** The place's key: `placeKey` for a room, or {@link TOWN_PLACE}. */
  place: string;
  text: string;
  /** Each thing's description by its ID. */
  things: Readonly<Record<string, string>>;
  /** The handles of what the party can do with each thing, by the thing's ID. */
  uses: Readonly<Record<string, readonly string[]>>;
  /** How the room's calm groups read, or `''` when the view lists none. */
  groups: string;
}

/** What reads differently in a place from the last time this browser showed it. */
export interface PlaceNews {
  place: string;
  /** Whether the place's own text changed. */
  text: boolean;
  /** The IDs of the things whose text changed. */
  changed: readonly string[];
  /** The IDs of the things that weren't there before. */
  added: readonly string[];
  /** The handles of the uses that weren't on offer before, on a thing that was there. */
  uses: readonly string[];
  /** Whether the calm groups that the party left in the room read differently. */
  groups: boolean;
}

/** The descriptions of a place's things, and the handles of their uses, by the thing's ID. */
function thingTexts(
  things: readonly Pick<MapFeatureView, 'id' | 'description' | 'uses'>[],
): Pick<PlaceText, 'things' | 'uses'> {
  return {
    things: Object.fromEntries(things.map((thing) => [thing.id, thing.description])),
    uses: Object.fromEntries(
      things.flatMap(({ id, uses }) => (uses.length === 0 ? [] : [[id, uses.map((use) => use.id)]])),
    ),
  };
}

/**
 * The text of the place the party is in, or `null` where a place has none of its own, such as a passage between rooms.
 * bxapi can change the text of a room, a thing in it, or the town as the game goes on, and no event reports it, so the
 * screen compares this with what it showed last. Only the room's own things count, because the things on a square
 * without a room come and go as the party walks. An emptied treasure still has its row, and counts.
 *
 * @param view - The player view.
 */
export function placeText(view: PlayerView): PlaceText | null {
  if (view.location.kind === 'town')
    return { place: TOWN_PLACE, text: view.town_description, ...thingTexts(view.town_features), groups: '' };
  const here = partyHere(view);
  if (here === null || here.area === null) return null;
  const { id } = here.area;
  const things = [...here.caches, ...here.features].filter((thing) => thing.areaId === id);
  return {
    place: placeKey(here.dungeonId, here.levelNumber, id),
    text: here.area.description,
    ...thingTexts(things),
    groups: groupsText(here.area),
  };
}

/**
 * The calm groups that the party has met and left in a room. The view lists none while an encounter with them is open, and
 * a view recorded before osrlib 2.38 has no list.
 */
export function calmGroups(area: EnteredAreaView | null): readonly AreaGroupView[] {
  const groups: readonly AreaGroupView[] | undefined = area?.groups;
  return groups ?? [];
}

/** The mood, the number, and the author's line of the calm groups in a room, or `''` when the view lists none. */
function groupsText(area: EnteredAreaView): string {
  const groups = calmGroups(area);
  if (groups.length === 0) return '';
  return JSON.stringify([
    area.groups_description,
    ...groups.map(({ label, count, stance }) => [label, count, stance]),
  ]);
}

/**
 * Compares a place's text with what this browser showed there last. A thing or a use that has gone isn't reported, and
 * neither is a group that the party has just left: during its encounter the view lists none, so there is nothing to compare.
 *
 * @param before - The text last shown for the same place.
 * @param now - The text of the latest view.
 * @returns What reads differently, or `null` when nothing does.
 */
export function placeNews(before: PlaceText, now: PlaceText): PlaceNews | null {
  const ids = Object.keys(now.things);
  const added = ids.filter((id) => !(id in before.things));
  const changed = ids.filter((id) => id in before.things && before.things[id] !== now.things[id]);
  const uses = ids.flatMap((id) =>
    id in before.things ? (now.uses[id] ?? []).filter((use) => before.uses[id]?.includes(use) !== true) : [],
  );
  const text = before.text !== now.text;
  const groups = before.groups !== '' && now.groups !== '' && before.groups !== now.groups;
  if (!text && !groups && added.length === 0 && changed.length === 0 && uses.length === 0) return null;
  return { place: now.place, text, changed, added, uses, groups };
}
