/**
 * Whether a dialog, a popover, or a menu is over the page. Everything on this page that opens over it has one of these
 * roles. The kit's own count has only the dialogs in the middle of the screen, and a popover beside a hex isn't one.
 */
export function somethingInFront(): boolean {
  return document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]') !== null;
}
