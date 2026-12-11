/**
 * The keys and the upkeep of a pick: Escape cancels it, the pick ends when its member is no longer the one shown or no
 * longer acts, or its option is gone from the turn's choices, and the area preview is asked while an area is aimed. It renders nothing.
 */
import { useEffect } from 'react';
import { useShortcut } from '@/app';
import { useTacticalSlice, useTacticalView } from './hooks';
import { stillOffered, usePickState } from './pick';
import { useTacticalUi } from './state';
import { useAreaDriver } from './useActions';

const GROUP = 'Battle';

export function PickKeys() {
  const pick = usePickState((s) => s.pick);
  const waiting = usePickState((s) => s.confirmation !== null);
  const cancel = usePickState((s) => s.cancelPick);
  const openMenu = usePickState((s) => s.openMenu);
  const selected = useTacticalUi((s) => s.selected);
  const view = useTacticalView();
  const { state } = useTacticalSlice();
  useAreaDriver();

  useShortcut({
    id: 'tactical.cancel',
    keys: 'escape',
    label: 'Cancel a pick',
    group: GROUP,
    unlisted: true,
    enabled: pick !== null && !waiting,
    run: cancel,
  });

  const acting = view?.acting.includes(pick?.memberId ?? '') ?? false;
  useEffect(() => {
    if (pick && (pick.memberId !== selected || !acting)) cancel();
  }, [pick, selected, acting, cancel]);
  // The pick came from a turn preview. When a newer state no longer offers its option, the pick ends.
  const preview = pick ? state?.turns[pick.memberId] : undefined;
  useEffect(() => {
    if (pick && state !== null && !stillOffered(pick, preview)) cancel();
  }, [pick, state, preview, cancel]);
  useEffect(() => {
    if (view === null) {
      cancel();
      openMenu(null);
    }
  }, [view, cancel, openMenu]);
  return null;
}
