import { useEffect, useState } from 'react';
import { describeProblem, getApi, underTitle, useTableId, useTableStoreApi } from '@/app';
import { Button } from '@/ui';

/** Only the open list or the referee's confirmation needs the destinations and losses. */
export function LoadAdventures({ gameNumber }: { gameNumber: number }) {
  const table = useTableId();
  const store = useTableStoreApi();
  const [error, setError] = useState('');
  useEffect(() => {
    if (error) return;
    let active = true;
    void getApi()
      .getTable(table, { campaign: 'adventures' })
      .then(
        ({ campaign }) => {
          if (active && campaign?.game_number === gameNumber)
            store.getState().receive({ type: 'campaign', campaign });
        },
        (cause: unknown) => {
          if (active) setError(underTitle(describeProblem(cause)));
        },
      );
    return () => {
      active = false;
    };
  }, [table, gameNumber, store, error]);
  return error ? (
    <div>
      <p role="alert">{error}</p>
      <Button onClick={() => setError('')}>Try again</Button>
    </div>
  ) : (
    <span role="status">Loading</span>
  );
}
