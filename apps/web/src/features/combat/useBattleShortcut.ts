import { useCombatStage, useShortcut } from '@/app';

export const BATTLE_LAYER = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

/** Leave shortcuts in the help list while a dialog, popover or menu has the keyboard. */
export function useBattleShortcut({
  duringPlayback,
  ...definition
}: Parameters<typeof useShortcut>[0] & { duringPlayback?: boolean }): void {
  useShortcut({
    ...definition,
    run: (event) => {
      if (document.querySelector(BATTLE_LAYER)) return;
      if (!duringPlayback && useCombatStage.getState().playing) return;
      definition.run(event);
    },
  });
}
