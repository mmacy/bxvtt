import { useEffect, useRef, type FocusEventHandler } from 'react';

/** The map, which takes focus after an act, so all four arrow keys go on moving the party. */
export function mapCanvas(): HTMLElement | null {
  return document.querySelector<HTMLElement>('canvas[aria-roledescription="map"]');
}

/**
 * Moves focus to the map when the control that had it goes away, such as **Take** once the treasure is empty. The browser
 * drops focus on the page body instead.
 *
 * @returns The `onFocus` handler for the element around the controls.
 */
export function useFocusFallsToMap(): FocusEventHandler {
  const last = useRef<Element | null>(null);
  useEffect(() => {
    if (last.current === null || last.current.isConnected) return;
    last.current = null;
    if (document.activeElement === null || document.activeElement === document.body)
      mapCanvas()?.focus({ preventScroll: true });
  });
  return (event) => {
    last.current = event.target;
  };
}
