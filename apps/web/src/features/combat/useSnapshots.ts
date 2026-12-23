import type { EncounterView } from '@bxvtt/shared/bxapi';
import { useEffect } from 'react';
import { useTableStore, useTableStoreApi } from '@/app';
import { recordSnapshot } from './memory';

/** The session of the game on screen, or an empty string with no game, for a component that reads the memory. */
export function useMemorySession(): string {
  return useTableStore((s) => s.game?.session_id ?? '');
}

/**
 * Records the encounter, the party, and the referee state at every game revision the table receives while the
 * calling component is mounted, so a round's playback can hold the view from before the round.
 *
 * It listens to the store, not to the component's renders. When two game frames arrive in one render, a render-time
 * effect sees only the second one, and the revision between them would have no snapshot.
 *
 * @param pick - Which encounter to record from the player view. Pass a stable function.
 */
export function useRecordSnapshots(pick: (encounter: EncounterView | null) => EncounterView | null): void {
  const store = useTableStoreApi();
  useEffect(() => {
    const record = (game: ReturnType<typeof store.getState>['game']) => {
      if (game === null) return;
      recordSnapshot({
        sessionId: game.session_id,
        revision: game.revision,
        encounter: pick(game.view.encounter ?? null),
        party: game.view.party,
        companions: game.view.companions,
        marching_order: game.view.marching_order,
        referee: game.referee ?? null,
      });
    };
    record(store.getState().game);
    return store.subscribe((state, previous) => {
      if (state.game !== previous.game) record(state.game);
    });
  }, [store, pick]);
}
