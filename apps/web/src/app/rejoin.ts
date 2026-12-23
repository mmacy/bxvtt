/**
 * Rejoining a table after signing in from a new browser or tunnel address. A returning player sends a rejoin
 * request for their offline seat, and a referee approves or declines it. This module holds the referee's hooks
 * and the visitor's cancellation helpers.
 *
 * ```tsx
 * const requests = useRejoinRequests();
 * const { approve, decline, pending } = useDecideRejoin();
 * <Button onClick={() => void approve(request.id)}>Approve</Button>
 * ```
 */
import { isProblem } from '@bxvtt/shared/client';
import type { RejoinRequestSummary } from '@bxvtt/shared/protocol';
import { useCallback } from 'react';
import { create } from 'zustand';
import { getApi } from './api';
import { useApiAction } from './commands';
import { useTableStore, useTableStoreApi } from './table/context';

/**
 * The table's pending rejoin requests, oldest first. At a table with a referee, a player gets an empty list. In a game with
 * no referee, everyone gets them.
 */
export function useRejoinRequests(): RejoinRequestSummary[] {
  return useTableStore((s) => s.rejoinRequests);
}

/** Approves or declines a pending rejoin request, and keeps the list the server returns. */
export function useDecideRejoin(): {
  approve: (requestId: string) => Promise<boolean>;
  decline: (requestId: string) => Promise<boolean>;
  pending: boolean;
} {
  const store = useTableStoreApi();
  const { run, pending } = useApiAction();
  const noReferee = useTableStore((s) => s.table?.kind === 'no_referee');
  const decide = useCallback(
    async (requestId: string, approve: boolean) => {
      const { tableId, rejoinRequests } = store.getState();
      const name = rejoinRequests.find((request) => request.id === requestId)?.name;
      const errorTitle = noReferee
        ? approve
          ? name && `Couldn't let ${name} in`
          : "Couldn't decline the request"
        : approve
          ? "Couldn't approve rejoin request"
          : "Couldn't decline rejoin request";
      const result = await run(
        () =>
          approve ? getApi().approveRejoin(tableId, requestId) : getApi().declineRejoin(tableId, requestId),
        { errorTitle },
      );
      if (result.ok) store.setState({ rejoinRequests: result.value.items });
      return result.ok;
    },
    [store, run, noReferee],
  );
  return {
    approve: useCallback((requestId: string) => decide(requestId, true), [decide]),
    decline: useCallback((requestId: string) => decide(requestId, false), [decide]),
    pending,
  };
}

/**
 * The game that a friend let this browser in to, until the person closes the banner that says what came with the place. It
 * lives as long as the page, so the banner shows once.
 */
export const useCameBack = create<{ tableId: string | null; note: (tableId: string | null) => void }>()(
  (set) => ({ tableId: null, note: (tableId) => set({ tableId }) }),
);

function cancelPath(requestId: string): string {
  return `/api/rejoin/${encodeURIComponent(requestId)}/cancel`;
}

/**
 * Ends the visitor's waiting rejoin request, so the referee's prompt drops it at once. Call it before the page
 * stops waiting.
 *
 * @param requestId - The ticket's `request_id`.
 * @param secret - The ticket's `secret`.
 * @throws BxvttProblemError when the server refuses, such as `rejoin_not_pending` for a request that already ended.
 */
export async function cancelRejoin(requestId: string, secret: string): Promise<void> {
  await getApi().cancelRejoin(requestId, secret);
}

/**
 * Ends the visitor's waiting rejoin request while the page goes away (the tab closes, or the browser leaves the
 * page). It sends a beacon, or a `keepalive` request where beacons aren't available, which the browser finishes
 * after the page is gone. It never throws.
 *
 * @param requestId - The ticket's `request_id`.
 * @param secret - The ticket's `secret`.
 */
export function cancelRejoinOnLeave(requestId: string, secret: string): void {
  const body = JSON.stringify({ secret });
  try {
    // The server reads a beacon's text body as JSON.
    if (typeof navigator.sendBeacon === 'function' && navigator.sendBeacon(cancelPath(requestId), body))
      return;
    void fetch(cancelPath(requestId), {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body,
    }).catch(() => undefined);
  } catch {
    // The page is going away, and the server ends a request nobody polls within 20 seconds anyway.
  }
}

/**
 * Whether a failed status poll may succeed if the page asks again: the network dropped, the server is restarting,
 * or it asked the page to slow down. Any other problem is the server's definite answer.
 */
export function isTransientFailure(error: unknown): boolean {
  if (!isProblem(error)) return true;
  const { status, code } = error.problem;
  return status >= 500 || status === 408 || status === 429 || code === 'invalid_response';
}
