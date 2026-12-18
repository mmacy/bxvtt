import { isShown } from '@/ui';

const LAYER = '[role="dialog"], [role="alertdialog"]';

/** How long to wait for the dialogs to close and the element to appear, in milliseconds. */
const WAIT_MS = 3000;

/**
 * Moves focus to an element once every dialog that held focus has closed and given it back, such as the new member's
 * name in the marching order after an add. A dialog returns focus to the control that opened it when it closes, so
 * this waits for that and then moves focus on. It gives up after a few seconds.
 *
 * @param find - Finds the element, which may not be on the page yet.
 */
export function focusWhenSettled(find: () => HTMLElement | null): void {
  if (typeof window === 'undefined') return;
  const started = performance.now();
  const step = () => {
    const active = document.activeElement;
    const inLayer = active instanceof Element && active.closest(LAYER) !== null;
    const target = find();
    if (!inLayer && target !== null) {
      target.focus();
      return;
    }
    if (performance.now() - started < WAIT_MS) window.requestAnimationFrame(step);
  };
  window.requestAnimationFrame(step);
}

/** The first element that matches a selector and shows. The party panel can be on the page more than once. */
function firstShown(selector: string): HTMLElement | null {
  for (const element of document.querySelectorAll<HTMLElement>(selector)) {
    if (isShown(element)) return element;
  }
  return null;
}

/** The name button of a member's row in the marching order, where it shows. */
export function memberRowButton(memberId: string): HTMLElement | null {
  return firstShown(`ol[aria-label="Marching order"] [data-member-id="${CSS.escape(memberId)}"]`);
}

/**
 * The party panel's **Marching order** heading, where it shows, made focusable. It takes focus after a member leaves.
 * `data-marching-order-heading` marks its text, because the kit's section label takes no attributes.
 */
export function marchingOrderHeading(): HTMLElement | null {
  const heading = firstShown('[data-marching-order-heading]')?.closest<HTMLElement>('h1, h2, h3, h4') ?? null;
  if (heading !== null) heading.tabIndex = -1;
  return heading;
}
