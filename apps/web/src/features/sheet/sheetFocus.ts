import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { isShown } from '@/ui';
import { marchingOrderHeading, memberRowButton } from './focusAfter';

/** The name at the top of the open sheet, which takes focus when a control on the sheet goes with what it did. */
export function sheetName(): HTMLElement | null {
  const name = document.querySelector<HTMLElement>('[data-sheet-name]');
  return isShown(name) ? name : null;
}

/**
 * Where focus goes when a dialog about a person closes and the control that opened it has left the page: the name at the
 * top of the open sheet, or the person's name in the marching order when no sheet is open. When the person has left the
 * party, it's the **Marching order** heading. On a phone the party is behind a button, so it's the stage.
 *
 * @param memberId - The person.
 */
export function useReturnToPerson(memberId: string): RefObject<HTMLElement | null> {
  return useMemo(
    () => ({
      get current(): HTMLElement | null {
        return (
          sheetName() ??
          memberRowButton(memberId) ??
          marchingOrderHeading() ??
          document.querySelector<HTMLElement>('main')
        );
      },
    }),
    [memberId],
  );
}

/**
 * Closes a dialog whose choice went away while it was open, such as when someone else made the choice or a fight began.
 *
 * @param gone - Whether the dialog is open and its choice is gone. Leave out a choice that the dialog itself is sending.
 * @param close - Closes the dialog.
 */
export function useCloseWhenGone(gone: boolean, close: () => void): void {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (gone) latest.current();
  }, [gone]);
}
