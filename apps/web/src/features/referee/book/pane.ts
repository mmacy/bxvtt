/**
 * Whether the adventure module is a pane or a drawer on the play screen, and whether the pane covers the map. The
 * play screen, the module, and the map's tools read it from here, so each answers from the same room. This file is
 * light: it loads with the play screen, and a player's page never calls it.
 */
import { useCallback } from 'react';
import { useAdventureBook, usePreferences } from '@/app';
import { layout } from '@/ui/tokens';
import { playBookRoom, useWindowSize } from '@/ui/layout/bookRoom';

export interface PlayPane {
  /** Whether the module is open on the play screen. */
  open: boolean;
  /** Whether the window has room for the module as a pane beside the map. */
  fits: boolean;
  /** The form the module takes while it is open. */
  form: 'pane' | 'drawer';
  /** Whether the open pane covers the map. */
  covered: boolean;
}

/** The width of the page column, open or collapsed. A window with room for the pane always has room for the column. */
function pageWidth(collapsed: boolean): number {
  return collapsed ? layout.railWidth : layout.sceneWidth;
}

/** The module's form on the play screen. */
export function usePlayPane(): PlayPane {
  const open = useAdventureBook((s) => s.open && s.screen === 'play');
  const dockWidth = usePreferences((s) => s.dockWidth);
  const dockCollapsed = usePreferences((s) => s.dockCollapsed);
  const pageCollapsed = usePreferences((s) => s.pageCollapsed);
  const stored = usePreferences((s) => s.bookCovered);
  // The play screen always shows its tool rail at a width that has room for a pane.
  const fits = useWindowSize(
    (width) => playBookRoom(width, true, dockCollapsed ? 0 : dockWidth, pageWidth(pageCollapsed)).fits,
  );
  return { open, fits, form: open && fits ? 'pane' : 'drawer', covered: open && fits && stored };
}

/**
 * Shows the map when the open pane covers it, and does nothing otherwise. A control whose only result is on the map
 * calls it first, so the referee sees the result. It reads the state when it is called and subscribes to nothing, so
 * a control that every player has doesn't render again as the window or the module changes.
 */
export function useShowMap(): () => void {
  return useCallback(() => {
    const book = useAdventureBook.getState();
    const preferences = usePreferences.getState();
    if (!book.open || book.screen !== 'play' || !preferences.bookCovered) return;
    const dock = preferences.dockCollapsed ? 0 : preferences.dockWidth;
    if (playBookRoom(window.innerWidth, true, dock, pageWidth(preferences.pageCollapsed)).fits)
      preferences.set('bookCovered', false);
  }, []);
}
