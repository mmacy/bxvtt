import { isDeepStrictEqual } from 'node:util';
import type { CatalogOrder, Command } from '@bxvtt/shared/protocol';
import { actsForParty, commandOrders, membersOrdered, REJOIN, SELL_TREASURE } from '@bxvtt/shared/protocol';
import { flightOf } from './flight';
import type { LiveGame } from './service';

/** The most commands that the server remembers of a game, for an act that was made before them. */
const REMEMBERED = 20;

/** The modes in which an act can go on after someone else's. In a battle each act is for one moment of its round. */
const MODES: ReadonlySet<string> = new Set(['town', 'exploring', 'traveling', 'encounter']);

/** The command that settles the expedition's experience. */
const END_EXPEDITION = 'end_expedition';

/** The fields that name a place relative to the party. */
const PLACE_FIELDS: ReadonlySet<string> = new Set(['direction', 'x', 'y', 'feature_id']);

/** The commands that name members and mean the same whatever became of the members' health. */
const WHATEVER_HEALTH: ReadonlySet<string> = new Set([
  'reorder_party',
  'purchase_equipment',
  'exchange_coins',
]);

/** The commands that send a member away for good with what they carry. */
const PARTINGS: ReadonlySet<string> = new Set(['leave_behind', 'dismiss_retainer']);

/** The commands that pay retainers what they're owed, which grows with each day. */
const WAGES: ReadonlySet<string> = new Set(['settle_retainers', 'dismiss_retainer']);

/** What an act can depend on in the game. */
interface Situation {
  mode: string;
  /** Where the party stands, or `null` in town. */
  place: readonly unknown[] | null;
  /** The mood of the monsters that the party has met. */
  stance: string | null;
  chased: boolean;
  /** The flight across the map and its day: see {@link flightOf}. */
  flight: ReturnType<typeof flightOf>;
  /** The dice of the character who waits in town. */
  recruit: unknown;
  clock: number;
  /** The hit points and conditions of each member, by ID. */
  health: ReadonlyMap<string, readonly unknown[]>;
}

/** An accepted command, and the game as it was before it. */
interface Act {
  before: Situation;
  /** The revisions before and after it. */
  from: number;
  to: number;
  command: Command;
  /** The members it ordered. */
  members: readonly string[];
}

function situationOf({ mode, view }: Pick<LiveGame, 'mode' | 'view'>): Situation {
  const { location, encounter, town_recruit } = view;
  return {
    mode,
    place:
      location.kind === 'dungeon'
        ? [location.dungeon_id, location.level_number, location.position]
        : location.kind === 'wilderness'
          ? [view.travel?.at, view.travel?.crossed_percent]
          : null,
    stance: encounter?.stance ?? null,
    chased: encounter?.pursuit_gap_feet != null,
    flight: flightOf(view),
    recruit: town_recruit?.ability_rolls ?? null,
    clock: view.clock_rounds,
    health: new Map(view.party.map((member) => [member.id, [member.current_hp, member.conditions]])),
  };
}

/** Every string in a command's fields. */
function stringsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return typeof value === 'object' && value !== null ? Object.values(value).flatMap(stringsIn) : [];
}

/**
 * The door, the thing, or the goods on the floor that a command is about: `north`, a feature's ID, or `pile`. A step is
 * about none, because the game refuses one into a door that is closed now.
 */
function thingsOf(command: Command): string[] {
  const { command_type: type, direction, feature_id: feature } = command;
  if (type === 'move_party') return [];
  if (type === 'drop_items' || (type === 'light_source' && command.item_id === 'oil_flask')) return ['pile'];
  // A spell names a door as `door:crypt:1:1,0:west`.
  const doors = stringsIn(command).flatMap((each) =>
    each.startsWith('door:') ? [each.slice(each.lastIndexOf(':') + 1)] : [],
  );
  return [direction, feature, ...doors].filter((each): each is string => typeof each === 'string');
}

/** Whether a command is a choice for the whole party. Selling treasure is each seller's own, for what they carry. */
function isForParty(entry: CatalogOrder): boolean {
  const type = entry.command_type;
  return type !== SELL_TREASURE && actsForParty(type, commandOrders(entry, false).class);
}

/** Whether a command names a place: a field of {@link PLACE_FIELDS}, or a target such as a cell or a door. */
function namesPlace(value: unknown): boolean {
  if (typeof value === 'string') return value.startsWith('cell:') || value.startsWith('door:');
  if (typeof value !== 'object' || value === null) return false;
  return Object.entries(value).some(([key, each]) => PLACE_FIELDS.has(key) || namesPlace(each));
}

/**
 * The last commands of each game with no referee, so that the server can tell whether an act made for an earlier state of the
 * game still means the same after them. Two people press at the same moment, and the second act then goes to the game, which
 * does it or gives its own reason, instead of being refused because it came second.
 */
export class CrossedActs {
  /** By table, oldest first. Each act starts at the revision where the one before it ended. */
  private readonly acts = new Map<string, { sessionId: string; acts: Act[] }>();

  /**
   * Remembers a command that the game accepted.
   *
   * @param live - The game as it was before the command.
   * @param entry - The command's entry in bxapi's catalog.
   * @param command - The command.
   * @param revision - The game's revision after it.
   */
  note(live: LiveGame, entry: CatalogOrder, command: Command, revision: number): void {
    const { tableId, sessionId } = live;
    const known = this.acts.get(tableId);
    // Something other than a person's command moved the game on, such as a round of a battle.
    const follows = known?.sessionId === sessionId && known.acts.at(-1)?.to === live.revision;
    const act: Act = {
      before: situationOf(live),
      from: live.revision,
      to: revision,
      command,
      members: membersOrdered(entry, command, live.view),
    };
    const acts = [...(follows ? known.acts : []), act].slice(-REMEMBERED);
    this.acts.set(tableId, { sessionId, acts });
  }

  /**
   * Whether an act made for an earlier revision still means what the person chose it for. It doesn't when:
   *
   * - the server no longer knows everything that happened since;
   * - it ends the expedition, whose award depends on what the party spent and on who was with it;
   * - the mode changed, or the game is in a battle;
   * - it goes on from the sender's own last act, as the run after a flight does;
   * - someone made the same choice for the party or the same member already, brought the same character back, lit a light,
   *   or cast the same spell;
   * - the party has moved, and the act is the party's or names a place;
   * - a chase began or ended, or the monsters' mood changed;
   * - on the map of the wilderness, a day of a flight or of the calendar passed, or other groups follow the party;
   * - someone did something else to the same door, thing, or pile, such as closing the door that it would wedge open;
   * - a member whom it names was hurt, healed, or raised;
   * - it sends a member away with goods that someone just gave them, or pays wages after time passed;
   * - it adds a character with ability scores that a new roll replaced.
   *
   * @param live - The game now.
   * @param expected - The revision that the act was made for.
   * @param entry - The command's entry in bxapi's catalog.
   * @param command - The command.
   */
  stillFits(live: LiveGame, expected: number, entry: CatalogOrder, command: Command): boolean {
    if (entry.command_type === END_EXPEDITION) return false;
    const known = this.acts.get(live.tableId);
    if (known?.sessionId !== live.sessionId || known.acts.at(-1)?.to !== live.revision) return false;
    const start = known.acts.findIndex((act) => act.from === expected);
    if (start < 0) return false;
    const since = known.acts.slice(start);
    const now = situationOf(live);
    // What changed and changed back, such as an encounter that ended before another began, counts as a change.
    const changed = (what: keyof Situation) =>
      since.some(({ before }) => !isDeepStrictEqual(before[what], now[what]));
    if (changed('mode') || !MODES.has(now.mode) || command.until_pursuit_ends === true) return false;
    if (changed('stance') || changed('chased') || changed('flight')) return false;

    const type = entry.command_type;
    const party = isForParty(entry);
    const members = membersOrdered(entry, command, live.view);
    // Two people who want the same thing want it once.
    const isSameChoice = (act: Act) =>
      act.command.command_type === type &&
      (type === REJOIN
        ? act.command.character_id === command.character_id
        : party ||
          type === 'light_source' ||
          (type === 'cast_spell' && act.command.spell_id === command.spell_id) ||
          act.members.some((id) => members.includes(id)));
    if (since.some(isSameChoice)) return false;
    // What a member drops lies where the party stands.
    if (changed('place') && (party || type === 'drop_items' || namesPlace(command))) return false;

    // Dropping adds to a pile, whatever is in it.
    const things = type === 'drop_items' ? [] : thingsOf(command);
    if (
      since.some(
        (act) =>
          act.command.command_type !== type && thingsOf(act.command).some((thing) => things.includes(thing)),
      )
    )
      return false;

    const named = stringsIn(command).filter((each) => now.health.has(each));
    const { health } = now;
    if (
      !WHATEVER_HEALTH.has(type) &&
      since.some(({ before }) =>
        named.some((id) => !isDeepStrictEqual(before.health.get(id), health.get(id))),
      )
    )
      return false;
    if (
      PARTINGS.has(type) &&
      since.some((act) => stringsIn(act.command).some((each) => named.includes(each)))
    )
      return false;
    if (WAGES.has(type) && changed('clock')) return false;
    return type !== 'enrol_recruit' || !changed('recruit');
  }

  /**
   * Forgets a table that was deleted.
   *
   * @param tableId - The table.
   */
  forgetTable(tableId: string): void {
    this.acts.delete(tableId);
  }
}
