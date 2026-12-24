/**
 * The adventure module's find. It uses the kit's one matcher, so the results, their count, the marks on a page, and
 * the counter on a page all agree: a term matches anywhere in a word, ignoring case, accents, and the curl of a
 * quotation mark, and an entry matches when every term does. A room also matches by its ID (ruling 37).
 *
 * Results list pages and entries whose title matches first, then NPCs and factions, then the rest in the contents'
 * order (ruling 31).
 */
import type { AdventureBookPlace } from '@/app';
import { findTerms, foldText, matchesEveryTerm, type FoldedText } from '@/ui';
import { namedPlaces, townPeople } from '../model/adventure';
import { ownWanderingEncounters } from '../sections/Wandering';
import { list, text } from './offered';
import { entryId, qualifiedLevelLabel, roomTitle, type Book, type BookPage } from './model';

/** The most results the list shows. The count above it counts them all. */
export const RESULT_LIMIT = 50;

/** About how many characters of text a result shows around its first match. */
const SNIPPET_LENGTH = 120;

/** A page or an entry on a page that the find can list. */
export interface FindEntry {
  /** Unique among the module's entries. */
  key: string;
  /** Where the result opens. */
  place: AdventureBookPlace;
  /** The result's title: the page's name, an NPC's name, or a room's key label and name. */
  title: string;
  /** The first six words of an untitled section that shares its kind, or `null`. */
  secondary: string | null;
  /**
   * B-74: the page an entry is on, as a small label above its title. "NPCs and factions" for an NPC or a faction,
   * the level's qualified label for a room, and `null` for a result that is a page.
   */
  pageLabel: string | null;
  /** Whether the entry is an NPC or a faction, which rank after title matches. */
  roster: boolean;
  /** The text the find searches besides the title, joined by line breaks. */
  body: FoldedText;
  folded: { title: FoldedText; id: FoldedText | null; all: FoldedText };
}

function entry(
  key: string,
  place: AdventureBookPlace,
  title: string,
  parts: readonly unknown[],
  extra: {
    secondary?: string | null;
    pageLabel?: string | null;
    roster?: boolean;
    id?: string;
    /** The title the find matches, when the page prints another one, such as the overview's adventure name. */
    matchTitle?: string;
  } = {},
): FindEntry {
  const matchTitle = extra.matchTitle ?? title;
  const body = parts
    .map(text)
    .filter((part) => part.trim() !== '')
    .join('\n');
  const id = extra.id ?? null;
  return {
    key,
    place,
    title,
    secondary: extra.secondary ?? null,
    pageLabel: extra.pageLabel ?? null,
    roster: extra.roster ?? false,
    body: foldText(body),
    folded: {
      title: foldText(matchTitle),
      id: id === null ? null : foldText(id),
      all: foldText([matchTitle, id ?? '', body].join('\n')),
    },
  };
}

/** Someone who can join the party or is for hire. The find covers their name alone, the one text of theirs it marks. */
function nameEntry(page: BookPage, id: string, name: string): FindEntry {
  return entry(`${page.id}#${id}`, { page: page.id, entry: id }, name, [], { pageLabel: page.label });
}

/** Every page and entry the find searches, in the contents' order, each folded once for matching. */
export function findEntries(book: Book): FindEntry[] {
  const { adventure } = book;
  const entries: FindEntry[] = [];
  for (const page of book.pages) {
    const place = { page: page.id };
    switch (page.kind) {
      case 'overview':
        // The result reads "Overview", but the page's title is the adventure's name, so the find matches that.
        entries.push(
          entry(page.id, place, page.label, [adventure.description, ...list(adventure.hooks)], {
            matchTitle: book.name,
          }),
        );
        break;
      case 'section':
        entries.push(entry(page.id, place, page.label, [page.section.text], { secondary: page.secondary }));
        break;
      case 'roster':
        entries.push(entry(page.id, place, page.label, []));
        for (const person of page.roster) {
          const id = entryId.roster(person);
          entries.push(
            entry(
              `${page.id}#${id}`,
              { page: page.id, entry: id },
              text(person.name),
              [person.referee_notes],
              {
                pageLabel: page.label,
                roster: true,
              },
            ),
          );
        }
        break;
      case 'companions':
        entries.push(entry(page.id, place, page.label, []));
        for (const character of page.characters) {
          const id = entryId.companion(character);
          entries.push(nameEntry(page, id, character.name));
        }
        break;
      case 'town':
        entries.push(
          entry(page.id, place, page.label, [
            adventure.town.description,
            adventure.town.referee_notes,
            ...townPeople(adventure.town).flatMap((feature) => [feature.description, feature.referee_notes]),
            ...namedPlaces(adventure.town).flatMap((place) => [place.name, place.title, place.description]),
            ...list(adventure.town.services),
          ]),
        );
        for (const candidate of list(adventure.town.retainers?.candidates)) {
          entries.push(nameEntry(page, entryId.candidate(candidate), candidate.name));
        }
        break;
      case 'dungeon':
        entries.push(
          entry(page.id, place, page.label, [page.dungeon.description, page.dungeon.referee_notes]),
        );
        break;
      case 'level': {
        const { dungeon, level } = page;
        entries.push(
          entry(page.id, place, page.label, [
            level.description,
            level.referee_notes,
            level.guidance,
            ...ownWanderingEncounters(level, adventure),
          ]),
        );
        const levelPlace = qualifiedLevelLabel(adventure, dungeon, level);
        for (const area of list(level.areas)) {
          const id = entryId.room(area);
          entries.push(
            entry(
              `${page.id}#${id}`,
              { page: page.id, entry: id },
              roomTitle(level, area),
              [
                area.description,
                area.referee_notes,
                ...list(area.features).flatMap((feature) => [feature.description, feature.referee_notes]),
              ],
              { pageLabel: levelPlace, id: area.id },
            ),
          );
        }
        break;
      }
    }
  }
  return entries;
}

/** The words of a query, or none while it is blank. */
export function queryTerms(query: string): string[] {
  return query
    .trim()
    .split(/\s+/)
    .filter((word) => word !== '');
}

/** A result: an entry, and about 120 characters of its text around the first match. */
export interface FindResult {
  entry: FindEntry;
  snippet: string;
}

/** The text around the first match in an entry's body, cut at words, with an ellipsis on each side that was cut. */
export function snippetOf(body: FoldedText, terms: readonly string[]): string {
  const source = body.text;
  if (source === '') return '';
  const first = findTerms(body, terms)[0];
  const half = Math.floor(SNIPPET_LENGTH / 2);
  let start = first === undefined ? 0 : Math.max(0, first.start - half);
  let end =
    first === undefined ? Math.min(source.length, SNIPPET_LENGTH) : Math.min(source.length, first.end + half);
  // Cut at the edges of words, never through the match.
  if (start > 0) {
    const space = source.slice(start, first?.start ?? start).search(/\s/);
    if (space !== -1) start += space + 1;
  }
  if (end < source.length) {
    const tail = source.slice(first?.end ?? start, end);
    const space = tail.search(/\s\S*$/);
    if (space !== -1) end = (first?.end ?? start) + space;
  }
  const middle = source.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${middle}${end < source.length ? '…' : ''}`;
}

/** The find's answer: how many entries match, and the first {@link RESULT_LIMIT} of them in order. */
export interface FindAnswer {
  total: number;
  results: FindResult[];
}

/** Finds a query in the module's entries, in the result order of ruling 31. */
export function find(entries: readonly FindEntry[], query: string): FindAnswer {
  const terms = queryTerms(query);
  if (terms.length === 0) return { total: 0, results: [] };
  const ranked: Array<{ entry: FindEntry; rank: number; order: number }> = [];
  entries.forEach((candidate, order) => {
    if (!matchesEveryTerm(candidate.folded.all, terms)) return;
    const { title, id } = candidate.folded;
    const titleMatch = matchesEveryTerm(title, terms) || (id !== null && matchesEveryTerm(id, terms));
    ranked.push({ entry: candidate, rank: titleMatch ? 0 : candidate.roster ? 1 : 2, order });
  });
  ranked.sort((a, b) => a.rank - b.rank || a.order - b.order);
  return {
    total: ranked.length,
    results: ranked
      .slice(0, RESULT_LIMIT)
      .map(({ entry: found }) => ({ entry: found, snippet: snippetOf(found.body, terms) })),
  };
}
