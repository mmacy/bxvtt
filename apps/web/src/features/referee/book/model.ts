/**
 * The adventure module's pages, in the module's reading order: the overview, each referee section, the NPCs and
 * factions, the companions, the town, and each dungeon with its levels. A page with nothing to show is left out. Everything here
 * reads the adventure document and prints what its author wrote. None of it decides what the rules allow.
 */
import { adventureBookEntry, adventureBookPage } from '@/app';
import { levelIsDungeon, levelLabel, placeInSentence, roomNameAfterKey } from '@bxvtt/shared/text';
import {
  namedPlaces,
  townPeople,
  type Adventure,
  type AreaSpec,
  type CharacterSpec,
  type DungeonSpec,
  type LevelSpec,
  type RetainerCandidate,
} from '../model/adventure';
import { areaKeyLabel } from '@/map/model';
import { list, text, written } from './offered';

type RefereeSection = Adventure['referee_sections'][number];
type RosterEntry = Adventure['roster'][number];

/** The labels of the kinds of referee section, for a section with no title (content part 1.1). */
const KIND_LABELS: Readonly<Record<string, string>> = {
  background: 'Background',
  synopsis: 'Summary',
  running: 'Running the adventure',
  approach: 'Getting there',
  aftermath: 'Aftermath',
  other: 'Notes',
};

/** A section kind's label. A kind the module doesn't know reads "Notes", as `other` does. */
export function kindLabel(kind: unknown): string {
  return KIND_LABELS[text(kind)] ?? 'Notes';
}

/** The first six words of a text, with an ellipsis when it has more, which tell untitled sections apart. */
export function firstSixWords(value: string): string {
  const words = value
    .trim()
    .split(/\s+/)
    .filter((word) => word !== '');
  return words.length > 6 ? `${words.slice(0, 6).join(' ')}…` : words.join(' ');
}

/** "The dungeon" for a dungeon with no name. */
export function dungeonTitle(dungeon: DungeonSpec): string {
  return written(dungeon.name) ? text(dungeon.name) : 'The dungeon';
}

/**
 * The qualified level label: the level's label, and after it "in" and the dungeon's name in a sentence when the
 * adventure has two or more dungeons, so the level leads where a label is cut short ("The Pan Halls in the Old
 * Saltworks", "Level 1 in the Gull Tower").
 */
export function qualifiedLevelLabel(adventure: Adventure, dungeon: DungeonSpec, level: LevelSpec): string {
  const label = levelLabel(text(level.name), level.number);
  if (list(adventure.dungeons).length < 2 || levelIsDungeon(text(level.name), text(dungeon.name)))
    return label;
  const name = written(dungeon.name) ? placeInSentence(text(dungeon.name).trim()) : 'the dungeon';
  return `${label} in ${name}`;
}

/**
 * A room's key label and name, as its heading prints them: "5 Warden's office". A rolled room named only by its
 * key label prints the label alone, and one named by another key prints "2 Room 1-2" (see `roomNameAfterKey`).
 */
export function roomTitle(level: LevelSpec, area: AreaSpec): string {
  const label = areaKeyLabel(list(level.areas).indexOf(area));
  const name = roomNameAfterKey(label, text(area.name));
  return name === null ? label : `${label} ${name}`;
}

interface PageBase {
  /** The page's ID, from `adventureBookPage`. */
  id: string;
  /** The page's name in the contents, the find's results, and the links at the foot of a page. */
  label: string;
  /**
   * For one of two or more untitled sections of a kind, the first six words of its text, which tell it apart from
   * the others. Otherwise `null`.
   */
  secondary: string | null;
  /** The page's title, its `h2`. */
  title: string;
  /** The small line above the title, or `null`. */
  eyebrow: string | null;
  /** A level page sits under its dungeon in the contents. */
  nested: boolean;
  /** The number after the label in the contents, such as the roster's entries. */
  count: number | null;
}

export type BookPage =
  | (PageBase & { kind: 'overview' })
  | (PageBase & { kind: 'section'; section: RefereeSection })
  | (PageBase & { kind: 'roster'; roster: readonly RosterEntry[] })
  | (PageBase & { kind: 'companions'; characters: readonly CharacterSpec[] })
  | (PageBase & { kind: 'town' })
  | (PageBase & { kind: 'dungeon'; dungeon: DungeonSpec })
  | (PageBase & { kind: 'level'; dungeon: DungeonSpec; level: LevelSpec });

/** The adventure module of one adventure. */
export interface Book {
  adventure: Adventure;
  /** The adventure's name, the module's running title. */
  name: string;
  /** Every page, in the order of the contents. */
  pages: readonly BookPage[];
}

/** The pages of an adventure, in the order of the contents. */
export function buildBook(adventure: Adventure): Book {
  const pages: BookPage[] = [];
  const name = text(adventure.name);
  pages.push({
    kind: 'overview',
    id: adventureBookPage.overview,
    label: 'Overview',
    secondary: null,
    title: name,
    eyebrow: null,
    nested: false,
    count: null,
  });

  // A section with no text is left out, and so is its place among the untitled sections of its kind.
  const sections = list(adventure.referee_sections)
    .map((section, index) => ({ section, index }))
    .filter(({ section }) => written(section.text));
  const untitled = (section: RefereeSection) => !written(section.title);
  for (const { section, index } of sections) {
    const kind = kindLabel(section.kind);
    const twin =
      untitled(section) &&
      sections.filter(({ section: other }) => untitled(other) && kindLabel(other.kind) === kind).length > 1;
    const secondary = twin ? firstSixWords(text(section.text)) : null;
    const title = untitled(section) ? kind : text(section.title);
    // B-44: a titled section's kind over its title, except "Notes"; an untitled one's kind is its title already.
    const eyebrow = twin ? secondary : untitled(section) || kind === KIND_LABELS.other ? null : kind;
    pages.push({
      kind: 'section',
      id: adventureBookPage.section(index),
      label: title,
      secondary,
      title,
      eyebrow,
      nested: false,
      count: null,
      section,
    });
  }

  const roster = list(adventure.roster);
  if (roster.length > 0) {
    pages.push({
      kind: 'roster',
      id: adventureBookPage.roster,
      label: 'NPCs and factions',
      secondary: null,
      title: 'NPCs and factions',
      eyebrow: null,
      nested: false,
      count: roster.length,
      roster,
    });
  }

  const characters = list(adventure.characters);
  if (characters.length > 0) {
    pages.push({
      kind: 'companions',
      id: adventureBookPage.companions,
      label: 'Companions',
      secondary: null,
      title: 'Companions',
      eyebrow: null,
      nested: false,
      count: characters.length,
      characters,
    });
  }

  const town = adventure.town;
  // A town with only services, people, or retainers keeps its page (ruling 17 of the review).
  if (
    written(town.description) ||
    written(town.referee_notes) ||
    list(town.services).some(written) ||
    namedPlaces(town).length > 0 ||
    townPeople(town).length > 0 ||
    (town.retainers ?? null) !== null
  ) {
    pages.push({
      kind: 'town',
      id: adventureBookPage.town,
      label: text(town.name),
      secondary: null,
      title: text(town.name),
      eyebrow: 'Town',
      nested: false,
      count: null,
    });
  }

  // A dungeon's page holds its levels in the contents, so it stays even when its author wrote nothing for it.
  for (const dungeon of list(adventure.dungeons)) {
    const dungeonName = dungeonTitle(dungeon);
    pages.push({
      kind: 'dungeon',
      id: adventureBookPage.dungeon(dungeon.id),
      label: dungeonName,
      secondary: null,
      title: dungeonName,
      eyebrow: 'Dungeon',
      nested: false,
      count: null,
      dungeon,
    });
    for (const level of list(dungeon.levels)) {
      const label = levelLabel(text(level.name), level.number);
      pages.push({
        kind: 'level',
        id: adventureBookPage.level(dungeon.id, level.number),
        label,
        secondary: null,
        title: label,
        // B-55: the dungeon's name and the level's number over a named level, the dungeon's name alone over
        // "Level 2", whose title already says the number.
        eyebrow: written(level.name) ? `${dungeonName}, level ${level.number}` : dungeonName,
        nested: true,
        // The contents show a level's room count after its label (4.6).
        count: list(level.areas).length,
        dungeon,
        level,
      });
    }
  }
  return { adventure, name, pages };
}

/** A page by its ID, or `null` when the adventure has no such page. */
export function findPage(book: Book, pageId: string): BookPage | null {
  return book.pages.find((page) => page.id === pageId) ?? null;
}

/** The pages before and after a page, for the links at its foot. */
export function neighbours(book: Book, pageId: string): { previous: BookPage | null; next: BookPage | null } {
  const index = book.pages.findIndex((page) => page.id === pageId);
  if (index === -1) return { previous: null, next: null };
  return { previous: book.pages[index - 1] ?? null, next: book.pages[index + 1] ?? null };
}

/** A page's name with its first six words, as a link's accessible name gives it: "Notes, The tide comes in twice…". */
export function pageName(page: BookPage): string {
  return page.secondary === null ? page.label : `${page.label}, ${page.secondary}`;
}

/** The ID of an entry: an NPC or a faction, a companion, someone for hire, or a room. */
export const entryId = {
  roster: (entry: RosterEntry) => adventureBookEntry.roster(entry.id),
  companion: (character: CharacterSpec) => adventureBookEntry.companion(character.id),
  candidate: (candidate: RetainerCandidate) => adventureBookEntry.candidate(candidate.id),
  room: (area: AreaSpec) => adventureBookEntry.room(area.id),
} as const;

/** The element ID of a page's title or of an entry's heading, which focus moves to. */
export function headingId(pageId: string, entry?: string): string {
  const safe = (value: string) => value.replace(/[^A-Za-z0-9_-]/g, '_');
  return entry === undefined ? `book-page-${safe(pageId)}` : `book-entry-${safe(entry)}`;
}

/** What a feature inside a room is called, as the Now tab calls it. */
export function featureLabel(kind: string): string {
  if (kind === 'treasure_cache') return 'Treasure';
  if (kind === 'construction_trick') return 'Construction trick';
  return 'Feature';
}
