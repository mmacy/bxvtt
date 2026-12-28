import { Toolbar } from 'radix-ui';
import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { IconButton } from '../components/Button';
import { Drawer } from '../components/Dialog';
import type { ControlHelpProps } from '../components/ControlHelp';
import { Splitter } from '../components/ResizablePanels';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/Tabs';
import { Badge } from '../components/Badge';
import { Icon, type IconName } from '../icons/Icon';
import { cx } from '../lib/cx';
import { useControllableState, useMediaQuery } from '../lib/hooks';
import { breakpoints, layout } from '../tokens';
import { bookPaneWidth, playBookRoom, useEscapeToClose, useWindowSize } from './bookRoom';
import { Wordmark } from './Wordmark';
import styles from './TableLayout.module.css';

export { ActionBar, ActionBarDivider, ActionBarItem, ActionBarMenu } from './ActionBar';
export type { ActionBarMenuProps, ActionBarProps } from './ActionBar';

const DockDrawerContext = createContext<() => void>(() => {});

/** The element that holds the stage's live regions while the adventure module covers the stage. */
const AnnouncerContext = createContext<HTMLElement | null>(null);

/**
 * A polite live region for the stage. While the adventure module covers the stage, the stage is `hidden`, and a live
 * region inside a hidden element is silent, so the region goes into a visually hidden element outside the stage and
 * the referee still hears it. At any other time it stays where it is. The stage's own announcers use it in place of a
 * bare `aria-live` element.
 */
export function StageLiveRegion({ className, children }: { className?: string; children?: ReactNode }) {
  const host = useContext(AnnouncerContext);
  const region = (
    <div className={className} aria-live="polite">
      {children}
    </div>
  );
  return host === null ? region : createPortal(region, host);
}

/**
 * Closes the drawer that holds the dock on a narrow screen. Call it from a control in the dock that acts on the stage
 * behind the drawer, such as one that centers the map, so the result is on screen. It does nothing when the dock sits
 * beside the stage.
 */
export function useCloseDock(): () => void {
  return useContext(DockDrawerContext);
}

interface PageFold {
  /** The page column's id, for `aria-controls`. */
  id: string;
  /** The button's accessible name. */
  label: string;
  collapse: () => void;
}

const PageFoldContext = createContext<PageFold | null>(null);

/**
 * The button that collapses the page column. Place it in the head of the content you pass as `page`, such as after the
 * room's name. `TableLayout` draws the button that expands the column again. It draws nothing outside a `page`, so the
 * same content works on a phone, where the screen shows it somewhere else.
 */
export function PageFoldButton({ className }: { className?: string }) {
  const fold = useContext(PageFoldContext);
  if (fold === null) return null;
  return (
    <IconButton
      icon="page-close"
      label={fold.label}
      size="sm"
      aria-expanded
      aria-controls={fold.id}
      data-page-fold=""
      className={className}
      onClick={fold.collapse}
    />
  );
}

/**
 * Whether the window has room for the page column: `breakpoints.phone` wide or wider. Below that, `TableLayout` leaves
 * out its `page`, so the screen shows the room and the story in the stage or the dock instead.
 */
export function usePageFits(): boolean {
  return !useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);
}

export interface TableLayoutProps {
  /** Content of the top bar. Use TableTopBar. */
  topBar: ReactNode;
  /**
   * The column on the left, `layout.sceneWidth` wide: the room, and the story under it. It fills the column's height
   * and scrolls its own parts. Put a `PageFoldButton` in its head so a person can collapse the column. The layout
   * leaves it out on a phone (see `usePageFits`).
   */
  page?: ReactNode;
  /**
   * The page column's landmark name. Its two buttons read "Collapse the" and "Expand the", then this name with a small
   * first letter. Defaults to "Room and story".
   */
  pageLabel?: string;
  pageCollapsed?: boolean;
  defaultPageCollapsed?: boolean;
  onPageCollapsedChange?: (collapsed: boolean) => void;
  /** What shows under the button that expands a collapsed page, such as how much is new in it. */
  pageNote?: ReactNode;
  /** Vertical tools at the stage's left edge. Use ToolRail. Without them, the stage takes their width. */
  toolRail?: ReactNode;
  /** The map or scene. It fills the center and should handle its own overflow. */
  stage: ReactNode;
  /** Right-hand panels. Use Dock. */
  dock?: ReactNode;
  /** Name of the dock for its toggle button and the tablet drawer. Defaults to "Table panels". */
  dockLabel?: string;
  /** Contextual actions under the stage. Use ActionBar. */
  actionBar?: ReactNode;
  dockWidth?: number;
  defaultDockWidth?: number;
  onDockWidthChange?: (width: number) => void;
  dockCollapsed?: boolean;
  defaultDockCollapsed?: boolean;
  onDockCollapsedChange?: (collapsed: boolean) => void;
  /** Whether the drawer that holds the dock below the tablet breakpoint is open. Beside the stage, it does nothing. */
  dockDrawerOpen?: boolean;
  onDockDrawerOpenChange?: (open: boolean) => void;
  /**
   * The adventure module as a pane between the tool rail and the stage. Pass it only while the pane is open and
   * `playBookRoom(...).fits` says the window has room for it, counting the page column's width. Below that the
   * feature shows the module as a drawer and passes nothing here. The pane has no header of its own: the module draws
   * its own.
   */
  book?: ReactNode;
  /** The pane's landmark name. Defaults to "Adventure module". */
  bookLabel?: string;
  /** The width in pixels that the referee last left beside the stage. The pane keeps it from `layout.bookMin` up. */
  bookWidth?: number;
  defaultBookWidth?: number;
  onBookWidthChange?: (width: number) => void;
  /** Whether the pane covers the stage whole. The stage stays mounted and has no width. */
  bookCovered?: boolean;
  onBookCoveredChange?: (covered: boolean) => void;
  /** Called when the referee presses Escape in the pane, or Enter on its splitter. */
  onBookClose?: () => void;
  className?: string;
}

/**
 * The play screen frame: top bar, page column, tool rail, stage, resizable dock, and action bar. Below
 * the tablet breakpoint the dock moves into a drawer that the top bar button opens.
 *
 * Beside an open page column, the dock is `layout.dockMin` wide and doesn't resize until the window is
 * `breakpoints.wide`. From there it resizes as far as the stage's minimum width allows. The layout never changes the
 * width that the person chose.
 */
export function TableLayout({
  topBar,
  page,
  pageLabel = 'Room and story',
  pageCollapsed,
  defaultPageCollapsed = false,
  onPageCollapsedChange,
  pageNote,
  toolRail,
  stage,
  dock,
  dockLabel = 'Table panels',
  actionBar,
  dockWidth,
  defaultDockWidth = layout.dockDefault,
  onDockWidthChange,
  dockCollapsed,
  defaultDockCollapsed = false,
  onDockCollapsedChange,
  dockDrawerOpen,
  onDockDrawerOpenChange,
  book,
  bookLabel = 'Adventure module',
  bookWidth,
  defaultBookWidth = layout.bookDefault,
  onBookWidthChange,
  bookCovered,
  onBookCoveredChange,
  onBookClose,
  className,
}: TableLayoutProps) {
  const compact = useMediaQuery(`(max-width: ${breakpoints.tablet - 1}px)`);
  const [width, setWidth] = useControllableState(dockWidth, defaultDockWidth, onDockWidthChange);
  const [collapsed, setCollapsed] = useControllableState(
    dockCollapsed,
    defaultDockCollapsed,
    onDockCollapsedChange,
  );
  const [drawerOpen, setDrawerOpen] = useControllableState(dockDrawerOpen, false, onDockDrawerOpenChange);
  const [pageFolded, setPageFolded] = useControllableState(
    pageCollapsed,
    defaultPageCollapsed,
    onPageCollapsedChange,
  );
  const pageId = useId();
  const pageRef = useRef<HTMLElement>(null);
  // Whether one of the page's two buttons was pressed, so focus goes from the one that hides to the one that shows.
  const foldPressed = useRef(false);
  const dockId = useId();
  const bookId = useId();
  const bookRef = useEscapeToClose(onBookClose);
  const [storedBookWidth, setBookWidth] = useControllableState(
    bookWidth,
    defaultBookWidth,
    onBookWidthChange,
  );
  const [covered, setCovered] = useControllableState(bookCovered, false, onBookCoveredChange);
  // The width the pane has while the pointer is down, before it is stored.
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [announcer, setAnnouncer] = useState<HTMLElement | null>(null);
  const pageShown = usePageFits() && page !== undefined;
  const pageOpen = pageShown && !pageFolded;
  // A table with no module and no open page doesn't follow the window's width.
  const windowWidth = useWindowSize((value) => (book === undefined && !pageOpen ? breakpoints.wide : value));
  const closeDrawer = useMemo(() => () => setDrawerOpen(false), [setDrawerOpen]);
  const hasDock = dock !== undefined;
  const dockVisible = hasDock && !compact && !collapsed;
  const pageWidth = pageShown ? (pageFolded ? layout.railWidth : layout.sceneWidth) : 0;
  const dockFixed = pageOpen && windowWidth < breakpoints.wide;
  // The widest dock that leaves the stage its minimum beside the page, the rail, and the dock's splitter.
  const dockLimit = pageOpen
    ? Math.min(
        layout.dockMax,
        windowWidth - pageWidth - (toolRail ? layout.railWidth : 0) - 1 - layout.stageMin,
      )
    : layout.dockMax;
  const dockShownWidth = dockFixed ? layout.dockMin : pageOpen ? Math.min(width, dockLimit) : width;
  const room = playBookRoom(windowWidth, Boolean(toolRail), dockVisible ? dockShownWidth : 0, pageWidth);
  const paneShown = book !== undefined && room.fits;
  const paneCovered = paneShown && covered;
  const paneWidth = dragWidth ?? bookPaneWidth(room, storedBookWidth, paneCovered);
  const paneCoversNow = paneShown && paneWidth >= room.space;
  const dockParts = dockVisible ? `1px ${dockShownWidth}px` : '0 0';
  const pagePart = pageShown ? `${pageWidth}px ` : '';
  const columns = paneShown
    ? `${pagePart}${toolRail ? 'var(--rail-width) ' : ''}${paneCoversNow ? 'minmax(0, 1fr)' : `${paneWidth}px`} 1px ${paneCoversNow ? '0' : 'minmax(0, 1fr)'} ${dockParts}`
    : `${pagePart}${toolRail ? 'var(--rail-width) ' : ''}minmax(0, 1fr) ${dockParts}`;
  const before = [
    ...(pageShown ? ['page'] : []),
    ...(toolRail ? ['rail'] : []),
    ...(paneShown ? ['book', 'bsplit'] : []),
  ];
  // Without a page or a pane, the stylesheet names the areas.
  const areas =
    paneShown || pageShown
      ? [
          Array.from({ length: before.length + 3 }, () => 'top'),
          [...before, 'stage', 'split', 'dock'],
          [...before, 'action', 'split', 'dock'],
        ]
          .map((row) => `'${row.join(' ')}'`)
          .join(' ')
      : undefined;
  const endBookResize = (size: number) => {
    setDragWidth(null);
    if (size >= room.space) {
      setCovered(true);
    } else {
      setCovered(false);
      setBookWidth(size);
    }
  };

  const pageName = pageLabel.charAt(0).toLowerCase() + pageLabel.slice(1);
  const foldPage = (next: boolean) => {
    foldPressed.current = true;
    setPageFolded(next);
  };
  const fold: PageFold = {
    id: pageId,
    label: `Collapse the ${pageName}`,
    collapse: () => foldPage(true),
  };
  useLayoutEffect(() => {
    if (!foldPressed.current) return;
    foldPressed.current = false;
    pageRef.current
      ?.querySelector<HTMLElement>(pageFolded ? '[data-page-expand]' : '[data-page-fold]')
      ?.focus();
  }, [pageFolded]);

  const toggleLabel = compact
    ? `Open ${dockLabel.toLowerCase()}`
    : collapsed
      ? `Show ${dockLabel.toLowerCase()}`
      : `Collapse ${dockLabel.toLowerCase()}`;
  const toggle = (
    <IconButton
      icon={compact || collapsed ? 'dock-open' : 'dock-close'}
      label={toggleLabel}
      tooltipSide="bottom"
      aria-expanded={compact ? drawerOpen : !collapsed}
      aria-controls={compact ? undefined : dockId}
      onClick={() => (compact ? setDrawerOpen(true) : setCollapsed(!collapsed))}
    />
  );

  return (
    <div
      data-table-layout=""
      className={cx(styles.table, !toolRail && styles.noRail, className)}
      style={{ gridTemplateColumns: columns, gridTemplateAreas: areas }}
    >
      <header className={styles.top}>
        <div className={styles.topContent}>{topBar}</div>
        {hasDock && <div className={styles.topEnd}>{toggle}</div>}
      </header>
      {pageShown && (
        <aside ref={pageRef} id={pageId} className={styles.page} aria-label={pageLabel}>
          {pageFolded && (
            <div className={styles.pageStrip}>
              <IconButton
                icon="page-open"
                label={`Expand the ${pageName}`}
                tooltipSide="right"
                aria-expanded={false}
                aria-controls={pageId}
                data-page-expand=""
                onClick={() => foldPage(false)}
              />
              {pageNote}
            </div>
          )}
          <div className={styles.pageContent} hidden={pageFolded}>
            <PageFoldContext.Provider value={fold}>{page}</PageFoldContext.Provider>
          </div>
        </aside>
      )}
      {toolRail && <div className={styles.rail}>{toolRail}</div>}
      {paneShown && (
        <>
          <aside id={bookId} ref={bookRef} className={styles.book} aria-label={bookLabel}>
            {book}
          </aside>
          <Splitter
            orientation="vertical"
            size={paneWidth}
            min={layout.bookMin}
            max={room.space}
            skip={{ from: room.besideMax, to: room.space }}
            label={`Resize the ${bookLabel.toLowerCase()}`}
            valueText={paneCoversNow ? 'Map covered' : undefined}
            controls={bookId}
            onSizeChange={setDragWidth}
            onResizeEnd={endBookResize}
            onToggle={() => onBookClose?.()}
            className={cx(styles.bookSplitter, paneCoversNow && styles.bookTouching)}
          />
        </>
      )}
      {/* A covered stage keeps its place in the page and loses its width, so the map, the scene panel, and the
          minimap keep their state, and nothing in it takes focus. Code focuses the stage itself when a drawer closes
          and the control that opened it has gone, so the next Tab starts in the stage. */}
      <main className={styles.stage} hidden={paneCoversNow} tabIndex={-1}>
        <AnnouncerContext.Provider value={paneCoversNow ? announcer : null}>
          {stage}
        </AnnouncerContext.Provider>
      </main>
      {paneShown && <div ref={setAnnouncer} className="visually-hidden" data-stage-announcer="" />}
      {actionBar && (
        <div className={styles.action} hidden={paneCoversNow}>
          {actionBar}
        </div>
      )}
      {dockVisible && (
        <>
          {dockFixed ? (
            <div className={cx(styles.splitter, styles.fixedSplit)} />
          ) : (
            <Splitter
              orientation="vertical"
              size={dockShownWidth}
              min={layout.dockMin}
              max={dockLimit}
              onSizeChange={setWidth}
              paneSide="end"
              label={`Resize ${dockLabel.toLowerCase()}`}
              controls={dockId}
              onToggle={() => setCollapsed(true)}
              className={cx(styles.splitter, paneCoversNow && styles.dockTouching)}
            />
          )}
          <aside id={dockId} className={styles.dock} aria-label={dockLabel}>
            {dock}
          </aside>
        </>
      )}
      {hasDock && compact && (
        <Drawer
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
          title={dockLabel}
          flush
          stays
          width="min(440px, 94vw)"
        >
          <DockDrawerContext.Provider value={closeDrawer}>
            <div className={styles.drawerDock}>{dock}</div>
          </DockDrawerContext.Provider>
        </Drawer>
      )}
    </div>
  );
}

export type GameMode =
  | 'town'
  | 'exploring'
  | 'encounter'
  | 'battle'
  | 'tactical'
  | 'game_over'
  | 'victory'
  | 'traveling'
  | 'returning'
  | 'left';

const modeInfo: Record<
  GameMode,
  { label: string; icon: IconName; tone: 'neutral' | 'info' | 'warning' | 'danger' | 'gold' }
> = {
  town: { label: 'In town', icon: 'town', tone: 'neutral' },
  exploring: { label: 'Exploring', icon: 'compass', tone: 'info' },
  encounter: { label: 'Encounter', icon: 'eye', tone: 'warning' },
  battle: { label: 'Battle', icon: 'battle', tone: 'danger' },
  // A table plays one combat mode, so a battle on the grid reads like any other battle.
  tactical: { label: 'Battle', icon: 'battle', tone: 'danger' },
  game_over: { label: 'Game over', icon: 'skull', tone: 'neutral' },
  victory: { label: 'Victory', icon: 'victory', tone: 'gold' },
  traveling: { label: 'Wilderness', icon: 'footprints', tone: 'neutral' },
  returning: { label: 'Resuming', icon: 'footprints', tone: 'neutral' },
  left: { label: 'Left adventure', icon: 'footprints', tone: 'neutral' },
};

/** The session mode as a badge, with the label B/X players expect. */
export function ModeBadge({ mode }: { mode: GameMode }) {
  const info = modeInfo[mode];
  return (
    <Badge tone={info.tone} icon={info.icon}>
      <span className={styles.modeLabel}>{info.label}</span>
    </Badge>
  );
}

export interface GameClockProps {
  /** The game time as text, such as `Day 2, 10:40` from `formatGameClock`. */
  time?: string;
  /** Turns of 10 minutes since the party entered the dungeon. */
  turn?: number;
  /** Rounds of 10 seconds in the current battle. */
  round?: number;
  /**
   * Whether it is day: `true` shows a sun named Day, `false` a moon named Night, and `null` or absent the
   * hourglass, for a game whose engine states no time of day. The sun and the moon stay on a phone, where they are
   * the one signal of day and night; the hourglass doesn't.
   */
  daytime?: boolean | null;
  className?: string;
}

/** Game time as a clock reading, in turns, and, during battle, in rounds. */
export function GameClock({ time, turn, round, daytime = null, className }: GameClockProps) {
  return (
    <span className={cx(styles.clock, className)}>
      {daytime === null ? (
        <Icon name="hourglass" size={14} className={styles.clockIcon} />
      ) : (
        <Icon
          name={daytime ? 'sun' : 'moon'}
          size={14}
          label={daytime ? 'Day' : 'Night'}
          className={styles.clockDayIcon}
        />
      )}
      {time !== undefined && (
        <span className={styles.clockPart}>
          <span className={styles.clockValue}>{time}</span>
        </span>
      )}
      {turn !== undefined && (
        <span className={styles.clockPart}>
          <span className={styles.clockLabel}>Turn</span>
          <span className={styles.clockValue}>{turn}</span>
        </span>
      )}
      {round !== undefined && (
        <span className={styles.clockPart}>
          <span className={styles.clockLabel}>Round</span>
          <span className={styles.clockValue}>{round}</span>
        </span>
      )}
    </span>
  );
}

export interface TableTopBarProps {
  tableName: string;
  mode?: GameMode;
  clock?: ReactNode;
  /** People at the table, usually an AvatarStack. */
  presence?: ReactNode;
  /** The table menu, usually a DropdownMenu on an IconButton. */
  menu?: ReactNode;
  /** Extra controls before the presence avatars, such as the referee lens switch. */
  actions?: ReactNode;
}

/** The slim bar across the top of the table screen. */
export function TableTopBar({ tableName, mode, clock, presence, menu, actions }: TableTopBarProps) {
  return (
    <div className={styles.topBar}>
      <Wordmark size="sm" markOnly className={styles.topMark} />
      <h1 className={styles.tableName}>{tableName}</h1>
      {mode && <ModeBadge mode={mode} />}
      {clock}
      <span className={styles.spacer} />
      {actions}
      {presence}
      {menu}
    </div>
  );
}

export interface ToolRailProps {
  /** Accessible name, such as "Map tools". */
  'aria-label': string;
  children: ReactNode;
  /** Items pinned to the bottom of the rail. */
  footer?: ReactNode;
}

/** The vertical tool strip on the left of the table screen. Arrow keys move between tools. */
export function ToolRail({ children, footer, 'aria-label': ariaLabel }: ToolRailProps) {
  return (
    <Toolbar.Root orientation="vertical" aria-label={ariaLabel} className={styles.toolRail}>
      <div className={styles.toolGroup}>{children}</div>
      {footer && <div className={cx(styles.toolGroup, styles.toolFooter)}>{footer}</div>}
    </Toolbar.Root>
  );
}

export interface ToolRailButtonProps extends Pick<ControlHelpProps, 'tooltip' | 'disabledReason'> {
  icon: IconName;
  /** The tool's name. The tooltip shows it with the shortcut, unless you pass a `tooltip` that says more. */
  label: string;
  shortcut?: string;
  /** Marks the active tool. */
  active?: boolean;
  disabled?: boolean;
  onClick?: () => void;
}

/** A tool in the ToolRail, with a tooltip that names it and its shortcut. */
export function ToolRailButton({
  icon,
  label,
  shortcut,
  tooltip,
  disabledReason,
  active = false,
  disabled,
  onClick,
}: ToolRailButtonProps) {
  return (
    <Toolbar.Button asChild>
      <IconButton
        icon={icon}
        label={label}
        tooltip={tooltip}
        shortcut={shortcut}
        tooltipSide="right"
        pressed={active}
        disabled={disabled}
        disabledReason={disabledReason}
        onClick={onClick}
        size="lg"
      />
    </Toolbar.Button>
  );
}

export function ToolRailDivider() {
  return <Toolbar.Separator className={styles.toolDivider} />;
}

export interface DockTab {
  value: string;
  label: string;
  icon: IconName;
  /** Unread count, such as new feed entries. */
  count?: number;
  content: ReactNode;
  /**
   * Keeps the tab's panel mounted while another tab is active, so its scroll position and state survive a tab
   * switch. Use it for a panel that is costly to rebuild or that the reader scrolls, such as the feed.
   */
  keepMounted?: boolean;
}

export interface DockProps {
  tabs: DockTab[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  'aria-label'?: string;
}

/** Tabbed panels for the right side of the table screen: party, feed, journal, and so on. */
export function Dock({
  tabs,
  value,
  defaultValue,
  onValueChange,
  'aria-label': ariaLabel = 'Panels',
}: DockProps) {
  return (
    <Tabs
      value={value}
      defaultValue={defaultValue ?? tabs[0]?.value}
      onValueChange={onValueChange}
      className={styles.dockTabs}
    >
      <TabsList aria-label={ariaLabel} stretch className={styles.dockList}>
        {tabs.map((tab) => (
          <TabsTrigger key={tab.value} value={tab.value} icon={tab.icon} count={tab.count}>
            {tab.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((tab) => (
        <TabsContent
          key={tab.value}
          value={tab.value}
          keepMounted={tab.keepMounted}
          className={styles.dockContent}
        >
          {tab.content}
        </TabsContent>
      ))}
    </Tabs>
  );
}
