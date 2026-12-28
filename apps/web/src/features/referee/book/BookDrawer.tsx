/**
 * The adventure module's drawer: the module on a window narrower than `breakpoints.wide`, and wherever the window
 * has no room beside the map for a pane. It is a modal drawer over the whole screen, like the rules reference, and
 * over the whole width on a phone. Its content is the module itself, so a window that crosses `breakpoints.wide`
 * moves the module between the drawer and the pane without rebuilding it. See {@link BookSlot}.
 */
import type { ReactNode } from 'react';
import { Drawer, useMediaQuery } from '@/ui';
import styles from './book.module.css';

export interface BookDrawerProps {
  open: boolean;
  onClose: () => void;
  /** The module's place in the drawer: a {@link BookSlot}. */
  children: ReactNode;
  /** Runs as the drawer closes, before focus returns to the opener. See the kit's `Drawer`. */
  onCloseAutoFocus?: (event: Event) => void;
}

export function BookDrawer({ open, onClose, children, onCloseAutoFocus }: BookDrawerProps) {
  const phone = useMediaQuery('(max-width: 639px)');
  return (
    <Drawer
      stays
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Adventure module"
      closeLabel="Close the adventure module"
      onCloseAutoFocus={onCloseAutoFocus}
      hideTitle
      // The module takes focus itself once its pages are in the drawer, so the close button never has it.
      initialFocus="content"
      flush
      dimmed={false}
      width={phone ? '100vw' : 'min(900px, 92vw)'}
      className={styles.drawer}
    >
      {children}
    </Drawer>
  );
}
