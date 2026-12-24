import { useAction, useShortcut } from '@/app';
import { useDialogOpen } from '@/ui';
import { usePartyAccess, useSetOut, useTownServices } from './hooks';
import { useRest } from './RestAndPrepare';
import { useTownUi, type TownSection } from './townUi';

/** Registers the shortcut that opens one page of the town. */
function usePlaceShortcut(id: string, section: TownSection, keys: string, label: string, enabled: boolean) {
  const dialogOpen = useDialogOpen();
  useShortcut({
    id: `town.${id}`,
    keys,
    label,
    group: 'Town',
    enabled,
    // A dialog belongs to the page behind it, such as an offer to a person for hire, so the page stays. The
    // shortcut stays enabled, because the list of keyboard shortcuts is a dialog too and shows only those.
    run: () => {
      if (!dialogOpen) useTownUi.getState().setSection(section);
    },
  });
}

/** The command palette's entry for hiring, in a town with someone for hire. */
function HireAction() {
  const setSection = useTownUi((s) => s.setSection);
  useAction({
    id: 'town.retainers',
    label: 'Hire and pay retainers',
    group: 'Town',
    icon: 'users',
    shortcut: 'h',
    run: () => setSection('retainers'),
  });
  return null;
}

/**
 * The town's keyboard shortcuts and command palette actions: the outfitter, the temple, the treasure buyer, the
 * inn, the retainers, resting, and setting out. They add no controls to the screen, because the square's cards and the
 * town's bar already show them. Each is enabled only when its command is legal and the viewer may send
 * it, which leaves out what the town lacks.
 */
export function TownShortcuts() {
  const services = useTownServices();
  const { allowed: canLeave, reason: cantLeave } = useSetOut();
  const setSection = useTownUi((s) => s.setSection);
  const leaveOpen = useTownUi((s) => s.leaveOpen);
  const setLeaveOpen = useTownUi((s) => s.setLeaveOpen);
  const { rest, pending } = useRest();
  const restAccess = usePartyAccess('rest');

  const dialogOpen = useDialogOpen();
  const on = !leaveOpen;
  usePlaceShortcut('outfitter', 'outfitter', 'o', 'Visit the store', services.outfitter && on);
  usePlaceShortcut('temple', 'temple', 't', 'Visit the temple', services.temple && on);
  usePlaceShortcut('treasure', 'treasure', 'm', 'Visit the treasure buyer', services.treasure && on);
  usePlaceShortcut('rest', 'rest', 'shift+r', 'Visit the inn', services.rest && on);
  usePlaceShortcut('retainers', 'retainers', 'h', 'Hire and pay retainers', services.hire && on);
  useShortcut({
    id: 'town.leave',
    keys: 'g',
    label: 'Set out for the dungeon',
    group: 'Town',
    enabled: canLeave && on,
    run: () => {
      if (!dialogOpen) setLeaveOpen(true);
    },
  });
  useAction({
    id: 'town.leave',
    label: 'Set out for the dungeon',
    group: 'Town',
    icon: 'door',
    shortcut: 'g',
    disabled: !canLeave,
    disabledReason: cantLeave,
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
      setSection('rest');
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
      setSection('rest');
      void rest('day');
    },
  });
  return services.hire ? <HireAction /> : null;
}
