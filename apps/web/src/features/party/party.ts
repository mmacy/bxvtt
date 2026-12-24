/**
 * Who plays whom in a game with no referee before it starts, as its party page shows it. The server decides who may do
 * what, and this file only reads the table that the server sent.
 */
import type { Member, RosterEntry, TableDetail } from '@bxvtt/shared/protocol';
import { joinList } from '@bxvtt/shared/text';
import type { ProblemMessage } from '@/app';

/**
 * The person who plays a character, or `null` when that person has left the game.
 *
 * @param entry - The character's roster entry.
 * @param members - The people in the game.
 */
export function playerOf<T extends Pick<Member, 'user_id'>>(
  entry: Pick<RosterEntry, 'owner_user_id'>,
  members: readonly T[],
): T | null {
  return members.find((member) => member.user_id === entry.owner_user_id) ?? null;
}

/**
 * Whether a person may roll a character again or take it out of the party: they play it, or nobody does.
 *
 * @param entry - The character's roster entry.
 * @param members - The people in the game.
 * @param userId - The person.
 */
export function mayChange(
  entry: Pick<RosterEntry, 'owner_user_id'>,
  members: readonly Pick<Member, 'user_id'>[],
  userId: string | null,
): boolean {
  const player = playerOf(entry, members);
  return player === null || player.user_id === userId;
}

/**
 * Whether the page offers to roll again: the game rolled every character, and at least one is the person's to
 * change.
 *
 * @param table - The game.
 * @param userId - The person.
 */
export function mayRollAgain(table: Pick<TableDetail, 'roster' | 'members'>, userId: string | null): boolean {
  return (
    table.roster.every((entry) => entry.ready_made === true) &&
    table.roster.some((entry) => mayChange(entry, table.members, userId))
  );
}

/**
 * What the button that rolls again says. For the person who began the game, while every character is theirs to change, it
 * rolls the party again. For anyone else it rolls only their own.
 *
 * @param table - The game.
 * @param userId - The person.
 */
export function rollAgainLabel(
  table: Pick<TableDetail, 'roster' | 'members' | 'created_by'>,
  userId: string | null,
): string {
  const all = table.roster.every((entry) => mayChange(entry, table.members, userId));
  return table.created_by === userId && all ? 'Roll the party again' : 'Roll again';
}

/**
 * What a person has in the party, for their row under **Friends**.
 *
 * @param roster - The party.
 * @param userId - The person.
 */
export function characterLine(
  roster: readonly Pick<RosterEntry, 'owner_user_id' | 'name'>[],
  userId: string,
): string {
  const names = roster.filter((entry) => entry.owner_user_id === userId).map((entry) => entry.name);
  // strings-ui.md also has "Making a character". The server doesn't say who has the wizard open, so it can't show.
  return names.length === 0 ? 'No character' : joinList(names);
}

/**
 * Why a person can't begin the adventure, or `null` when they can.
 *
 * @param roster - The party.
 * @param userId - The person.
 */
export function beginBlock(
  roster: readonly Pick<RosterEntry, 'owner_user_id'>[],
  userId: string | null,
): string | null {
  if (roster.length === 0) return 'The party has no characters.';
  return roster.some((entry) => entry.owner_user_id === userId)
    ? null
    : 'You have no character in the party.';
}

/**
 * What **Begin the adventure** asks about the friends who are here with no character, or `null` when there are none.
 *
 * @param table - The game.
 * @param here - The IDs of the people who are here.
 * @param userId - The person who begins.
 */
export function friendsWithoutCharacter(
  table: Pick<TableDetail, 'roster' | 'members'>,
  here: ReadonlySet<string>,
  userId: string | null,
): string | null {
  const names = table.members
    .filter((member) => member.user_id !== userId && here.has(member.user_id))
    .filter((member) => !table.roster.some((entry) => entry.owner_user_id === member.user_id))
    .map((member) => member.name);
  if (names.length === 0) return null;
  return names.length === 1
    ? `${names[0]} has no character, but can add one in town.`
    : `${joinList(names)} have no characters, but can add them in town.`;
}

/**
 * A problem as the page shows it. A refusal that the server worded for a person, such as "Ben plays Wren.", is the whole
 * message, with no general title over it.
 *
 * @param problem - The described problem.
 */
export function refusalOf(problem: ProblemMessage): ProblemMessage {
  return problem.code === 'forbidden' && problem.detail !== ''
    ? { ...problem, title: problem.detail.replace(/\.$/, ''), detail: '' }
    : problem;
}
