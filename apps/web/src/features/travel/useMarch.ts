/** The next march: the chosen move, and why each of its two orders can't go. The line and the buttons read the same. */
import type { MoveView } from '@bxvtt/shared/bxapi';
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
}

export function useMarch(): March {
  const { chosen } = useDirection();
  const refusal = useOrderRefusal();
  if (chosen === null) {
    const reason = 'No direction chosen.';
    return { chosen, march: reason, forced: reason, shared: true };
  }
  const march = refusal('travel', chosen.rejections);
  const forced = refusal('travel', chosen.forced_rejections);
  return { chosen, march, forced, shared: march !== null && march === forced };
}
