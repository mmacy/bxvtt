/**
 * Which press may choose an entry of a menu. Radix chooses the entry under a release when the press began elsewhere, so
 * that a person can press the menu's button, drag to an entry, and let go. It doesn't ask where that press began, or
 * which pointer made it. A mouse button held on another control while a key or a finger opens a menu would also choose
 * what it's let go over.
 */
import { useMemo, useRef, type PointerEvent } from 'react';

/** One press: a pointer that went down on something, until it lifts. */
export interface PointerPress {
  readonly target: EventTarget | null;
  /** Whether the pointer is still down. */
  readonly down: boolean;
}

/** The last press of each pointer, by its `pointerId`, in the order they began. A mouse has one ID for all its presses. */
const presses = new Map<number, PointerPress & { down: boolean }>();

if (typeof window !== 'undefined') {
  // These run before the page's own handlers, which can stop an event.
  window.addEventListener(
    'pointerdown',
    (event) => {
      // A finger has a new ID each time, so presses that are over leave here. A release needs its press until then.
      for (const [id, press] of presses) if (!press.down) presses.delete(id);
      presses.delete(event.pointerId);
      presses.set(event.pointerId, { target: event.target, down: true });
    },
    true,
  );
  for (const type of ['pointerup', 'pointercancel'] as const)
    window.addEventListener(
      type,
      (event) => {
        const press = presses.get(event.pointerId);
        if (press) press.down = false;
      },
      true,
    );
}

/**
 * The latest press that began on an element and is still down, or `null`. A surface that opens a menu at a point, such
 * as a map, passes it to the menu as `openedBy`.
 */
export function pressOn(element: Element | null | undefined): PointerPress | null {
  const on = [...presses.values()].filter(
    ({ target, down }) => down && target instanceof Node && element?.contains(target),
  );
  return on.at(-1) ?? null;
}

/**
 * The handlers for a dropdown menu's content. They drop a release unless the same pointer went down in the menu or on its
 * button, or its press opened the menu. React sends them the events of the submenus too, wherever those are on the page.
 *
 * @param openedBy - The press outside the menu's button that opened the menu, from {@link pressOn}.
 */
export function useMenuPress(openedBy: PointerPress | null = null) {
  const inside = useRef(new WeakSet<PointerPress>());
  return useMemo(
    () => ({
      onPointerDownCapture: (event: PointerEvent) => {
        const press = presses.get(event.pointerId);
        if (press) inside.current.add(press);
      },
      onPointerUpCapture: (event: PointerEvent) => {
        const press = presses.get(event.pointerId);
        if (press && (press === openedBy || inside.current.has(press))) return;
        // Radix names the content by the button that opens it.
        const button = document.getElementById(event.currentTarget.getAttribute('aria-labelledby') ?? '');
        if (press?.target instanceof Node && button?.contains(press.target)) return;
        event.stopPropagation();
      },
    }),
    [openedBy],
  );
}
