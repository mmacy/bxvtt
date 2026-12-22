/**
 * The "New level" badge: the level this browser last acknowledged for each party member at a table, kept in browser
 * storage. A member whose level is higher than that has a new level, which the member's player sees on the party
 * panel's row and in the sheet header until they open the sheet. The referee sees it for a member in an empty seat.
 */
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import {
  scopedStorage,
  useCombatStage,
  useIsReferee,
  useIsYours,
  useParty,
  usePartyMember,
  useOrders,
  useTableId,
} from '@/app';

const store = scopedStorage('sheet');

type Levels = Record<string, number>;

function storedLevels(tableId: string): Levels {
  const value = store.read(`levels.${tableId}`);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const levels: Levels = {};
  for (const [id, level] of Object.entries(value)) if (typeof level === 'number') levels[id] = level;
  return levels;
}

interface AcknowledgedState {
  /** The acknowledged level of each member, by table. A table's levels load from storage on first use. */
  tables: Record<string, Levels>;
  /** Records levels for some members at a table. */
  record: (tableId: string, levels: Levels) => void;
}

const useAcknowledged = create<AcknowledgedState>()((set, get) => ({
  tables: {},
  record: (tableId, levels) => {
    const current = get().tables[tableId] ?? storedLevels(tableId);
    if (Object.entries(levels).every(([id, level]) => current[id] === level)) return;
    const next = { ...current, ...levels };
    store.write(`levels.${tableId}`, next);
    set((state) => ({ tables: { ...state.tables, [tableId]: next } }));
  },
}));

/** The acknowledged levels at this table. */
function useTableLevels(): Levels {
  const tableId = useTableId();
  const kept = useAcknowledged((s) => s.tables[tableId]);
  const [stored] = useState(() => storedLevels(tableId));
  return kept ?? stored;
}

/**
 * Records the level of each party member this browser hasn't seen at the table, with no badge, so a page load never
 * marks everyone. A member below the recorded level, as after an energy drain, a restored save, or a new game,
 * records the lower level, so the level regained shows the badge. Render it once for the whole play screen.
 */
export function useRecordPartyLevels(): void {
  const tableId = useTableId();
  const party = useParty();
  const levels = useTableLevels();
  useEffect(() => {
    const unseen: Levels = {};
    for (const member of party) {
      const recorded = levels[member.id];
      if (recorded === undefined || member.level < recorded) unseen[member.id] = member.level;
    }
    if (Object.keys(unseen).length > 0) useAcknowledged.getState().record(tableId, unseen);
  }, [party, levels, tableId]);
}

/** Whether the viewer sees a member's "New level" badge: the member's player, or a referee for an empty seat. */
function useBadgeViewer(): (memberId: string) => boolean {
  const isYours = useIsYours();
  const referee = useIsReferee();
  const seats = useOrders();
  return (memberId: string) =>
    isYours(memberId) || (referee && !seats.some((seat) => seat.member_id === memberId && seat.user_id));
}

/**
 * Whether each member has a new level the viewer hasn't acknowledged, for the party panel's rows. No member has one
 * while a fight's last round plays back, so the badge never shows before the board or the summary plays the round
 * that gained it, as the level card waits.
 */
export function useNewLevels(): (member: { id: string; level: number }) => boolean {
  const levels = useTableLevels();
  const viewer = useBadgeViewer();
  const playing = useCombatStage((s) => s.playing);
  return (member) => {
    const acknowledged = levels[member.id];
    return !playing && acknowledged !== undefined && member.level > acknowledged && viewer(member.id);
  };
}

/**
 * Whether the open sheet's header shows "New level". Opening the sheet acknowledges the member's level, so the badge
 * leaves the party panel's row at once and stays in the header until the sheet closes.
 *
 * @param memberId - The member whose sheet is open, or `null` while the sheet is closed.
 */
export function useSheetNewLevel(memberId: string | null): boolean {
  const tableId = useTableId();
  const member = usePartyMember(memberId);
  const isNew = useNewLevels();
  const fresh = member !== null && isNew(member);
  const [shown, setShown] = useState<{ memberId: string | null; badge: boolean }>({ memberId, badge: fresh });
  // A sheet opened for another member starts again, and a new level while the sheet is open shows the badge. Both
  // adjust state during render, as React recommends.
  let current = shown;
  if (shown.memberId !== memberId) current = { memberId, badge: fresh };
  else if (fresh && !shown.badge) current = { memberId, badge: true };
  if (current !== shown) setShown(current);
  const level = member?.level ?? null;
  useEffect(() => {
    if (fresh && memberId !== null && level !== null)
      useAcknowledged.getState().record(tableId, { [memberId]: level });
  }, [fresh, memberId, level, tableId]);
  return current.badge;
}
