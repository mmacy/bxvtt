import type { Member, TableDetail } from '@bxvtt/shared/protocol';

/**
 * The member who wrote or did something, by the user ID that the feed, a drawing, a pin, or a note keeps. A person who came
 * back to a game through a friend has a new profile, and what they did before is still under the earlier one. It keeps the
 * name and the color of that profile, so nobody's words get another person's name.
 *
 * @param table - The table, or `null` before the snapshot.
 * @param userId - The user ID, or `null`.
 * @returns The member, or `null` for someone who isn't at the table.
 */
export function authorIn(
  table: Pick<TableDetail, 'members' | 'earlier_profiles'> | null,
  userId: string | null | undefined,
): Member | null {
  if (table === null || userId === null || userId === undefined) return null;
  const member = table.members.find((each) => each.user_id === userId);
  if (member !== undefined) return member;
  const earlier = table.earlier_profiles?.find((each) => each.user_id === userId);
  const now = table.members.find((each) => each.user_id === earlier?.member_user_id);
  return earlier === undefined || now === undefined
    ? null
    : { ...now, name: earlier.name, color: earlier.color };
}
