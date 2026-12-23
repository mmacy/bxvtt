/**
 * Whether the page column, with the room and the story, is folded into its strip. The browser remembers the reader's
 * choice, except in a window too narrow to keep `layout.stageMin` for the stage beside the open column. There the column
 * starts folded, and opening it lasts until the page reloads.
 */
import { create } from 'zustand';
import { layout } from '@/ui/tokens';
import { useWindowSize } from '@/ui/layout/bookRoom';
import { usePreferences } from './preferences';

const useNarrowPage = create<{ open: boolean }>()(() => ({ open: false }));

function isCramped(windowWidth: number): boolean {
  return windowWidth < layout.sceneWidth + layout.railWidth + layout.stageMin;
}

/** Folds the page column or opens it, in a window of any width. */
export function setPageCollapsed(collapsed: boolean): void {
  if (isCramped(window.innerWidth)) useNarrowPage.setState({ open: !collapsed });
  else usePreferences.getState().set('pageCollapsed', collapsed);
}

/** Whether the page column is folded in this window. */
export function usePageCollapsed(): boolean {
  const stored = usePreferences((s) => s.pageCollapsed);
  const open = useNarrowPage((s) => s.open);
  return useWindowSize(isCramped) ? !open : stored;
}
