import { useShortcut } from '@/app';
import { useDialogOpen } from '@/ui';

/**
 * Registers a keyboard shortcut of a fight. While a dialog is open, such as a character's sheet, the key does nothing,
 * so nobody declares an action or ends a turn behind it. The shortcut stays registered, because the list of keyboard
 * shortcuts is a dialog too and shows only the shortcuts that are enabled.
 *
 * @param definition - The shortcut, as `useShortcut` takes it.
 */
export function useBattleShortcut(definition: Parameters<typeof useShortcut>[0]): void {
  const dialogOpen = useDialogOpen();
  useShortcut({
    ...definition,
    run: (event) => {
      if (!dialogOpen) definition.run(event);
    },
  });
}
