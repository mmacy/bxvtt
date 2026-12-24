import type { MemberView } from '@bxvtt/shared/bxapi';

/** What says whether somebody leaves the party, and whether anybody is left to leave. */
type Follower = Pick<MemberView, 'conditions' | 'kind' | 'retainer'>;

/**
 * Whether a member is a retainer who deserts, and so takes no order but to flee.
 *
 * While no player character stands, nobody is left to leave: the game service keeps the retainer in the party and takes
 * their orders as it does any retainer's, at every kind of table. Its player view still has `retainer.deserting` set
 * then (`RetainerView.deserting`), so this reads the party too. Read the field alone here once the view stops marking such
 * a member. What the party pays and who checks loyalty follow the field, because the game service's own rules do.
 *
 * @param member - The member.
 * @param party - The party of the same player view.
 */
export function isDeserting(member: Pick<MemberView, 'retainer'>, party: readonly Follower[]): boolean {
  return (
    member.retainer?.deserting === true &&
    party.some(
      ({ conditions, kind }) =>
        // A member from before osrlib 2.35.0 has no kind, and every member was a player character then.
        (kind ?? 'player_character') === 'player_character' &&
        !conditions.includes('dead') &&
        !conditions.includes('petrified'),
    )
  );
}
