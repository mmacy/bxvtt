import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  holdPageOpen,
  isEndedMode,
  setPageCollapsed,
  getApi,
  useAction,
  useAdventureBook,
  useApiAction,
  ShownGameProvider,
  ShownModeProvider,
  useAlone,
  useNoReferee,
  useWatchPlace,
  useHeldMode,
  useIsReferee,
  useLensSwitch,
  usePartyLocation,
  usePageCollapsed,
  usePreferences,
  useRefereeLens,
  useRefereePerson,
  useShortcut,
  useTableId,
  useTableStore,
  useTableUi,
  type DockTabId,
} from '@/app';
import { Badge, Dock, ErrorBoundary, TableLayout, Tooltip, toast, usePageFits, type DockTab } from '@/ui';
import { BattleTab, EncounterPanel, useCompactBattle, usePhoneBattleView } from '@/features/combat';
import { PlaceBlock } from '@/features/explore';
import { FeedPanel, StoryProvider, useStory } from '@/features/feed';
import { AwayNews } from '@/features/friends';
import { JournalPanel, PartyQuests, useUnreadJournal } from '@/features/journal';
import { TableSettingsDialog } from '@/features/lobby';
import { SavesDialog } from '@/features/referee';
import { BookSlot, PlayAdventureBook, usePlayPane } from '@/features/referee/book';
import { CharacterSheet, NewCharacterOverlay, PartyPanel, focusWhenSettled } from '@/features/sheet';
import { LoadingScreen } from './LoadingScreen';
import { FriendTools, MapToolRail } from './MapToolRail';
import { SeatsDialog } from './SeatsDialog';
import { ShellActionBar } from './ShellActionBar';
import { Stage } from './Stage';
import { ShellTopBar } from './TopBar';
import styles from './table.module.css';

// The compendium loads in the background once the play screen shows, apart from the play screen's own code.
const Compendium = lazy(() =>
  import('@/features/compendium').then((module) => ({ default: module.Compendium })),
);
// The referee tools load only for a referee with the lens on.
const RefereePanel = lazy(() =>
  import('@/features/referee/RefereePanel').then((module) => ({ default: module.RefereePanel })),
);

const TAB_KEYS: Record<DockTabId, string> = {
  party: 'alt+1',
  story: 'alt+2',
  journal: 'alt+3',
  referee: 'alt+4',
};
const TAB_LABELS: Record<DockTabId, string> = {
  party: 'Party',
  story: 'Story',
  journal: 'Journal',
  referee: 'Referee',
};

function DockTabShortcut({ tab, onSelect }: { tab: DockTabId; onSelect: (tab: DockTabId) => void }) {
  useShortcut({
    id: `table.dock.${tab}`,
    keys: TAB_KEYS[tab],
    label: TAB_LABELS[tab],
    group: 'Panels',
    run: () => onSelect(tab),
  });
  return null;
}

/** The key that folds the page column away and brings it back, where the window has room for the column. */
function PageShortcut({
  collapsed,
  what,
  onToggle,
}: {
  collapsed: boolean;
  /** What the column has, such as `Room and story`. */
  what: string;
  onToggle: () => void;
}) {
  useShortcut({
    id: 'table.page',
    keys: TAB_KEYS.story,
    label: `${collapsed ? 'Expand' : 'Collapse'} the ${what.toLowerCase()}`,
    group: 'Panels',
    run: onToggle,
  });
  return null;
}

/** The referee's shortcuts and palette actions, which a game with no referee has no use for. */
function RefereeShortcuts() {
  const referee = useIsReferee();
  const lens = useLensSwitch();
  const setPreference = usePreferences((s) => s.set);
  const setSeatsOpen = useTableUi((s) => s.setSeatsOpen);
  useShortcut({
    id: 'table.lens',
    keys: 'shift+l',
    label: 'Referee lens',
    group: 'Referee',
    enabled: referee,
    run: () => setPreference('refereeLens', !lens),
  });
  useAction({
    id: 'table.seats',
    label: 'Seats',
    group: 'Referee',
    icon: 'users',
    disabled: !referee,
    disabledReason: 'Only a referee can assign seats.',
    run: () => setSeatsOpen(true),
  });
  useAction({
    id: 'table.lens',
    label: 'Referee lens',
    group: 'Referee',
    icon: lens ? 'eye-off' : 'eye',
    shortcut: 'shift+l',
    disabled: !referee,
    disabledReason: 'Only a referee can see the referee lens.',
    run: () => setPreference('refereeLens', !lens),
  });
  return null;
}

/** The shortcuts and palette actions that the shell owns. */
function ShellShortcuts() {
  const tableId = useTableId();
  const noReferee = useNoReferee();
  const openCompendium = useTableUi((s) => s.openCompendium);
  const toggleCompendium = useTableUi((s) => s.toggleCompendium);
  const setSavesOpen = useTableUi((s) => s.setSavesOpen);
  const setSettingsOpen = useTableUi((s) => s.setSettingsOpen);
  const { run } = useApiAction();
  const save = () =>
    void run(() => getApi().createSave(tableId), {
      success: 'Game saved',
      errorTitle: "Couldn't save the game",
    });

  useShortcut({
    id: 'table.compendium',
    keys: 'b',
    label: 'Rules reference',
    run: () => toggleCompendium(),
  });
  useShortcut({ id: 'table.save', keys: 'mod+s', label: 'Save game', allowInInputs: true, run: save });
  useAction({
    id: 'table.compendium',
    label: 'Rules reference',
    icon: 'book',
    shortcut: 'b',
    run: () => openCompendium(),
  });
  useAction({ id: 'table.save', label: 'Save game', icon: 'save', shortcut: 'mod+s', run: save });
  useAction({ id: 'table.saves', label: 'Saves', icon: 'download', run: () => setSavesOpen(true) });
  useAction({
    id: 'table.settings',
    label: noReferee ? 'Game rules' : 'Table settings',
    icon: 'settings',
    run: () => setSettingsOpen(true),
  });
  return noReferee ? null : <RefereeShortcuts />;
}

/**
 * Starts a referee's lens off the first time this browser shows a game that started on an unread dungeon, so the
 * map shows only what the party finds. That game keeps its own lens, so the lens at the referee's other tables
 * doesn't change.
 */
function UnreadGameLens() {
  const referee = useIsReferee();
  const sessionId = useTableStore((s) => s.game?.session_id ?? null);
  const startedUnread = useTableStore((s) => s.game?.started_unread === true);
  const scopeLens = usePreferences((s) => s.scopeLens);
  const setPreference = usePreferences((s) => s.set);
  useEffect(() => {
    if (!referee || !startedUnread || sessionId === null) return;
    if (scopeLens(sessionId, true)) {
      toast.info('Your referee lens is off, so the map shows only what the party finds', {
        action: { label: 'Switch it on', onClick: () => setPreference('refereeLens', true) },
      });
    }
    return () => {
      scopeLens(null);
    };
  }, [referee, startedUnread, sessionId, scopeLens, setPreference]);
  return null;
}

/**
 * The overlays the shell renders for every feature: the sheet, the rules reference, the adventure module, and the
 * dialogs.
 */
function ShellOverlays() {
  const sheetMemberId = useTableUi((s) => s.sheetMemberId);
  const sheetTab = useTableUi((s) => s.sheetTab);
  const closeSheet = useTableUi((s) => s.closeCharacterSheet);
  const compendiumOpen = useTableUi((s) => s.compendiumOpen);
  const compendiumEntry = useTableUi((s) => s.compendiumEntry);
  const setCompendiumOpen = useTableUi((s) => s.setCompendiumOpen);
  const savesOpen = useTableUi((s) => s.savesOpen);
  const setSavesOpen = useTableUi((s) => s.setSavesOpen);
  // The adventure module loads only for a referee with the lens on, and closes when the lens turns off.
  const lens = useRefereeLens();
  const noReferee = useNoReferee();
  return (
    <>
      <CharacterSheet memberId={sheetMemberId} tab={sheetTab ?? undefined} onClose={closeSheet} />
      <Suspense fallback={null}>
        <Compendium open={compendiumOpen} onOpenChange={setCompendiumOpen} entry={compendiumEntry} />
      </Suspense>
      {lens && (
        <Suspense fallback={null}>
          <PlayAdventureBook />
        </Suspense>
      )}
      <NewCharacterOverlay />
      <SavesDialog open={savesOpen} onOpenChange={setSavesOpen} />
      <TableSettingsDialog />
      {!noReferee && <SeatsDialog />}
    </>
  );
}

function panel(area: string, content: ReactNode) {
  return (
    <ErrorBoundary area={area} size="compact">
      {content}
    </ErrorBoundary>
  );
}

/** How much of the story is new, under the button that expands the page column. */
function PageNote() {
  const { entries, messages } = useStory().unread;
  if (entries + messages === 0) return null;
  const text = [
    ...(entries > 0 ? [`${entries} new ${entries === 1 ? 'entry' : 'entries'}`] : []),
    ...(messages > 0 ? [`${messages} new ${messages === 1 ? 'message' : 'messages'}`] : []),
  ].join(', ');
  return (
    <Tooltip content={text} describe={false} side="right">
      <span className={styles.pageNote} role="img" aria-label={text} tabIndex={0}>
        <Badge tone="accent">{entries + messages}</Badge>
      </span>
    </Tooltip>
  );
}

const DOCK_TABS: readonly DockTabId[] = ['party', 'story', 'journal', 'referee'];

/**
 * The play screen: the top bar, the page column with the room and the story, the map's tools, the stage for the mode,
 * the dock with the party, the journal, and the referee's tools, and the action bar. Each feature fills its slot.
 *
 * To add to it: a block about the place, such as an encounter's, goes in the page column ({@link PlayPage}). A battle's
 * board goes on the stage, and a card over the stage in its top slot (`Stage.tsx`).
 */
export function PlayShell() {
  const lens = useRefereeLens();
  const pageFits = usePageFits();
  const mode = useHeldMode();
  const noReferee = useNoReferee();
  // The page that Begin the adventure was on goes, and the browser drops focus on the body.
  useEffect(() => {
    if (!noReferee || document.activeElement !== document.body) return;
    document.querySelector<HTMLElement>('main')?.focus();
  }, [noReferee]);
  const compact = useCompactBattle();
  const pageCollapsed = usePageCollapsed();
  const storedTab = usePreferences((s) => s.dockTab);
  const [dockDrawerOpen, setDockDrawerOpen] = useState(false);
  // Where the dock is a drawer, a battle on the grid uses the battle sheet over the board, so the drawer has no
  // Battle tab, and the tool rail, whose tools act on the map, is gone.
  const battleSheet = mode === 'tactical' && compact;
  // The story has a tab only on a phone, where the screen has no page column.
  const known: DockTabId =
    (storedTab === 'referee' && !lens) || (storedTab === 'story' && pageFits) ? 'party' : storedTab;
  const tab: DockTabId = battleSheet && known === 'party' ? (pageFits ? 'journal' : 'story') : known;
  return (
    <ShownModeProvider mode={mode}>
      <ShownGameProvider>
        <AwayNews />
        <StoryProvider visible={pageFits ? !pageCollapsed : dockDrawerOpen && tab === 'story'}>
          <PlayLayout
            mode={mode}
            tab={tab}
            battleSheet={battleSheet}
            compact={compact}
            dockDrawerOpen={dockDrawerOpen}
            onDockDrawerOpenChange={setDockDrawerOpen}
          />
        </StoryProvider>
      </ShownGameProvider>
    </ShownModeProvider>
  );
}

/** The page column: the place the party is in, then the story, and in an encounter whom the party meets. */
function PlayPage({ mode }: { mode: string | null }) {
  // A restored save is another session, so the encounter starts anew with it.
  const session = useTableStore((s) => s.game?.session_id);
  return (
    <div className={styles.page}>
      {panel('This panel', <PlaceBlock />)}
      <div className={styles.pageStory} data-page-story="">
        {panel('The story', <FeedPanel />)}
      </div>
      {mode === 'encounter' && panel('The encounter', <EncounterPanel key={session} docked />)}
    </div>
  );
}

interface PlayLayoutProps {
  mode: string | null;
  tab: DockTabId;
  battleSheet: boolean;
  /** Whether the dock is a drawer. */
  compact: boolean;
  dockDrawerOpen: boolean;
  onDockDrawerOpenChange: (open: boolean) => void;
}

/** Whether focus is in a field that has the person's words. */
function isWriting(): boolean {
  const field = document.activeElement;
  return (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) && field.value !== '';
}

function PlayLayout({
  mode,
  tab,
  battleSheet,
  compact,
  dockDrawerOpen,
  onDockDrawerOpenChange: setDockDrawerOpen,
}: PlayLayoutProps) {
  // A restored save is another session, and no choice of a round is for a battle of another one.
  const session = useTableStore((s) => s.game?.session_id);
  const location = usePartyLocation();
  const lens = useRefereeLens();
  const dockWidth = usePreferences((s) => s.dockWidth);
  const dockCollapsed = usePreferences((s) => s.dockCollapsed);
  const bookWidth = usePreferences((s) => s.bookWidth);
  const bookCovered = usePreferences((s) => s.bookCovered);
  const pageCollapsed = usePageCollapsed();
  const setPreference = usePreferences((s) => s.set);
  const pageFits = usePageFits();
  const noReferee = useNoReferee();
  const alone = useAlone();
  const { unread } = useStory();
  const pane = usePlayPane();
  const closeBook = useAdventureBook((s) => s.close);
  const tactical = mode === 'tactical';
  // An encounter's choices are in the page column, so a folded column opens for as long as the encounter lasts. The
  // adventure module's pane has no room beside the open column, so a referee who reads it keeps the column folded.
  const meeting = mode === 'encounter' && !(lens && pane.form === 'pane');
  useLayoutEffect(() => (meeting ? holdPageOpen() : undefined), [meeting]);
  // The journal's count says what the journal has that the reader hasn't opened there.
  const journal = useUnreadJournal();
  const unreadJournal = journal.viewing ? 0 : journal.unread.length;
  const ended = isEndedMode(mode);
  const phoneBattle = usePhoneBattleView(mode);
  const inDungeon = location?.kind === 'dungeon';
  const pageLabel = location?.kind === 'wilderness' ? 'Place and story' : 'Room and story';
  // When a battle on the grid starts, the dock opens on the Battle tab. After that it stays as the person leaves it.
  const wasTactical = useRef(tactical);
  useEffect(() => {
    if (tactical && !wasTactical.current) {
      setPreference('dockTab', 'party');
      setPreference('dockCollapsed', false);
    }
    wasTactical.current = tactical;
  }, [tactical, setPreference]);
  // The end of the game shows on the stage, so the drawer over it closes, unless the person is writing in it.
  const wasEnded = useRef(ended);
  useEffect(() => {
    const over = ended && !wasEnded.current;
    wasEnded.current = ended;
    if (!over || !compact || !dockDrawerOpen || isWriting()) return;
    setDockDrawerOpen(false);
    focusWhenSettled(() => document.querySelector<HTMLElement>('[data-end-title]'));
  }, [ended, compact, dockDrawerOpen, setDockDrawerOpen]);
  // A request to open a retainer or a companion in the referee panel shows the panel, which answers it.
  const personRequest = useRefereePerson((s) => s.request);
  const seenPersonRequest = useRef(personRequest);
  useLayoutEffect(() => {
    if (personRequest === seenPersonRequest.current) return;
    seenPersonRequest.current = personRequest;
    if (personRequest !== null && lens && compact) setDockDrawerOpen(true);
  }, [personRequest, lens, compact, setDockDrawerOpen]);
  useEffect(() => {
    if (personRequest === null || !lens) return;
    setPreference('dockTab', 'referee');
    setPreference('dockCollapsed', false);
  }, [personRequest, lens, setPreference]);
  useWatchPlace();
  const selectTab = (next: string) => {
    const chosen = DOCK_TABS.find((id) => id === next);
    if (chosen === undefined) return;
    setPreference('dockTab', chosen);
    if (dockCollapsed) setPreference('dockCollapsed', false);
  };
  // The dice tray opens in the story, so a request for it brings the story into view.
  const diceOpen = useTableUi((s) => s.diceOpen);
  const sawDice = useRef(diceOpen);
  useLayoutEffect(() => {
    if (diceOpen === sawDice.current) return;
    sawDice.current = diceOpen;
    if (diceOpen && !pageFits) setDockDrawerOpen(true);
  }, [diceOpen, pageFits, setDockDrawerOpen]);
  useEffect(() => {
    if (!diceOpen) return;
    if (pageFits) setPageCollapsed(false);
    else setPreference('dockTab', 'story');
  }, [diceOpen, pageFits, setPreference]);

  // The end screen's **Read the journal** brings the journal into view, in the drawer where the dock is one.
  const journalAsked = useTableUi((s) => s.journalAsked);
  const journalShown = useRef(journalAsked);
  useEffect(() => {
    if (journalAsked === journalShown.current) return;
    journalShown.current = journalAsked;
    if (journalAsked === 0) return;
    setPreference('dockTab', 'journal');
    setPreference('dockCollapsed', false);
    if (compact) setDockDrawerOpen(true);
  }, [journalAsked, compact, setPreference, setDockDrawerOpen]);

  const dockName = noReferee ? 'Panels' : 'Table panels';
  const tabs: DockTab[] = [
    ...(battleSheet
      ? []
      : [
          tactical
            ? {
                value: 'party',
                label: 'Battle',
                icon: 'battle' as const,
                content: panel('The battle', <BattleTab key={session} />),
              }
            : {
                value: 'party',
                label: 'Party',
                icon: 'users' as const,
                content: panel(
                  'The party panel',
                  <>
                    <PartyPanel />
                    <PartyQuests />
                  </>,
                ),
              },
        ]),
    ...(pageFits
      ? []
      : [
          {
            value: 'story',
            label: 'Story',
            icon: 'feed' as const,
            count: unread.entries + unread.messages > 0 ? unread.entries + unread.messages : undefined,
            content: panel('The story', <FeedPanel inTab />),
          },
        ]),
    {
      value: 'journal',
      label: 'Journal',
      icon: 'journal',
      count: unreadJournal > 0 ? unreadJournal : undefined,
      content: panel('The journal', <JournalPanel key={journalAsked} />),
    },
    ...(lens
      ? [
          {
            value: 'referee',
            label: 'Referee',
            icon: 'referee' as const,
            content: panel(
              'The referee tools',
              <Suspense fallback={<LoadingScreen compact />}>
                <RefereePanel />
              </Suspense>,
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <TableLayout
        topBar={<ShellTopBar />}
        page={<PlayPage mode={mode} />}
        pageLabel={pageLabel}
        pageCollapsed={pageCollapsed}
        onPageCollapsedChange={setPageCollapsed}
        pageNote={<PageNote />}
        // The phone battle view covers the stage, and the map tools have nothing to act on.
        toolRail={
          phoneBattle || battleSheet ? undefined : noReferee ? (
            // Alone there is nobody to ping, draw for, or measure for, so the map takes the rail's width.
            !alone && inDungeon && !ended && !tactical ? (
              <FriendTools />
            ) : undefined
          ) : (
            <MapToolRail mapTools={inDungeon && !ended && !tactical} />
          )
        }
        stage={panel('The stage', <Stage />)}
        dock={<Dock aria-label={dockName} tabs={tabs} value={tab} onValueChange={selectTab} />}
        dockLabel={dockName}
        actionBar={ended ? undefined : <ShellActionBar />}
        dockWidth={dockWidth}
        onDockWidthChange={(width) => setPreference('dockWidth', width)}
        dockCollapsed={dockCollapsed}
        onDockCollapsedChange={(collapsed) => setPreference('dockCollapsed', collapsed)}
        dockDrawerOpen={dockDrawerOpen}
        onDockDrawerOpenChange={setDockDrawerOpen}
        // The adventure module is a pane beside the map where the window has room, and a drawer elsewhere.
        book={lens && pane.form === 'pane' ? <BookSlot /> : undefined}
        bookWidth={bookWidth}
        onBookWidthChange={(width) => setPreference('bookWidth', width)}
        bookCovered={bookCovered}
        onBookCoveredChange={(covered) => setPreference('bookCovered', covered)}
        onBookClose={closeBook}
      />
      {DOCK_TABS.filter((id) => !(id === 'party' && battleSheet) && !(id === 'referee' && !lens)).map((id) =>
        // In the story's place, so the list of shortcuts has the keys in order.
        id === 'story' && pageFits ? (
          <PageShortcut
            what={pageLabel}
            key={id}
            collapsed={pageCollapsed}
            onToggle={() => setPageCollapsed(!pageCollapsed)}
          />
        ) : (
          <DockTabShortcut key={id} tab={id} onSelect={selectTab} />
        ),
      )}
      <ShellShortcuts />
      <UnreadGameLens />
      <ShellOverlays />
    </>
  );
}
