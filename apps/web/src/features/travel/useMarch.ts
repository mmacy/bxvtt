/** The next march: the chosen move, and why each of its two orders can't go. The line and the buttons read the same. */
import type { MoveView } from '@bxvtt/shared/bxapi';
import { useCaller, useNoReferee, useTableSettings } from '@/app';
import { useDirection } from './direction';
import { useOrderRefusal } from './orders';

export interface March {
  chosen: MoveView | null;
  /** Why the party can't march, or `null`. */
  march: string | null;
  /** Why it can't force a march, or `null`. */
  forced: string | null;
  /** Whether both are off for the same reason, which then shows once. */
  shared: boolean;
  /** Whether the reason for both is who the caller is, which the row over the line says at a table with a referee. */
  callers: boolean;
}

export function useMarch(): March {
  const { chosen } = useDirection();
  const refusal = useOrderRefusal();
  const noReferee = useNoReferee();
  const settings = useTableSettings();
  const { member, isMe } = useCaller();
  if (chosen === null) {
    const reason = 'No direction chosen.';
    return { chosen, march: reason, forced: reason, shared: true, callers: false };
  }
  const march = refusal('travel', chosen.rejections);
  const forced = refusal('travel', chosen.forced_rejections);
  const shared = march !== null && march === forced;
  const row = !noReferee && settings?.party_control === 'caller' && !isMe;
  // A caller who has left the table has no name in the row.
  const named = member !== null || settings?.caller_user_id === null;
  return { chosen, march, forced, shared, callers: shared && row && named && march === refusal('travel') };
}
