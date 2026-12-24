import { useAction, usePlayerView, useShortcut } from '@/app';
import { useDialogOpen } from '@/ui';
import { useRestUi } from '@/features/rest';
import { useExchangers } from './ExchangeDialog';
import { usePartyAccess, useSetOut, useTownServices } from './hooks';
import { serviceVerb, townCards } from './services';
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
    label: serviceVerb('hiring_hall'),
    group: 'Town',
    icon: 'users',
    shortcut: 'h',
    run: () => setSection('retainers'),
  });
  return null;
}

/**
 * The town's keyboard shortcuts and command palette actions: the outfitter, the temple, the treasure buyer, the
 * retainers, the money changer, resting, and setting out. A shortcut to a place has the verb of the place's card. They add no controls to the screen, because the square's cards and the
 * town's bar already show them. Each is enabled only when its command is legal and the viewer may send
 * it, which leaves out what the town lacks.
 */
export function TownShortcuts() {
  const services = useTownServices();
  const { allowed: canLeave, reason: cantLeave } = useSetOut();
  const leaveOpen = useTownUi((s) => s.leaveOpen);
  const setLeaveOpen = useTownUi((s) => s.setLeaveOpen);
  const showRest = useRestUi((s) => s.show);
  const closeRest = useRestUi((s) => s.close);
  const restOpen = useRestUi((s) => s.card === 'rest');
  const restAccess = usePartyAccess('rest');
  const setExchangeOpen = useTownUi((s) => s.setExchangeOpen);
  const view = usePlayerView();
  // The money changer's card opens the dialog, so the key works where the card's button does.
  const changer = view !== null && townCards(view).some((card) => card.page === null);
  const exchanges = useExchangers().reason === null && changer;

  const dialogOpen = useDialogOpen();
  const on = !leaveOpen;
  usePlaceShortcut('outfitter', 'outfitter', 'o', serviceVerb('outfitter'), services.outfitter && on);
  usePlaceShortcut('temple', 'temple', 't', serviceVerb('temple'), services.temple && on);
  usePlaceShortcut('treasure', 'treasure', 'm', serviceVerb('treasure_buyer'), services.treasure && on);
  usePlaceShortcut('retainers', 'retainers', 'h', serviceVerb('hiring_hall'), services.hire && on);
  useShortcut({
    id: 'town.exchange',
    keys: 'x',
    label: serviceVerb('money_changer'),
    group: 'Town',
    enabled: exchanges && on,
    run: () => {
      if (!dialogOpen) setExchangeOpen(true);
    },
  });
  useShortcut({
    id: 'town.rest',
    keys: 'shift+r',
    label: 'Rest',
    group: 'Town',
    enabled: services.rest && on,
    run: () => {
      if (dialogOpen) return;
      if (restOpen) closeRest();
      else showRest('rest');
    },
  });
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
    id: 'town.rest',
    label: 'Rest',
    group: 'Town',
    icon: 'moon',
    shortcut: 'shift+r',
    disabled: !restAccess.allowed || !services.rest,
    disabledReason: restAccess.explanation || services.reasons.rest,
    keywords: ['sleep', 'camp', 'heal'],
    run: () => showRest('rest'),
  });
  return services.hire ? <HireAction /> : null;
}
