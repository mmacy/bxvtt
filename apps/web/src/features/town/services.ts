/**
 * The town's service lines are free text that the adventure's author wrote, such as "Ostler's store: weapons,
 * armour, and adventuring gear", or a few sentences with no name. This module splits a line into a name and an offer, and finds every kind of place
 * that a line describes by the words in it, such as a shop that also buys gems. The words only decide which buttons a
 * card has and which name heads a page, so a kind that no line describes is never a sign that the town lacks it. The
 * legal commands decide what the party can do.
 */
import type { TownSection } from './townUi';

/** The sections that a service line can describe. */
export type ServiceSection = Exclude<TownSection, 'square'>;

/** Words that name a kind of place. A line that has the words of two kinds describes both. */
const SURE: Record<ServiceSection, RegExp> = {
  retainers:
    /hireling|retainer|mercenar|henchm|hiring|for hire|help wanted|(?:seek|look)(?:s|ing)? (?:for )?work/i,
  temple: /temple|shrine|healing|healer|\bcures?\b|clinic|chapel|church|priest|cleric|apothecary/i,
  treasure: /\bbuys\b|moneychanger|\bgems?\b|jewel|pawn|appraiser|\bbuyers?\b/i,
  outfitter: /weapon|armou?r|\bgear\b|equipment|outfitter|\b(?:black)?smith(?:y|s)?\b|adventuring supplies/i,
  rest: /\bbeds?\b|\binn\b|lodging|hostel/i,
};

/** Words that fit many places, so they count only in a line that names no kind, such as "Marl's: food and rooms". */
const LIKELY: Record<ServiceSection, RegExp | null> = {
  retainers: null,
  temple: null,
  treasure: /broker/i,
  outfitter: /store|shop|market|arms\b|merchant|trader|supplies|smith/i,
  rest: /\brest\b|supper|study|food|tavern|\brooms?\b|\bboard\b/i,
};

/** The order of the kinds that one line describes, and of its buttons. */
const ORDER: readonly ServiceSection[] = ['outfitter', 'treasure', 'temple', 'rest', 'retainers'];

/** The order to try the likely words in. A line without a sure word gets one kind. */
const LIKELY_ORDER: readonly ServiceSection[] = ['treasure', 'outfitter', 'rest'];

/** The end of a sentence, in text whose short titles and initials, such as "St. Corvane", have lost their period. */
const SENTENCE_END = /[.!?](?:\s|$)/;

/** Whether text reads as sentences and not as a name. */
function isSentences(text: string): boolean {
  return SENTENCE_END.test(text.trim().replace(/\b(St|Mr|Mrs|Ms|Dr|[A-Z])\./g, '$1'));
}

/**
 * Splits a service line at its first colon. A line of sentences has no name, whether or not a colon is in it.
 *
 * @param line - A line of `PlayerView.town_services`.
 * @returns The place's name, or an empty string for a line of sentences, and what it offers, which is empty for a line
 * that is only a name.
 */
export function parseService(line: string): { name: string; offer: string } {
  const text = line.trim();
  const colon = text.indexOf(':');
  const name = colon < 0 ? text : text.slice(0, colon).trim();
  if (isSentences(name)) return { name: '', offer: text };
  return { name, offer: colon < 0 ? '' : text.slice(colon + 1).trim() };
}

/**
 * The town's description, with each service line that names no kind of place after it as a paragraph. Such a line, such
 * as one about a well, gives the party nothing to do, so it's text and not a card.
 *
 * @param description - `PlayerView.town_description`.
 * @param lines - `PlayerView.town_services`.
 */
export function townText(description: string, lines: readonly string[]): string {
  return [description, ...lines.filter((line) => sectionsOf(line).length === 0)]
    .filter((text) => text.trim() !== '')
    .join('\n\n');
}

/** Every kind of place that a service line describes. Empty for a line about anything else, such as a guild hall. */
export function sectionsOf(line: string): ServiceSection[] {
  const sure = ORDER.filter((section) => SURE[section].test(line));
  if (sure.length > 0) return sure;
  return LIKELY_ORDER.filter((section) => LIKELY[section]?.test(line)).slice(0, 1);
}

/** The position of the first line that describes a kind of place, or `null` when none does. */
export function serviceIndex(section: ServiceSection, lines: readonly string[]): number | null {
  const index = lines.findIndex((line) => sectionsOf(line).includes(section));
  return index === -1 ? null : index;
}

/**
 * The name of the place that does a section's job, from the town's own lines.
 *
 * @param section - A section of town.
 * @param lines - `PlayerView.town_services`.
 * @returns The name the author gave, such as "Widow Marl, moneychanger", or `null` when the line gives none.
 */
export function placeName(section: ServiceSection, lines: readonly string[]): string | null {
  const line = lines[serviceIndex(section, lines) ?? -1];
  return line === undefined ? null : parseService(line).name || null;
}

/** The name, offer, and **Visit** button name of a place that the town's text doesn't name. */
export const GENERIC_PLACE: Record<ServiceSection, { name: string; offer: string; visit: string }> = {
  outfitter: {
    name: 'Outfitter',
    offer: 'Weapons, armour, and gear',
    visit: 'Visit the outfitter',
  },
  temple: { name: 'Temple', offer: 'Healing and cures', visit: 'Visit the temple' },
  treasure: {
    name: 'Treasure buyers',
    offer: 'Gold for gems and jewellery',
    visit: 'Visit the treasure buyers',
  },
  rest: { name: 'Inn', offer: 'Rest', visit: 'Visit the inn' },
  retainers: { name: 'Retainers', offer: 'People for hire', visit: 'Visit people for hire' },
};

/** The order of the cards for places that the town's text doesn't name. */
const GENERIC_ORDER: readonly ServiceSection[] = ['outfitter', 'temple', 'treasure', 'rest', 'retainers'];

/** One button of a card, which opens a page of the town. */
export interface CardUse {
  section: ServiceSection;
  /** **Visit** on a card with one button. On a card with more, what the party does there, such as **Buy**. */
  label: string;
  /** The button's accessible name, which starts with its label. */
  name: string;
  /** Why the button is disabled, or `null` while it works. */
  reason: string | null;
}

/** One card on the town square. */
export interface TownCard {
  name: string;
  /** What the place offers, or an empty string. */
  offer: string;
  /** Whether the author wrote sentences and no name, so the name is the kind of place and the offer is prose. */
  prose: boolean;
  /** The kind of place, for the card's icon. */
  section: ServiceSection;
  /** The position of the card's line in the town's text, or `null` for a place that no line describes. */
  line: number | null;
  /** The card's buttons. */
  uses: CardUse[];
}

/** The buttons of a place that does more than one job. */
const USE_LABEL: Record<ServiceSection, string> = {
  outfitter: 'Buy',
  treasure: 'Sell',
  temple: 'Heal',
  rest: 'Rest',
  retainers: 'Hire',
};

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
 * The cards of the town square: one for each line of the town's text that describes a kind of place, in its order, then
 * one for each available service that no line describes. A card has a button for each kind of place its line describes. The
 * button of an unavailable service is disabled and states the reason. A card with no button is left out.
 *
 * @param lines - `PlayerView.town_services`.
 * @param services - What the viewer can use, from `useTownServices`.
 * @returns The cards in the order they show.
 */
export function townCards(lines: readonly string[], services: CardServices): TownCard[] {
  const named = new Set<ServiceSection>();
  const cards: TownCard[] = lines.flatMap((line, index) => {
    const { name: given, offer } = parseService(line);
    const sections = sectionsOf(line);
    for (const section of sections) named.add(section);
    const usable = sections.filter((section) => services[section] || services.reasons[section] !== null);
    const [first] = usable;
    if (first === undefined) return [];
    const generic = GENERIC_PLACE[first];
    const place = given || generic.visit.replace(/^Visit /, '');
    return [
      {
        name: given || generic.name,
        offer,
        prose: given === '',
        section: first,
        line: index,
        uses: usable.map((section) => ({
          section,
          label: usable.length === 1 ? 'Visit' : USE_LABEL[section],
          name: usable.length === 1 ? `Visit ${place}` : `${USE_LABEL[section]} at ${place}`,
          reason: services[section] ? null : services.reasons[section],
        })),
      },
    ];
  });
  for (const section of GENERIC_ORDER) {
    if (named.has(section) || !services[section]) continue;
    const { name, offer, visit } = GENERIC_PLACE[section];
    cards.push({
      name,
      offer,
      prose: false,
      section,
      line: null,
      uses: [{ section, label: 'Visit', name: visit, reason: null }],
    });
  }
  return cards;
}
