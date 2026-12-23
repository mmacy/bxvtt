/** The one mark for the viewer's own characters, the same on every screen. */
import { Badge, PlayerChip } from '@/ui';
import { useAlone, useNoReferee, useTableUser } from './table/hooks';

/**
 * The mark for a character whose seat the viewer holds: the **Yours** badge, or in a game with no referee, where every
 * character has a player's chip, the viewer's own chip with **You**. Decide with `useIsYours`. It draws nothing for a
 * person alone in a game with no referee, because everyone in the party is theirs.
 */
export function YoursBadge({ className }: { className?: string }) {
  const alone = useAlone();
  const noReferee = useNoReferee();
  const user = useTableUser();
  if (alone) return null;
  const passed = className === undefined ? {} : { className };
  if (noReferee && user !== null)
    return <PlayerChip name={user.name} color={user.color} label="You" {...passed} />;
  return (
    <Badge tone="neutral" appearance="outline" {...passed}>
      Yours
    </Badge>
  );
}
