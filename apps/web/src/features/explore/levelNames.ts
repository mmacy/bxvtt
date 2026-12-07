/**
 * What the map calls a level and a dungeon: the level chip, the switcher's button and menu, the off-level banner, and
 * the ping announcement (`final/content.md` parts 2 and 3.11).
 *
 * A player, and a referee with the lens off, read level names from the player view alone, so a level the party
 * hasn't reached is never named. A referee with the lens on reads every level's name from the adventure document.
 */
import type { PlayerView } from '@bxvtt/shared/protocol';
import { levelInDungeon, levelInSentence, levelLabel, placeInSentence } from '@bxvtt/shared/text';
import type { MenuEntry, MenuMark } from '@/ui';
import { levelKey } from '@/map';
import { adventureDungeons, type LevelOption } from './levels';

/** The names the map's labels read, from one source. */
export interface LevelNames {
  /** Each named level's name, by level key such as `saltworks:2`. A level that isn't here has no name. */
  levels: ReadonlyMap<string, string>;
  /** Each dungeon's name, by dungeon ID. */
  dungeons: Readonly<Record<string, string>>;
  /**
   * Whether a label names the level's dungeon too, because two dungeons could be confused: for a referee with the
   * lens on, an adventure with two or more dungeons, and otherwise a party that knows two or more.
   */
  qualify: boolean;
}

/**
 * The names a player knows: each level on the party's map from `view.explored`, and each dungeon the party entered
 * from `view.dungeons`. `listed` adds the dungeon names the table's adventure listing already gives everyone, for a
 * dungeon the party hasn't entered.
 */
export function playerLevelNames(
  view: Pick<PlayerView, 'explored' | 'dungeons'>,
  listed: Readonly<Record<string, string>> = {},
): LevelNames {
  const levels = new Map<string, string>();
  for (const level of view.explored) {
    // A view that an older engine built, or a test's view, can lack the name.
    const name: unknown = level.name;
    if (typeof name === 'string' && name.trim() !== '') {
      levels.set(levelKey(level.dungeon_id, level.level_number), name);
    }
  }
  const dungeons: Record<string, string> = { ...listed };
  for (const dungeon of view.dungeons) dungeons[dungeon.id] = dungeon.name;
  const known = new Set([
    ...view.dungeons.map((dungeon) => dungeon.id),
    ...view.explored.map((level) => level.dungeon_id),
  ]);
  return { levels, dungeons, qualify: known.size > 1 };
}

/**
 * The names a referee with the lens on reads: every level and dungeon of the adventure document. A sample read from
 * its file can lack a level's `name`, which then counts as none.
 */
export function refereeLevelNames(document: Record<string, unknown> | null): LevelNames {
  const levels = new Map<string, string>();
  const dungeons: Record<string, string> = {};
  const adventure = adventureDungeons(document);
  for (const dungeon of adventure?.dungeons ?? []) {
    dungeons[dungeon.id] = dungeon.name;
    for (const level of dungeon.levels) {
      const name: unknown = (level as { name?: unknown }).name;
      if (typeof name === 'string' && name.trim() !== '')
        levels.set(levelKey(dungeon.id, level.number), name);
    }
  }
  return { levels, dungeons, qualify: (adventure?.dungeons.length ?? 0) > 1 };
}

/** A level as the labels need it. */
export interface LevelPlace {
  dungeonId: string;
  levelNumber: number;
}

function nameOf(names: LevelNames, place: LevelPlace): string | undefined {
  return names.levels.get(levelKey(place.dungeonId, place.levelNumber));
}

/** The level's label: its name as written, or "Level 2". */
export function mapLevelLabel(names: LevelNames, place: LevelPlace): string {
  return levelLabel(nameOf(names, place), place.levelNumber);
}

/** The level's name inside a sentence: "the Pan Halls", "Catacombs", or "level 2". */
export function mapLevelInSentence(names: LevelNames, place: LevelPlace): string {
  return levelInSentence(nameOf(names, place), place.levelNumber);
}

/** A dungeon's name where it leads a label, such as a menu group's label, or "The dungeon" when it has none. */
export function dungeonLabel(names: LevelNames, dungeonId: string): string {
  const name = names.dungeons[dungeonId]?.trim() ?? '';
  return name === '' ? 'The dungeon' : name;
}

/** A dungeon's name inside a sentence, such as "the Old Saltworks", or "the dungeon" when it has none. */
export function dungeonInSentence(names: LevelNames, dungeonId: string): string {
  const name = names.dungeons[dungeonId]?.trim() ?? '';
  return name === '' ? 'the dungeon' : placeInSentence(name);
}

/**
 * The label of the map's level chip and the switcher's button (M-01, M-02): the level's label, followed by its
 * dungeon when two dungeons could be confused, such as "The Pan Halls in the Old Saltworks". The level leads, so an
 * ellipsis that cuts the label keeps it. A level named the same as its dungeon is named once.
 */
export function qualifiedLevelLabel(names: LevelNames, place: LevelPlace): string {
  if (!names.qualify) return mapLevelLabel(names, place);
  // The shared rule joins a level to its dungeon, so the referee's lists and the map name a level the same way.
  return levelInDungeon(
    { name: nameOf(names, place), number: place.levelNumber },
    names.dungeons[place.dungeonId] ?? '',
  );
}

/**
 * The off-level banner's sentence, naming where the party is while the map shows another level (M-08, M-09).
 *
 * @param shownDungeonId - The dungeon of the level the map shows.
 * @param party - The level the party stands on.
 */
export function offLevelText(names: LevelNames, shownDungeonId: string, party: LevelPlace): string {
  if (party.dungeonId !== shownDungeonId) {
    return `The party is in another dungeon, ${dungeonInSentence(names, party.dungeonId)}.`;
  }
  return nameOf(names, party) === undefined
    ? `The party is on level ${party.levelNumber}.`
    : `The party is on another level, ${mapLevelInSentence(names, party)}.`;
}

/**
 * What a screen reader hears when someone else pings the map (A-05, A-07): where the ping is, when it isn't on the
 * level the map shows. It compares the dungeon as well as the level number.
 *
 * @param who - The member's name.
 * @param shown - The level the map shows, or `null` when it shows none.
 * @param ping - The level of the ping.
 */
export function pingText(names: LevelNames, who: string, shown: LevelPlace | null, ping: LevelPlace): string {
  if (shown === null) return `${who} pinged the map.`;
  if (ping.dungeonId !== shown.dungeonId) {
    return `${who} pinged the map in another dungeon, ${dungeonInSentence(names, ping.dungeonId)}.`;
  }
  if (ping.levelNumber === shown.levelNumber) return `${who} pinged the map.`;
  return nameOf(names, ping) === undefined
    ? `${who} pinged the map on level ${ping.levelNumber}.`
    : `${who} pinged the map on another level, ${mapLevelInSentence(names, ping)}.`;
}

/** What the switcher's menu needs to know about each level beyond its name. */
export interface SwitcherOptions {
  /** The key of the level the map shows. */
  viewedKey: string;
  /** The icon for how a level is lit, or `null` for none. */
  lightMark: (option: LevelOption) => MenuMark | null;
  /** Whether a level is one the party hasn't reached, which a referee with the lens on sees marked. */
  unvisited: (option: LevelOption) => boolean;
  onSelect: (option: LevelOption) => void;
}

/** The mark on a level the party hasn't reached, in a referee's menu with the lens on (M-07). */
export const UNVISITED_MARK: MenuMark = { icon: 'eye-off', label: 'Unvisited' };

/**
 * The switcher's menu: one group per dungeon, even when there is only one, under the dungeon's name (M-04). The
 * party's dungeon comes first, and each group lists its levels by number. A named level shows its number as muted
 * text, and an unnamed level shows none (M-05). The party's level reads "{label} (party)" (M-06).
 */
export function switcherEntries(
  levels: readonly LevelOption[],
  names: LevelNames,
  options: SwitcherOptions,
): MenuEntry[] {
  const groups = new Map<string, LevelOption[]>();
  for (const level of levels) {
    const group = groups.get(level.dungeonId);
    if (group) group.push(level);
    else groups.set(level.dungeonId, [level]);
  }
  const entries: MenuEntry[] = [];
  for (const [dungeonId, group] of groups) {
    if (entries.length > 0) entries.push({ type: 'separator' });
    entries.push({ type: 'label', label: dungeonLabel(names, dungeonId) });
    for (const level of [...group].sort((a, b) => a.levelNumber - b.levelNumber)) {
      const label = mapLevelLabel(names, level);
      const named = nameOf(names, level) !== undefined;
      const marks: MenuMark[] = [];
      const light = options.lightMark(level);
      if (light) marks.push(light);
      if (options.unvisited(level)) marks.push(UNVISITED_MARK);
      entries.push({
        type: 'checkbox',
        label: level.partyHere ? `${label} (party)` : label,
        ...(named ? { secondary: `Level ${level.levelNumber}` } : {}),
        checked: level.key === options.viewedKey,
        onCheckedChange: () => options.onSelect(level),
        ...(marks.length > 0 ? { after: marks } : {}),
      });
    }
  }
  return entries;
}
