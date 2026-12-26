/**
 * Which press may choose an entry of a menu. Radix chooses the entry under a release when the press began elsewhere, so
 * that a person can press the menu's button, drag to an entry, and let go. It doesn't ask where that press began. A mouse
 * button held on another control while the keyboard opens a menu would also choose what it's let go over.
 */
import { useMemo, useRef, type PointerEvent } from 'react';

/** What a pointer last went down on, anywhere on the page. */
let lastPress: EventTarget | null = null;
let tracking = false;

function trackPress(): void {
  if (tracking || typeof window === 'undefined') return;
  tracking = true;
  window.addEventListener(
    'pointerdown',
    (event) => {
      lastPress = event.target;
    },
    true,
  );
}

/**
 * The handlers for a dropdown menu's content. They drop the release of a press that began outside the menu and its button.
 * React sends them the events of the submenus too, wherever those are on the page.
 *
 * @param openedByPress - Whether a press outside the menu's button opened the menu, so that press may end on an entry.
 */
export function useMenuPress(openedByPress = false) {
  trackPress();
  const inside = useRef<EventTarget | null>(null);
  return useMemo(
    () => ({
      onPointerDownCapture: (event: PointerEvent) => {
        inside.current = event.target;
      },
      onPointerUpCapture: (event: PointerEvent) => {
        if (openedByPress || (lastPress !== null && inside.current === lastPress)) return;
        // Radix names the content by the button that opens it.
        const button = document.getElementById(event.currentTarget.getAttribute('aria-labelledby') ?? '');
        if (lastPress instanceof Node && button?.contains(lastPress)) return;
        event.stopPropagation();
      },
    }),
    [openedByPress],
  );
}
