import { joinList, memberName } from '@bxvtt/shared/text';
import { useBoardBehind, useGame, useNoReferee, useTextContext } from '@/app';
import { Banner } from '@/ui';

/** The title of every notice about a party with no player character standing. */
export const NO_CHARACTER_STANDS = 'No player character is standing';

/**
 * The banner on the board of a fight that goes on with no player character standing, in a game with no referee. The
 * server says who is left. The banner waits for the round that felled the last one to play, and draws nothing at any
 * other time.
 */
export function FightLastStanding() {
  const noReferee = useNoReferee();
  const last = useGame()?.last_standing ?? null;
  const behind = useBoardBehind();
  const ctx = useTextContext();
  if (!noReferee || last === null || behind) return null;
  const names = last.map((id) => memberName(id, ctx));
  return (
    <Banner tone="danger" icon="skull" announce="status" title={NO_CHARACTER_STANDS}>
      {`${joinList(names)} still ${names.length === 1 ? 'takes' : 'take'} orders.`}
    </Banner>
  );
}
