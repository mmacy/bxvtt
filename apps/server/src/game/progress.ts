import type { MemberView, PlayerView } from '@bxvtt/shared/bxapi';
import type { GameResult, PartyMemberSummary } from '@bxvtt/shared/protocol';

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
 * Who is left when no player character stands. The game goes on while anybody does.
 *
 * @param view - The player view.
 * @returns The retainers and the companions who stand, in marching order, or `null` while a player character stands and
 *   when nobody does.
 */
export function lastStanding(view: PlayerView): string[] | null {
  if (view.party.some((member) => member.kind === 'player_character' && stands(member))) return null;
  const standing = new Set([...view.party, ...view.companions].filter(stands).map((member) => member.id));
  return standing.size === 0 ? null : view.marching_order.filter((id) => standing.has(id));
}

/**
 * How a game finished, from the session's mode, or `null` while it goes on. A party that left its adventure neither won
 * nor lost it.
 */
export function gameResult(mode: string): GameResult | null {
  if (mode === 'victory') return 'won';
  if (mode === 'left') return 'left';
  return mode === 'game_over' ? 'lost' : null;
}

/** The name of the place where the party is. */
function placeOf(view: PlayerView): string | null {
  const { kind, dungeon_id } = view.location;
  const name =
    kind === 'town'
      ? view.town_name
      : kind === 'wilderness'
        ? view.travel?.chart.name
        : view.dungeons.find((dungeon) => dungeon.id === dungeon_id)?.name;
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
 * Describes where a game stands. A finished game keeps the date it finished, and only a restore, which starts a new
 * record, takes it back into play.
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
  const result = gameResult(mode);
  const finished = result === null ? undefined : (before?.finished ?? { result, at });
  return {
    place: placeOf(view),
    clock_rounds: view.clock_rounds,
    party: view.party.map(summaryOf),
    ...(finished === undefined ? {} : { finished }),
  };
}
