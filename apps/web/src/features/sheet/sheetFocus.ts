import { useMemo, type RefObject } from 'react';
import { isShown } from '@/ui';
import { memberRowButton } from './focusAfter';

/** The name at the top of the open sheet, which takes focus when a control on the sheet goes with what it did. */
export function sheetName(): HTMLElement | null {
  const name = document.querySelector<HTMLElement>('[data-sheet-name]');
  return isShown(name) ? name : null;
}

/**
 * Where focus goes when a dialog about a person closes and the control that opened it has left the page: the name at the
 * top of the open sheet, or the person's name in the marching order when no sheet is open.
 *
 * @param memberId - The person.
 */
export function useReturnToPerson(memberId: string): RefObject<HTMLElement | null> {
  return useMemo(
    () => ({
      get current(): HTMLElement | null {
        return sheetName() ?? memberRowButton(memberId);
      },
    }),
    [memberId],
  );
}
