import { useEffect, useSyncExternalStore } from 'react';

let openCount = 0;
let drawerCount = 0;
const listeners = new Set<() => void>();

function change(by: number) {
  openCount += by;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Whether a centred dialog is open. The toast stack reads it to show only its newest toast, and a page's shortcuts
 * read it to leave the page behind the dialog alone.
 */
export function useDialogOpen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => openCount > 0,
    () => false,
  );
}

/** Counts the component that calls it as an open dialog for as long as it is mounted. */
export function useCountAsOpenDialog(): void {
  useEffect(() => {
    change(1);
    return () => change(-1);
  }, []);
}

/** Counts the component that calls it as an open drawer for as long as it is mounted. */
export function useCountAsOpenDrawer(): void {
  useEffect(() => {
    drawerCount += 1;
    return () => {
      drawerCount -= 1;
    };
  }, []);
}

/**
 * Whether a dialog or a drawer is over the page, so that a message on the page can be out of sight, and is hidden from a
 * screen reader.
 */
export function isPageCovered(): boolean {
  return openCount + drawerCount > 0;
}
