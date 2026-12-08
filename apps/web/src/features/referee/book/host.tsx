/**
 * Where the adventure module's page elements live. The module is drawn once, into one element that this file owns,
 * and a {@link BookSlot} puts that element inside the pane or the drawer. A window that crosses
 * `breakpoints.wide` while the module is open mounts the other slot and moves the element there, so the page, the
 * find, the history, and the scroll positions stay as they were. The module's own component never mounts twice.
 *
 * The light half of the module lives here, so the play screen and the lobby can mount a slot without loading the
 * module's chunk. A player's page loads none of it.
 */
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';

let element: HTMLDivElement | null = null;

/** The element the module draws into. It is made on first use and kept for the page's life. */
export function bookHost(): HTMLDivElement {
  if (element === null) {
    element = document.createElement('div');
    element.dataset['adventureModule'] = '';
    // The module fills whatever slot holds it, as a column.
    Object.assign(element.style, {
      display: 'flex',
      flexDirection: 'column',
      flex: '1 1 auto',
      minHeight: '0',
      width: '100%',
    });
  }
  return element;
}

/**
 * True from the moment a slot takes the element until the module has been out of every slot for a moment. The
 * element is out of the page between one slot unmounting and the next mounting, and the module must stay mounted
 * through that gap, or it would lose its page and its find.
 */
let latched = false;

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function announce(): void {
  for (const listener of listeners) listener();
}

/**
 * Whether a slot holds the module's element. The module draws into the element only once it is in the page, so its
 * find field can take focus and its width reads true on the first frame.
 */
export function useBookHostAttached(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => element?.isConnected === true || latched,
    () => false,
  );
}

interface Kept {
  focus: HTMLElement | null;
  scrolls: Array<[Element, number]>;
}

/** What a move would lose: the browser drops focus and scroll offsets from an element it detaches. */
let kept: Kept | null = null;

function keep(host: HTMLElement): Kept {
  const active = document.activeElement;
  return {
    focus: active instanceof HTMLElement && host.contains(active) ? active : null,
    scrolls: Array.from(host.querySelectorAll('[data-keep-scroll]')).map((scroller) => [
      scroller,
      scroller.scrollTop,
    ]),
  };
}

/**
 * Whether focus is in the module, or was when the slot that held it unmounted in this commit. A layout effect that
 * runs after a pane turns into a drawer reads this, because the browser has dropped focus by then.
 */
export function focusInBook(): boolean {
  return bookHost().contains(document.activeElement) || kept?.focus != null;
}

/**
 * The place in the pane or the drawer that holds the module. Mount it where the module goes: it takes the module's
 * element when it mounts. When it unmounts and another slot mounts in the same commit, focus and scroll positions
 * go to the module's new place.
 */
export function BookSlot() {
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = bookHost();
    // A host that is still in the page, in another slot that hasn't unmounted yet, loses focus when it moves here.
    const moving = host.isConnected ? keep(host) : kept;
    slot.current?.appendChild(host);
    latched = true;
    announce();
    if (moving !== null) {
      for (const [scroller, top] of moving.scrolls) scroller.scrollTop = top;
      if (moving.focus?.isConnected === true) moving.focus.focus({ preventScroll: true });
    }
    kept = null;
    return () => {
      kept = keep(host);
      announce();
      // This waits for the next slot to mount. When the window crosses `breakpoints.wide`, the pane's slot unmounts,
      // and the drawer's slot mounts in a later render, because the components that read the window's size don't all
      // update in the same one, and the drawer's content mounts a render after the drawer. The module's element is out
      // of the page, and `latched` is still true, in that gap, so the module stays mounted and keeps its page, find,
      // and focus. 50 ms is long enough for those renders and short enough that a module that really closed doesn't
      // stay mounted. If no slot has taken the element by then, the module closed for good, so the latch and the
      // saved focus go.
      window.setTimeout(() => {
        kept = null;
        if (!host.isConnected && latched) {
          latched = false;
          announce();
        }
      }, 50);
    };
  }, []);
  return <div ref={slot} style={{ display: 'flex', flex: 1, flexDirection: 'column', minHeight: 0 }} />;
}
