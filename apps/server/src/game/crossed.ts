import { isDeepStrictEqual } from 'node:util';
import type { CatalogOrder, Command } from '@bxvtt/shared/protocol';
import { actsForParty, commandOrders, membersOrdered, SELL_TREASURE } from '@bxvtt/shared/protocol';
import type { LiveGame } from './service';

/** The most commands that the server remembers of a game, for an act that was made before them. */
const REMEMBERED = 20;

/** The modes in which an act can go on after someone else's. In a battle each act is for one moment of its round. */
const MODES: ReadonlySet<string> = new Set(['town', 'exploring', 'encounter']);

/** The fields that name a place relative to the party. */
const PLACE_FIELDS: ReadonlySet<string> = new Set(['direction', 'x', 'y', 'feature_id']);

/** What an act can depend on in the game. */
interface Situation {
  mode: string;
  /** Where the party stands, or `null` in town. */
  place: readonly unknown[] | null;
  /** The mood of the monsters that the party has met. */
  stance: string | null;
  chased: boolean;
  /** The dice of the character who waits in town. */
  recruit: unknown;
}

/** An accepted command, and the game as it was before it. */
interface Act {
  before: Situation;
  /** The revisions before and after it. */
  from: number;
  to: number;
  type: string;
  /** The members it ordered. */
  members: readonly string[];
}

function situationOf({ mode, view }: Pick<LiveGame, 'mode' | 'view'>): Situation {
  const { location, encounter, town_recruit } = view;
  return {
    mode,
    place:
      location.kind === 'dungeon' ? [location.dungeon_id, location.level_number, location.position] : null,
    stance: encounter?.stance ?? null,
    chased: encounter?.pursuit_gap_feet != null,
    recruit: town_recruit?.ability_rolls ?? null,
  };
}

/** Whether a command is a choice for the whole party. Selling treasure is each seller's own, for what they carry. */
function isForParty(entry: CatalogOrder): boolean {
  const type = entry.command_type;
  return type !== SELL_TREASURE && actsForParty(type, commandOrders(entry, false).class);
}

/** Whether a command names a place: a field of {@link PLACE_FIELDS}, or a target such as `cell:3,4`. */
function namesPlace(value: unknown): boolean {
  if (typeof value === 'string') return value.startsWith('cell:');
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
      type: entry.command_type,
      members: membersOrdered(entry, command, live.view),
    };
    const acts = [...(follows ? known.acts : []), act].slice(-REMEMBERED);
    this.acts.set(tableId, { sessionId, acts });
  }

  /**
   * Whether an act made for an earlier revision still means what the person chose it for. It doesn't when:
   *
   * - the server no longer knows everything that happened since;
   * - the mode changed, or the game is in a battle;
   * - it goes on from the sender's own last act, as the run after a flight does;
   * - someone made the same choice for the party or the same member already;
   * - the party has moved, and the act is the party's or names a place;
   * - a chase began or ended, or it opens a fight with monsters whose mood changed;
   * - it adds a character with ability scores that a new roll replaced.
   *
   * @param live - The game now.
   * @param expected - The revision that the act was made for.
   * @param entry - The command's entry in bxapi's catalog.
   * @param command - The command.
   */
  stillFits(live: LiveGame, expected: number, entry: CatalogOrder, command: Command): boolean {
    const known = this.acts.get(live.tableId);
    if (known?.sessionId !== live.sessionId || known.acts.at(-1)?.to !== live.revision) return false;
    const start = known.acts.findIndex((act) => act.from === expected);
    const since = known.acts.slice(start);
    const then = since[0]?.before;
    if (start < 0 || then === undefined) return false;
    const now = situationOf(live);
    if (then.mode !== now.mode || !MODES.has(now.mode) || command.until_pursuit_ends === true) return false;
    const type = entry.command_type;
    const party = isForParty(entry);
    const members = membersOrdered(entry, command, live.view);
    // Two people who want the same thing want it once.
    if (since.some((act) => act.type === type && (party || act.members.some((id) => members.includes(id)))))
      return false;
    const moved = !isDeepStrictEqual(then.place, now.place);
    // What a member drops lies where the party stands.
    if (moved && (party || type === 'drop_items' || namesPlace(command))) return false;
    if (party && then.chased !== now.chased) return false;
    if (type === 'engage_battle' && then.stance !== now.stance) return false;
    return type !== 'enrol_recruit' || isDeepStrictEqual(then.recruit, now.recruit);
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
