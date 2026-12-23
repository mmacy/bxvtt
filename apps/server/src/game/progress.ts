import type { MemberView, PlayerView } from '@bxvtt/shared/bxapi';
import type { GameResult, LastStanding, PartyMemberSummary } from '@bxvtt/shared/protocol';

/** What the server keeps of a game with no referee, so that listing a person's games reads none of them from bxapi. */
export interface GameProgress {
  /** The name of the town or the dungeon where the party is, or `null` when the view doesn't name it. */
  place: string | null;
  clock_rounds: number;
  /** The party in marching order, the dead included. */
  party: PartyMemberSummary[];
  /** How and when the game finished. Absent while it goes on. */
  finished?: { result: GameResult; at: string };
}

/** Whether a member is neither dead nor turned to stone, as the game service counts the end of the game. */
function stands(member: { conditions: readonly string[] }): boolean {
  return !member.conditions.includes('dead') && !member.conditions.includes('petrified');
}

/**
 * Who is left when no player character stands. The engine ends the game in none of these cases, and its list of legal
 * commands can't tell them apart, so the server reads the party in the player view.
 *
 * @param view - The player view.
 * @returns Who is left, or `null` while a player character stands and when nobody does.
 */
export function lastStanding(view: PlayerView): LastStanding | null {
  const standing = view.party.filter(stands);
  if (standing.some((member) => member.kind === 'player_character')) return null;
  const retainers = standing.filter((member) => member.kind === 'retainer');
  const loyal = retainers.filter((member) => member.retainer?.deserting !== true);
  if (loyal.length > 0) {
    return {
      kind: 'retainer',
      member_ids: loyal.map((member) => member.id),
      // bxapi lists a member with no reasons when it accepts the promotion now, and lists nobody in a fight.
      may_play_on: loyal
        .filter((member) => view.promote_rejections[member.id]?.length === 0)
        .map((member) => member.id),
    };
  }
  const companions = [
    ...standing.filter((member) => member.kind === 'companion'),
    ...view.companions.filter(stands),
  ];
  if (companions.length > 0) {
    return { kind: 'companion', member_ids: companions.map((member) => member.id), may_play_on: [] };
  }
  if (retainers.length === 0) return null;
  return { kind: 'deserters', member_ids: retainers.map((member) => member.id), may_play_on: [] };
}

/**
 * How a game finished, or `null` while it goes on.
 *
 * @param mode - The session's mode.
 * @param view - The player view.
 */
export function gameResult(mode: string, view: PlayerView): GameResult | null {
  if (mode === 'victory') return 'won';
  if (mode === 'game_over' || lastStanding(view)?.kind === 'deserters') return 'lost';
  return null;
}

/** The name of the place where the party is. */
function placeOf(view: PlayerView): string | null {
  const { kind, dungeon_id } = view.location;
  const name =
    kind === 'town' ? view.town_name : view.dungeons.find((dungeon) => dungeon.id === dungeon_id)?.name;
  return name || null;
}

/** What a list says of a party member. */
function summaryOf(member: MemberView): PartyMemberSummary {
  return {
    name: member.name,
    class_id: member.class_id,
    class_name: member.class_name,
    dead: member.conditions.includes('dead'),
  };
}

/**
 * Describes where a game stands. A finished game stays finished, with the date it finished, because only a restore takes
 * it back into play, and a restore starts a new record.
 *
 * @param mode - The session's mode.
 * @param view - The player view.
 * @param before - What the server kept of the game before, if anything.
 * @param at - The time now.
 */
export function gameProgress(
  mode: string,
  view: PlayerView,
  before: GameProgress | undefined,
  at: string,
): GameProgress {
  const result = gameResult(mode, view);
  const finished = before?.finished ?? (result === null ? undefined : { result, at });
  return {
    place: placeOf(view),
    clock_rounds: view.clock_rounds,
    party: view.party.map(summaryOf),
    ...(finished === undefined ? {} : { finished }),
  };
}
