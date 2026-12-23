/**
 * Whether the page column, with the room and the story, is folded into its strip. The browser remembers the reader's
 * choice, except in a window too narrow to keep `layout.stageMin` for the stage beside the open column. There the column
 * starts folded, and opening it lasts until the page reloads.
 *
 * While something in the column needs the reader, such as an encounter's choices, a hold opens the column in any window.
 * The reader can still fold it. The hold's end brings back the fold from before, and nothing is remembered.
 */
import { create } from 'zustand';
import { layout } from '@/ui/tokens';
import { useWindowSize } from '@/ui/layout/bookRoom';
import { usePreferences } from './preferences';

const useNarrowPage = create<{ open: boolean }>()(() => ({ open: false }));

/** The fold while a hold is on, or `null` with no hold. */
const useHeldPage = create<{ collapsed: boolean | null }>()(() => ({ collapsed: null }));

/** Opens the page column until the returned function is called. */
export function holdPageOpen(): () => void {
  useHeldPage.setState({ collapsed: false });
  return () => useHeldPage.setState({ collapsed: null });
}

function isCramped(windowWidth: number): boolean {
  return windowWidth < layout.sceneWidth + layout.railWidth + layout.stageMin;
}

/** Folds the page column or opens it, in a window of any width. */
export function setPageCollapsed(collapsed: boolean): void {
  if (useHeldPage.getState().collapsed !== null) useHeldPage.setState({ collapsed });
  else if (isCramped(window.innerWidth)) useNarrowPage.setState({ open: !collapsed });
  else usePreferences.getState().set('pageCollapsed', collapsed);
}

/** Whether the page column is folded in this window. */
export function usePageCollapsed(): boolean {
  const stored = usePreferences((s) => s.pageCollapsed);
  const open = useNarrowPage((s) => s.open);
  const held = useHeldPage((s) => s.collapsed);
  const cramped = useWindowSize(isCramped);
  return held ?? (cramped ? !open : stored);
}
