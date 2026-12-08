import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { cx } from '../lib/cx';
import { layout } from '../tokens';
import { bookPaneWidth, lobbyBookRoom, useEscapeToClose, useWindowSize } from './bookRoom';
import { Splitter } from '../components/ResizablePanels';
import { Wordmark } from './Wordmark';
import styles from './PageLayout.module.css';

/** A pane that a page's content asks the page to show beside the rest of the page. See {@link usePageBook}. */
export interface PageBookPane {
  /** What the pane holds. It stays the same element for as long as the pane is open. */
  content: ReactNode;
  /** The pane's landmark name, such as "Adventure module". */
  label: string;
  /** The width in pixels that the referee last left beside the page. */
  width: number;
  onWidthChange: (width: number) => void;
  /** Whether the pane covers the rest of the page whole. */
  covered: boolean;
  onCoveredChange: (covered: boolean) => void;
  /** Called when the referee presses Escape in the pane, or Enter on its splitter. */
  onClose: () => void;
}

const PageBookContext = createContext<Dispatch<SetStateAction<PageBookPane | null>> | null>(null);

/**
 * Shows a pane at the left of the page, under the header, while `pane` is set and the window has room for it. The
 * page's own content moves to the right of the pane and keeps its state. A page with no pane looks as it always did.
 * Call it from a component inside the page's children. The feature that holds the pane decides between the pane and
 * a drawer with `lobbyBookRoom`.
 *
 * @param pane - The pane to show, or `null` for none.
 */
export function usePageBook(pane: PageBookPane | null): void {
  const set = useContext(PageBookContext);
  const latest = useRef(pane);
  useLayoutEffect(() => {
    latest.current = pane;
  });
  // The page holds the pane's own state, and the callbacks it holds call whatever the feature passed last.
  const onWidthChange = useCallback((width: number) => latest.current?.onWidthChange(width), []);
  const onCoveredChange = useCallback((covered: boolean) => latest.current?.onCoveredChange(covered), []);
  const onClose = useCallback(() => latest.current?.onClose(), []);
  const present = pane !== null;
  const content = pane?.content;
  const label = pane?.label;
  const width = pane?.width;
  const covered = pane?.covered;
  useLayoutEffect(() => {
    if (set === null) return;
    if (content === undefined || label === undefined || width === undefined || covered === undefined) {
      set(null);
      return;
    }
    set({ content, label, width, covered, onWidthChange, onCoveredChange, onClose });
  }, [set, present, content, label, width, covered, onWidthChange, onCoveredChange, onClose]);
  useLayoutEffect(() => () => set?.(null), [set]);
}

export interface PageLayoutProps {
  children: ReactNode;
  /** Controls at the trailing edge of the header, such as the user's avatar. */
  headerActions?: ReactNode;
  /** Links or breadcrumbs after the wordmark. */
  nav?: ReactNode;
  footer?: ReactNode;
  /** Content width: "narrow" for forms, "default" for the lobby, "wide" for galleries. */
  width?: 'narrow' | 'default' | 'wide';
  /** Replaces the wordmark, for example with a link to home. */
  brand?: ReactNode;
  /**
   * Called with the width of the page's column as it changes: the whole page, or what is left of it beside the
   * adventure module's pane. A page that lays out by its column, as the lobby does, measures it here, because the
   * column is also what its container queries (`container: lobby`) measure.
   */
  onColumnWidth?: (width: number) => void;
  className?: string;
}

/** The frame for pages outside play: home, lobby, and settings. */
export function PageLayout({
  children,
  headerActions,
  nav,
  footer,
  width = 'default',
  brand,
  onColumnWidth,
  className,
}: PageLayoutProps) {
  const [book, setBook] = useState<PageBookPane | null>(null);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const bookRef = useEscapeToClose(book?.onClose);
  // A page with no pane doesn't follow the window's width.
  const windowWidth = useWindowSize((value) => (book === null ? layout.bookMin : value));
  const room = lobbyBookRoom(windowWidth);
  const pane = book !== null && room.fits ? book : null;
  const paneWidth = pane === null ? 0 : (dragWidth ?? bookPaneWidth(room, pane.width, pane.covered));
  const covered = pane !== null && paneWidth >= room.space;
  const pageRef = useRef<HTMLDivElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const hasPane = pane !== null;
  const reportWidth = useRef(onColumnWidth);
  useLayoutEffect(() => {
    reportWidth.current = onColumnWidth;
  });
  const reports = onColumnWidth !== undefined;
  // The column is the whole page with no pane, and the part beside the pane with one. With no pane the column's
  // wrapper has no box of its own, so the page itself is measured.
  useLayoutEffect(() => {
    const element = hasPane ? columnRef.current : pageRef.current;
    if (!reports || element === null || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const size = entries[0]?.contentBoxSize[0]?.inlineSize;
      if (size !== undefined) reportWidth.current?.(size);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasPane, reports]);
  return (
    <PageBookContext.Provider value={setBook}>
      <div ref={pageRef} className={cx(styles.page, className)}>
        <header className={styles.header}>
          <div className={cx(styles.inner, styles.headerInner, styles[width])}>
            {brand ?? <Wordmark size="sm" />}
            {nav && <nav className={styles.nav}>{nav}</nav>}
            <span className={styles.spacer} />
            {headerActions}
          </div>
        </header>
        <div
          className={cx(styles.body, pane !== null && styles.withBook)}
          style={
            pane === null
              ? undefined
              : {
                  gridTemplateColumns: `${covered ? 'minmax(0, 1fr)' : `${paneWidth}px`} 1px ${covered ? '0' : 'minmax(0, 1fr)'}`,
                }
          }
        >
          {pane !== null && (
            <>
              <aside ref={bookRef} className={styles.book} aria-label={pane.label}>
                {pane.content}
              </aside>
              <Splitter
                orientation="vertical"
                size={paneWidth}
                min={layout.bookMin}
                max={room.space}
                skip={{ from: room.besideMax, to: room.space }}
                label={`Resize the ${pane.label.toLowerCase()}`}
                valueText={covered ? 'Lobby covered' : undefined}
                onSizeChange={setDragWidth}
                onResizeEnd={(size) => {
                  setDragWidth(null);
                  if (size >= room.space) {
                    pane.onCoveredChange(true);
                  } else {
                    pane.onCoveredChange(false);
                    pane.onWidthChange(size);
                  }
                }}
                onToggle={pane.onClose}
                className={cx(styles.bookSplitter, covered && styles.bookTouching)}
              />
            </>
          )}
          <div ref={columnRef} className={styles.column} hidden={covered}>
            <main className={cx(styles.inner, styles.main, styles[width])}>{children}</main>
            {footer && (
              <footer className={styles.footer}>
                <div className={cx(styles.inner, styles[width])}>{footer}</div>
              </footer>
            )}
          </div>
        </div>
      </div>
    </PageBookContext.Provider>
  );
}
