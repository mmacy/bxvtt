import { useEffect, useSyncExternalStore } from 'react';

let openCount = 0;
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
