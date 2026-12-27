import type { components } from '../bxapi';

/**
 * Any event that a bxapi command outcome or event page can contain, as the bxvtt server sends it: a player's copy
 * leaves out the numbers behind a monster's attack, saving throw, and damage (see the protocol's `GameEvent`).
 */
export type { GameEvent } from '../protocol/game';

/** A rejection from a refused command, or from a refused character creation step. */
export type GameRejection = components['schemas']['Rejection'];

/**
 * An event this version of the text layer doesn't know. bxapi can add event types before this module does, so
 * `describeEvent` accepts any object with an `event_type` and a `code`.
 */
export interface LooseEvent {
  event_type: string;
  code: string;
  visibility?: string;
  [key: string]: unknown;
}

/** What a line of the game log is about, for filtering. */
export type EventCategory =
  | 'movement'
  | 'exploration'
  | 'door'
  | 'encounter'
  | 'battle'
  | 'damage'
  | 'healing'
  | 'death'
  | 'magic'
  | 'item'
  | 'treasure'
  | 'xp'
  | 'quest'
  | 'journal'
  | 'time'
  | 'light'
  | 'town'
  | 'referee'
  | 'system';

export const EVENT_CATEGORIES: readonly EventCategory[] = [
  'movement',
  'exploration',
  'door',
  'encounter',
  'battle',
  'damage',
  'healing',
  'death',
  'magic',
  'item',
  'treasure',
  'xp',
  'quest',
  'journal',
  'time',
  'light',
  'town',
  'referee',
  'system',
];

/** How a line reads from the party's side of the table: neutral, good, bad, danger, or info. */
export type EventTone = 'neutral' | 'good' | 'bad' | 'danger' | 'info';

/** A hint for which icon to draw beside a line. The interface maps each name to a glyph. */
export type EventIcon =
  | 'step'
  | 'turn'
  | 'stairs'
  | 'door'
  | 'lock'
  | 'ear'
  | 'search'
  | 'trap'
  | 'torch'
  | 'sun'
  | 'moon'
  | 'monsters'
  | 'run'
  | 'sword'
  | 'dagger'
  | 'shield'
  | 'arrow'
  | 'dice'
  | 'wound'
  | 'heart'
  | 'skull'
  | 'spell'
  | 'book'
  | 'holy'
  | 'scroll'
  | 'potion'
  | 'wand'
  | 'coins'
  | 'chest'
  | 'gem'
  | 'star'
  | 'level'
  | 'quest'
  | 'journal'
  | 'clock'
  | 'town'
  | 'referee'
  | 'info'
  | 'flag'
  | 'party'
  | 'rest'
  | 'food'
  | 'warning';

/** One sentence of a line's detail, and the creature or the group it's about. */
export interface DetailLine {
  id: string;
  text: string;
}

/** One line of the game log. */
export interface EventLine {
  /** The line as a referee would narrate it, in a sentence or two. */
  text: string;
  /** Dice and numbers behind the line (attack roll, target number, damage dice), for display on demand. */
  detail?: string;
  /**
   * The sentences of `detail`, each with the ID of the creature or group it's about, when they read better one to a line: the
   * rolls of individual initiative, in the order of initiative.
   */
  detailLines?: readonly DetailLine[];
  /**
   * Facts for a referee alone, such as the map cell of a step or a door. Players think in directions, not
   * coordinates, so show this only to a referee (with the referee lens on), and never in a player's log.
   */
  refereeDetail?: string;
  category: EventCategory;
  tone: EventTone;
  icon: EventIcon;
  /** IDs of the party members, monsters, and monster groups that the line is about, actor first. */
  actorIds: string[];
  /**
   * How much the line matters to the story, for an event whose type and code don't say it: a companion's arrival
   * matters more than another newcomer's. A line without it takes its weight from the event's type.
   */
  importance?: 'minor' | 'major' | 'milestone';
  /** The main number of the line, such as the damage dealt or the experience gained. */
  amount?: number;
  /** The event's code, such as `combat.attack.hit`. For filtering and tests, never for display. */
  code: string;
  /** The event's type, such as `attack_rolled`. */
  eventType: string;
  /** Who may see the event. A line with `referee` visibility must never reach a player. */
  visibility: 'player' | 'referee';
}
