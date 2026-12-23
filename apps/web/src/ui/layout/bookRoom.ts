/**
 * How much room the adventure module's pane has. The pane takes width from the window beside whatever else stays at a
 * fixed width (the tool rail and the dock on the play screen), and leaves the map or the lobby at least a minimum.
 * Past that it covers the map or the lobby whole. The play screen and the lobby share these rules, and the layout and
 * the features that decide between the pane and the drawer all read them from here.
 */
import { useEffect, useRef, useSyncExternalStore, type RefObject } from 'react';
import { breakpoints, layout } from '../tokens';

export interface BookRoom {
  /** The width the pane takes when it covers what is beside it: the window less what stays at a fixed width. */
  space: number;
  /** The widest the pane gets while the map or the lobby still shows beside it. */
  besideMax: number;
  /** Whether the window is `breakpoints.wide` or wider. */
  wide: boolean;
  /** Whether the pane has room beside the map or the lobby, so the module opens as a pane and not as a drawer. */
  fits: boolean;
}

/**
 * The room for a pane.
 *
 * @param windowWidth - The window's width in pixels.
 * @param taken - The width that stays fixed beside the pane and what it leaves: the rail, the dock, and the splitters.
 * @param rest - The narrowest the map or the lobby may get beside the pane.
 */
export function bookRoom(windowWidth: number, taken: number, rest: number): BookRoom {
  const space = Math.max(0, windowWidth - taken);
  const besideMax = space - rest;
  const wide = windowWidth >= breakpoints.wide;
  return { space, besideMax, wide, fits: wide && besideMax >= layout.bookMin };
}

/**
 * The room on the play screen: the window less the page column, the tool rail, the dock, and the two 1 px splitters.
 * The stage keeps at least `layout.stageMin`.
 *
 * @param windowWidth - The window's width in pixels.
 * @param rail - Whether the tool rail shows.
 * @param dock - The dock's width, or 0 when it isn't beside the stage.
 * @param page - The page column's width: `layout.sceneWidth` when it is open, `layout.railWidth` when it is
 *   collapsed, and 0 without one.
 */
export function playBookRoom(windowWidth: number, rail: boolean, dock: number, page = 0): BookRoom {
  const taken = page + (rail ? layout.railWidth : 0) + 1 + (dock > 0 ? dock + 1 : 0);
  return bookRoom(windowWidth, taken, layout.stageMin);
}

/** The room in the lobby: the window less one 1 px splitter. The lobby's content keeps at least `layout.lobbyMin`. */
export function lobbyBookRoom(windowWidth: number): BookRoom {
  return bookRoom(windowWidth, 1, layout.lobbyMin);
}

/**
 * The pane's width: the room whole while it covers what is beside it, and otherwise the stored width held between
 * the narrowest pane and the widest that leaves room. A window that narrows clamps the width and doesn't change the
 * stored one.
 *
 * @param room - The room from {@link bookRoom}.
 * @param stored - The width the referee last left beside the map or the lobby.
 * @param covered - Whether the pane covers what is beside it.
 */
export function bookPaneWidth(room: BookRoom, stored: number, covered: boolean): number {
  if (covered) return room.space;
  return Math.round(Math.min(room.besideMax, Math.max(layout.bookMin, stored)));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}

/**
 * Reads a value from the window's size, and renders again only when that value changes, not on every pixel of a
 * resize.
 *
 * @param read - Computes the value from the window's width. It must return a primitive.
 */
export function useWindowSize<T extends number | boolean>(read: (width: number) => T): T {
  return useSyncExternalStore(
    subscribe,
    () => read(window.innerWidth),
    () => read(breakpoints.wide),
  );
}

/** The window's width in pixels, which changes as the window does. */
export function useWindowWidth(): number {
  return useWindowSize((width) => width);
}

/**
 * Calls `onClose` when Escape reaches the pane from inside it and nothing has handled it. The listener is on the
 * element itself, because the module's elements sit inside the pane in the page but not in React's tree, so a React
 * key handler on the pane never sees their keys. A key from a dialog that the pane opened isn't the pane's.
 *
 * @param element - The pane's element, which the hook returns a ref for.
 * @param onClose - Closes the pane.
 */
export function useEscapeToClose(onClose: (() => void) | undefined): RefObject<HTMLElement | null> {
  const ref = useRef<HTMLElement | null>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) close.current?.();
    };
    element.addEventListener('keydown', onKeyDown);
    return () => element.removeEventListener('keydown', onKeyDown);
  });
  return ref;
}
