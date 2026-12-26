/**
 * The menu of every choice at a place on the board (spec 3.3), opened by a right-click, a long press, or Shift+F10.
 * It opens at the point the person chose, and its entries come from the same choices as a click.
 */
import { DropdownMenu } from '@/ui';
import type { SquareMenuState } from './useBoardInput';
import styles from './actions.module.css';

export function SquareMenu({ menu }: { menu: SquareMenuState | null }) {
  if (!menu) return null;
  return (
    <DropdownMenu
      open
      onOpenChange={(open) => {
        if (!open) menu.close();
      }}
      items={menu.entries}
      openedByPress={menu.byPress}
      side="bottom"
      align="start"
      trigger={
        <span
          className={styles.menuAnchor}
          style={{ left: menu.at[0], top: menu.at[1] }}
          aria-hidden="true"
        />
      }
    />
  );
}
