/**
 * The town's service lines are free text that the adventure's author wrote, such as "Ostler's store: weapons,
 * armour, and adventuring gear". This module splits a line into a name and an offer, and matches a line to the
 * part of the town that does the job by the words in it. The match only decides which card a line becomes and
 * which name heads a page. The legal commands decide what the party can do.
 */
import type { TownSection } from './townUi';

/** The sections that a service line can describe. */
export type ServiceSection = Exclude<TownSection, 'square'>;

const KEYWORDS: Record<ServiceSection, RegExp> = {
  retainers: /hireling|retainer|mercenar|henchm|hiring|for hire|help wanted/i,
  temple: /temple|shrine|healing|healer|cure|clinic|chapel|church|priest|cleric|apothecary/i,
  treasure: /buys|moneychanger|gems|jewel|pawn|appraiser|broker|buyer/i,
  outfitter: /weapon|armour|armor|gear|store|smith|shop|market|arms|outfitter|merchant|trader|supplies/i,
  rest: /bed|inn\b|rest|supper|study|food|tavern|lodging|room|board|hostel/i,
};

/** The order to test sections in, most specific first, so "Temple of the Lantern: cure ... gear" is a temple. */
const ORDER: readonly ServiceSection[] = ['retainers', 'temple', 'treasure', 'outfitter', 'rest'];

/**
 * Splits a service line at its first colon.
 *
 * @param line - A line of `PlayerView.town_services`.
 * @returns The place's name and what it offers (empty when the line has no colon).
 */
export function parseService(line: string): { name: string; offer: string } {
  const colon = line.indexOf(':');
  if (colon < 0) return { name: line.trim(), offer: '' };
  return { name: line.slice(0, colon).trim(), offer: line.slice(colon + 1).trim() };
}

/** The section a service line describes, or `null` when no keyword matches. */
export function sectionOf(line: string): ServiceSection | null {
  for (const section of ORDER) {
    if (KEYWORDS[section].test(line)) return section;
  }
  return null;
}

/**
 * The name of the place that does a section's job, from the town's own lines.
 *
 * @param section - A section of town.
 * @param lines - `PlayerView.town_services`.
 * @returns The name the author gave, such as "Widow Marl, moneychanger", or `null`.
 */
export function placeName(section: ServiceSection, lines: readonly string[]): string | null {
  const line = lines.find((candidate) => sectionOf(candidate) === section);
  return line === undefined ? null : parseService(line).name;
}

/**
 * Whether the town's own list supports a service. A town that lists nothing, or lists only lines this module
 * can't read, supports every service its commands allow, so unusual wording never hides a real shop. A line about
 * people for hire doesn't count as a list of services: the party can look for retainers in any town.
 *
 * @param section - The section to check.
 * @param lines - `PlayerView.town_services`.
 */
export function townListsService(section: ServiceSection, lines: readonly string[]): boolean {
  const known = new Set(lines.map(sectionOf));
  const readable = ['outfitter', 'temple', 'treasure'].some((candidate) =>
    known.has(candidate as ServiceSection),
  );
  return lines.length === 0 || !readable || known.has(section);
}

/** The name, offer, and **Visit** button name of a place that the town's text doesn't name. */
export const GENERIC_PLACE: Record<ServiceSection, { name: string; offer: string; visit: string }> = {
  outfitter: {
    name: 'Outfitter',
    offer: 'Weapons, armour, and adventuring gear',
    visit: 'Visit the outfitter',
  },
  temple: { name: 'Temple', offer: 'Healing and cures', visit: 'Visit the temple' },
  treasure: {
    name: 'Treasure buyers',
    offer: 'Gold for gems and jewellery',
    visit: 'Visit the treasure buyers',
  },
  rest: { name: 'Inn', offer: 'A place to rest and prepare spells', visit: 'Visit the inn' },
  retainers: { name: 'Retainers', offer: 'People to hire for the party', visit: 'Visit people for hire' },
};

/** The order of the cards for places that the town's text doesn't name. */
const GENERIC_ORDER: readonly ServiceSection[] = ['outfitter', 'temple', 'treasure', 'rest', 'retainers'];

/** One card on the town square. */
export interface TownCard {
  name: string;
  /** What the place offers, or an empty string. */
  offer: string;
  /** The page the card's **Visit** button opens, or `null` for a place without a page, such as a guild hall. */
  section: ServiceSection | null;
  /** The accessible name of the **Visit** button. */
  visit: string;
  /** Whether the **Visit** button shows. */
  button: boolean;
  /** Why the **Visit** button is disabled, or `null` while it works. */
  reason: string | null;
}

/** Which services the viewer can use, and why each one is unavailable. */
export interface CardServices {
  outfitter: boolean;
  temple: boolean;
  treasure: boolean;
  rest: boolean;
  retainers: boolean;
  reasons: Record<ServiceSection, string | null>;
}

/**
 * The cards of the town square: one for each line of the town's text, in its order, then one for each available
 * service that no line names. A line that names an unavailable service keeps its card, with a disabled **Visit**
 * button that states the reason, or no button when there is no reason to state.
 *
 * @param lines - `PlayerView.town_services`.
 * @param services - What the viewer can use, from `useTownServices`.
 * @returns The cards in the order they show.
 */
export function townCards(lines: readonly string[], services: CardServices): TownCard[] {
  const named = new Set<ServiceSection>();
  const cards: TownCard[] = lines.map((line) => {
    const section = sectionOf(line);
    const { name, offer } = parseService(line);
    if (section === null)
      return { name, offer, section, visit: `Visit ${name}`, button: false, reason: null };
    named.add(section);
    const reason = services[section] ? null : services.reasons[section];
    return {
      name,
      offer,
      section,
      visit: `Visit ${name}`,
      button: services[section] || reason !== null,
      reason,
    };
  });
  for (const section of GENERIC_ORDER) {
    if (named.has(section) || !services[section]) continue;
    const place = GENERIC_PLACE[section];
    cards.push({
      name: place.name,
      offer: place.offer,
      section,
      visit: place.visit,
      button: true,
      reason: null,
    });
  }
  return cards;
}
