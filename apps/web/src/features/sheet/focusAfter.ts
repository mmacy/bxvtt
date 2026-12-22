import { isShown } from '@/ui';

const LAYER = '[role="dialog"], [role="alertdialog"]';

/** How long to wait for the dialogs to close and the element to appear, in milliseconds. */
const WAIT_MS = 3000;

/** How long the element keeps focus against a dialog that returns focus late, in milliseconds. */
const HOLD_MS = 1000;

/**
 * Moves focus to an element once every dialog that held focus has closed, such as the new member's name in the
 * marching order after an add. It gives up after a few seconds.
 *
 * A closing dialog returns focus to the control that opened it from a timer that runs after the dialog leaves the
 * page, and on a slow device that can come after this has moved focus on. So for a moment after the move, focus that
 * leaves the element for anything outside a dialog comes back to it, unless the person pressed a key or the pointer.
 *
 * @param find - Finds the element, which may not be on the page yet.
 */
export function focusWhenSettled(find: () => HTMLElement | null): void {
  if (typeof window === 'undefined') return;
  const started = performance.now();
  let movedAt: number | null = null;
  let acted = false;
  const onAct = () => {
    acted = true;
  };
  document.addEventListener('keydown', onAct, true);
  document.addEventListener('pointerdown', onAct, true);
  const stop = () => {
    document.removeEventListener('keydown', onAct, true);
    document.removeEventListener('pointerdown', onAct, true);
  };
  const step = () => {
    if (acted) return stop();
    const now = performance.now();
    if (now - started >= WAIT_MS || (movedAt !== null && now - movedAt >= HOLD_MS)) return stop();
    const active = document.activeElement;
    const target = find();
    // A dialog that holds focus keeps it, unless the element is in the same dialog.
    const layer = active instanceof Element ? active.closest(LAYER) : null;
    if ((layer === null || layer.contains(target)) && target !== null && active !== target) {
      target.focus();
      movedAt ??= now;
    }
    window.requestAnimationFrame(step);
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
