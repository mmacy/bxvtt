/**
 * The places in town that serve the party, from bxapi's player view: each place that the adventure's author named, or one
 * for each kind of service in a town whose author named none. The kind decides what the party does there.
 */
import type { PlayerView } from '@bxvtt/shared/protocol';
import { nameInSentence } from '@bxvtt/shared/text';
import type { IconName } from '@/ui';
import type { TownSection } from './townUi';

/** The pages of the town, without the square. */
export type ServiceSection = Exclude<TownSection, 'square'>;

/** A kind of service in town. */
export type ServiceKind = PlayerView['town_service_kinds'][number];

/** What bxvtt shows for a kind of service. */
interface KindEntry {
  /** The title of a place with no name of its own. */
  title: string;
  /** What the party does there, on the card's button. */
  verb: string;
  icon: IconName;
  /** The page that does the job, or `null` for the money changer, whose card opens the exchange dialog. */
  page: ServiceSection | null;
}

const KINDS: Record<ServiceKind, KindEntry> = {
  outfitter: { title: 'Outfitter', verb: 'Buy', icon: 'chest', page: 'outfitter' },
  treasure_buyer: { title: 'Treasure buyer', verb: 'Sell', icon: 'gem', page: 'treasure' },
  money_changer: { title: 'Money changer', verb: 'Exchange', icon: 'coins', page: null },
  temple: { title: 'Temple', verb: 'Heal', icon: 'heart', page: 'temple' },
  hiring_hall: { title: 'Hiring hall', verb: 'Hire', icon: 'users', page: 'retainers' },
};

/** What the party does at a kind of place, as the button of its card says it: "Buy". */
export function serviceVerb(kind: ServiceKind): string {
  return KINDS[kind].verb;
}

/** The title of a page that no place in town has. */
const PAGE_TITLE: Record<ServiceSection, string> = {
  outfitter: KINDS.outfitter.title,
  treasure: KINDS.treasure_buyer.title,
  temple: KINDS.temple.title,
  // The party can pay and dismiss its retainers in a town where nobody is for hire.
  retainers: 'Retainers',
};

/** One card on the town square. */
export interface TownCard extends KindEntry {
  kind: ServiceKind;
  /** The author's name for the place, or the kind's title. */
  name: string;
  /** The author's text about the place, or an empty string. */
  description: string;
  /** Whether the author named the place. A general card has its kind's title for a name. */
  named: boolean;
}

/** The accessible name of a card's button: "Buy at Ostler's store", or "Buy at the outfitter" for a general card. */
export function cardLabel({ verb, name, named }: Pick<TownCard, 'verb' | 'name' | 'named'>): string {
  return `${verb} at ${named ? nameInSentence(name) : `the ${name.toLowerCase()}`}`;
}

/** The parts of the player view that say what a town has. */
export type TownPlaces = Pick<PlayerView, 'town_offered_services' | 'town_service_kinds'>;

/**
 * The cards of the town square, one for each place that the author named, or one for each kind of service in a town with no
 * named places. A named place is at the same position here as in `town_offered_services`.
 */
export function townCards(view: TownPlaces): TownCard[] {
  if (view.town_offered_services.length > 0)
    return view.town_offered_services.map(({ kind, name, description }) => ({
      ...KINDS[kind],
      kind,
      name,
      description: description.trim(),
      named: true,
    }));
  return view.town_service_kinds.map((kind) => ({
    ...KINDS[kind],
    kind,
    name: KINDS[kind].title,
    description: '',
    named: false,
  }));
}

/**
 * The position of the card for a page: the card that opened it, or else the first one that opens this page.
 *
 * @param cards - From {@link townCards}.
 * @param section - The page.
 * @param opened - The position of the card that opened the page, or `null` when a shortcut or another button did.
 * @returns The position, or `null` when no card opens the page.
 */
export function cardOf(
  cards: readonly TownCard[],
  section: TownSection,
  opened: number | null,
): number | null {
  if (opened !== null && cards[opened]?.page === section) return opened;
  const index = cards.findIndex((card) => card.page === section);
  return index === -1 ? null : index;
}

/** The heading of a page: the name of its place in town. See {@link cardOf}. */
export function pageTitle(
  cards: readonly TownCard[],
  section: ServiceSection,
  opened: number | null = null,
): string {
  return cards[cardOf(cards, section, opened) ?? -1]?.name ?? PAGE_TITLE[section];
}

/** The name of a page's place in the middle of a sentence: the author's own name for it, or "the outfitter". See {@link cardOf}. */
export function placeInText(cards: readonly TownCard[], section: ServiceSection): string {
  const card = cards[cardOf(cards, section, null) ?? -1];
  return card?.named === true ? nameInSentence(card.name) : `the ${pageTitle(cards, section).toLowerCase()}`;
}

/**
 * The town's description, with each line of the author's list of services after it as a paragraph. The list is text to read,
 * and nothing in it says what the party can do.
 *
 * @param description - `PlayerView.town_description`.
 * @param lines - `PlayerView.town_services`.
 */
export function townText(description: string, lines: readonly string[]): string {
  return [description, ...lines].filter((text) => text.trim() !== '').join('\n\n');
}
