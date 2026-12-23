import type { TableDetail } from '@bxvtt/shared/protocol';
import { useCallback } from 'react';
import { useApiAction, useTableStoreApi, type ProblemMessage } from '@/app';

type Options = Parameters<ReturnType<typeof useApiAction>['run']>[1];
type Answer = { ok: true; value: TableDetail } | { ok: false; problem: ProblemMessage };

/**
 * Sends a change of the open table before its game starts, and takes the table that the server answers with.
 *
 * The server also sends each change to everyone over the WebSocket, before it answers. When a table arrived that way
 * while the request ran, it's as new as the answer or newer, so the answer goes unused. Otherwise an answer that arrives
 * late would undo what someone else changed meanwhile, until the next change.
 *
 * @returns A function that runs a request, and resolves to what `run` of `useApiAction` does.
 */
export function useTableRequest(): (work: () => Promise<TableDetail>, options?: Options) => Promise<Answer> {
  const store = useTableStoreApi();
  const { run } = useApiAction();
  return useCallback(
    async (work, options) => {
      const before = store.getState().table;
      const result = await run(work, options);
      if (result.ok && store.getState().table === before) store.getState().receiveTable(result.value);
      return result;
    },
    [store, run],
  );
}
