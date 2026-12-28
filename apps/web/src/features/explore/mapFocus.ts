import { useEffect, useRef, type FocusEventHandler } from 'react';
import { useShownMode } from '@/app';

/**
 * The map on the stage, which takes focus after an act. In a dungeon all four arrow keys then go on moving the party, and
 * outdoors the keys read the map of the country.
 */
export function mapCanvas(): HTMLElement | null {
  return document.querySelector<HTMLElement>('canvas[aria-roledescription="map"], canvas[data-hex-map]');
}

/**
 * Moves focus to the map after an act from the page, as the action bar does after its own. A menu gives focus back to its
 * button as it goes, so this waits until it has, and a dialog that the act opened keeps focus.
 */
export function focusMapAfterAct(tries = 0): void {
  requestAnimationFrame(() => {
    if (tries < 60 && document.querySelector('[role="menu"]') !== null) return focusMapAfterAct(tries + 1);
    setTimeout(() => {
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]') === null)
        mapCanvas()?.focus({ preventScroll: true });
    });
  });
}

/**
 * Moves focus to the map when the control that had it goes away, such as **Take** once the treasure is empty. The browser
 * drops focus on the page body instead. When an encounter took the control away, focus goes to the encounter's heading, and
 * `MeetingAnnouncer` moves it.
 *
 * @returns The `onFocus` handler for the element around the controls.
 */
export function useFocusFallsToMap(): FocusEventHandler {
  const last = useRef<Element | null>(null);
  const mode = useShownMode();
  const modeWas = useRef(mode);
  useEffect(() => {
    const met = mode === 'encounter' && modeWas.current !== mode;
    modeWas.current = mode;
    if (last.current === null || last.current.isConnected) return;
    last.current = null;
    if (met) return;
    if (document.activeElement === null || document.activeElement === document.body)
      mapCanvas()?.focus({ preventScroll: true });
  });
  return (event) => {
    last.current = event.target;
  };
}
