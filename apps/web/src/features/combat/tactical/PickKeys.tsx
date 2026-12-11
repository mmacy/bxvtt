/**
 * The keys and the upkeep of a pick: Escape cancels it, the pick ends when its member is no longer the one shown or no
 * longer acts, and the area preview is asked while an area is aimed. It renders nothing.
 */
import { useEffect } from 'react';
import { useShortcut } from '@/app';
import { useTacticalView } from './hooks';
import { usePickState } from './pick';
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
  useEffect(() => {
    if (view === null) {
      cancel();
      openMenu(null);
    }
  }, [view, cancel, openMenu]);
  return null;
}
