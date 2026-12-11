/** Small hooks of the frame around the battle that read the table's rules for the grid. */
import { useTableStore } from '@/app';

/** How the party's members share its turn under side initiative: in phases (the default) or a member at a time. */
export function useSideTurns(): 'phases' | 'combatants' {
  return useTableStore((s) =>
    s.table?.settings.ruleset.tactical_side_turns === 'combatants' ? 'combatants' : 'phases',
  );
}
