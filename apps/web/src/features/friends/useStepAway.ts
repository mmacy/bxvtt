import { getApi, useApiAction, useTableId } from '@/app';

/**
 * Steps away from a game with no referee, so the friends who are here may give the orders of the person's characters, and
 * comes back. The server tells every browser in the game who is away, so nothing here keeps it.
 */
export function useStepAway(): {
  /** Resolves to whether it went through. */
  stepAway: () => Promise<boolean>;
  comeBack: () => Promise<boolean>;
  busy: boolean;
} {
  const tableId = useTableId();
  const { run, pending } = useApiAction();
  const set = async (away: boolean) => (await run(() => getApi().setAway(tableId, away))).ok;
  return { stepAway: () => set(true), comeBack: () => set(false), busy: pending };
}
