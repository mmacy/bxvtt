import { useAction, useShortcut } from '@/app';
import { useLeaveAccess, usePartyAccess, useTownServices } from './hooks';
import { useRest } from './RestAndPrepare';
import { useTownUi, type TownSection } from './townUi';

/** Registers the shortcut that opens one page of the town. */
function usePlaceShortcut(id: string, section: TownSection, keys: string, label: string, enabled: boolean) {
  useShortcut({
    id: `town.${id}`,
    keys,
    label,
    group: 'Town',
    enabled,
    run: () => {
      useTownUi.getState().setSection(section, null, null);
    },
  });
}

/**
 * The town's keyboard shortcuts and command palette actions: the outfitter, the temple, the treasure buyers, the
 * inn, resting, and setting out. They add no controls to the screen, because the square's cards and the **Leave
 * town** card already show each place. Each is enabled only when its command is legal and the viewer may send it.
 */
export function TownShortcuts() {
  const services = useTownServices();
  const access = useLeaveAccess();
  const setSection = useTownUi((s) => s.setSection);
  const leaveOpen = useTownUi((s) => s.leaveOpen);
  const setLeaveOpen = useTownUi((s) => s.setLeaveOpen);
  const { rest, pending } = useRest();
  const restAccess = usePartyAccess('rest');

  const canLeave = services.leave && access.allowed;
  const on = !leaveOpen;
  usePlaceShortcut('outfitter', 'outfitter', 'o', 'Go to the outfitter', services.outfitter && on);
  usePlaceShortcut('temple', 'temple', 't', 'Go to the temple', services.temple && on);
  usePlaceShortcut('treasure', 'treasure', 'm', 'Go to the treasure buyers', services.treasure && on);
  usePlaceShortcut('rest', 'rest', 'shift+r', 'Go to the inn', services.rest && on);
  useShortcut({
    id: 'town.leave',
    keys: 'g',
    label: 'Set out for the dungeon',
    group: 'Town',
    enabled: canLeave && on,
    run: () => setLeaveOpen(true),
  });
  useAction({
    id: 'town.leave',
    label: 'Set out for the dungeon',
    group: 'Town',
    icon: 'door',
    shortcut: 'g',
    disabled: !canLeave,
    disabledReason: canLeave ? null : access.explanation,
    run: () => setLeaveOpen(true),
  });
  useAction({
    id: 'town.rest.night',
    label: 'Rest for a night',
    group: 'Town',
    icon: 'moon',
    disabled: !restAccess.allowed || !services.rest || pending,
    disabledReason: restAccess.explanation || services.reasons.rest,
    keywords: ['sleep', 'camp'],
    run: () => {
      setSection('rest', null, null);
      void rest('night');
    },
  });
  useAction({
    id: 'town.rest.day',
    label: 'Rest for a full day',
    group: 'Town',
    icon: 'sun',
    disabled: !restAccess.allowed || !services.rest || pending,
    disabledReason: restAccess.explanation || services.reasons.rest,
    keywords: ['heal', 'camp'],
    run: () => {
      setSection('rest', null, null);
      void rest('day');
    },
  });
  return null;
}
