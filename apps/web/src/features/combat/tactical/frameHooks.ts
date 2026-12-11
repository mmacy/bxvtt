/** Small hooks of the frame around the battle that read the table's rules for the grid. */
import { useLayoutEffect } from 'react';
import { useTableStore } from '@/app';
import { useIndividualInitiative } from './hooks';
import { resetFrame } from './frame';

/** How the party's members share its turn under side initiative: in phases (the default) or a member at a time. */
export function useSideTurns(): 'phases' | 'combatants' {
  return useTableStore((s) =>
    s.table?.settings.ruleset.tactical_side_turns === 'combatants' ? 'combatants' : 'phases',
  );
}

/** Whether the party's members act together, in the phases of the party's turn, so no one of them stands out. */
export function usePartyInPhases(): boolean {
  const individual = useIndividualInitiative();
  return useSideTurns() === 'phases' && !individual;
}

/**
 * Clears the frame's state, which lives outside any component, when the stage mounts and unmounts and when the table
 * or its game session changes, so a new battle never shows the last one's order or account. It runs as a layout
 * effect, before the strip's own effects record the round that is open.
 */
export function useResetFrame(): void {
  const tableId = useTableStore((s) => s.tableId);
  const sessionId = useTableStore((s) => s.game?.session_id ?? null);
  useLayoutEffect(() => {
    resetFrame();
    return resetFrame;
  }, [tableId, sessionId]);
}
