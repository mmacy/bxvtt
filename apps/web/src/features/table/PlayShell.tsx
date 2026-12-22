import { Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  getApi,
  useAction,
  useAdventureBook,
  useApiAction,
  ShownModeProvider,
  useFeed,
  useHeldMode,
  useIsReferee,
  useLensSwitch,
  usePartyLocation,
  usePreferences,
  useRefereeLens,
  useRefereePerson,
  useShortcut,
  useTableId,
  useTableStore,
  useTableUi,
  useTableUser,
  type DockTabId,
} from '@/app';
import { Dock, ErrorBoundary, TableLayout, toast, type DockTab } from '@/ui';
import { BattleTab, useCompactBattle, usePhoneBattleView } from '@/features/combat';
import { FeedPanel } from '@/features/feed';
import { JournalPanel, useUnreadJournal } from '@/features/journal';
import { TableSettingsDialog } from '@/features/lobby';
import { SavesDialog } from '@/features/referee';
import { BookSlot, PlayAdventureBook, usePlayPane } from '@/features/referee/book';
import { CharacterSheet, PartyPanel } from '@/features/sheet';
import { LoadingScreen } from './LoadingScreen';
import { MapToolRail } from './MapToolRail';
import { SeatsDialog } from './SeatsDialog';
import { ShellActionBar } from './ShellActionBar';
import { Stage } from './Stage';
import { ShellTopBar } from './TopBar';

// The compendium loads in the background once the play screen shows, apart from the play screen's own code.
const Compendium = lazy(() =>
  import('@/features/compendium').then((module) => ({ default: module.Compendium })),
);
// The referee tools load only for a referee with the lens on.
const RefereePanel = lazy(() =>
  import('@/features/referee/RefereePanel').then((module) => ({ default: module.RefereePanel })),
);

/** How many feed entries arrived from others since the user last looked at the feed tab. */
function useUnreadFeed(active: boolean): number {
  const feed = useFeed();
  const me = useTableUser();
  const lastSeq = feed.at(-1)?.seq ?? 0;
  const [seenSeq, setSeenSeq] = useState(lastSeq);
  // Marking the feed read while the user looks at it adjusts state during render, as React recommends.
  if (active && seenSeq !== lastSeq) setSeenSeq(lastSeq);
  return useMemo(
    () => (active ? 0 : feed.filter((entry) => entry.seq > seenSeq && entry.user_id !== me?.id).length),
    [active, feed, seenSeq, me?.id],
  );
}

const TAB_KEYS: Record<DockTabId, string> = {
  party: 'alt+1',
  feed: 'alt+2',
  journal: 'alt+3',
  referee: 'alt+4',
};
const TAB_LABELS: Record<DockTabId, string> = {
  party: 'Party',
  feed: 'Feed',
  journal: 'Journal',
  referee: 'Referee',
};

function DockTabShortcut({ tab, onSelect }: { tab: DockTabId; onSelect: (tab: DockTabId) => void }) {
  useShortcut({
    id: `table.dock.${tab}`,
    keys: TAB_KEYS[tab],
    label: `Show the ${TAB_LABELS[tab].toLowerCase()} tab`,
    group: 'Panels',
    run: () => onSelect(tab),
  });
  return null;
}

/** The shortcuts and palette actions that the shell owns. */
function ShellShortcuts() {
  const tableId = useTableId();
  const referee = useIsReferee();
  const lens = useLensSwitch();
  const setPreference = usePreferences((s) => s.set);
  const openCompendium = useTableUi((s) => s.openCompendium);
  const toggleCompendium = useTableUi((s) => s.toggleCompendium);
  const setSavesOpen = useTableUi((s) => s.setSavesOpen);
  const setSettingsOpen = useTableUi((s) => s.setSettingsOpen);
  const setSeatsOpen = useTableUi((s) => s.setSeatsOpen);
  const { run } = useApiAction();
  const save = () =>
    void run(() => getApi().createSave(tableId), {
      success: 'Game saved',
      errorTitle: "Couldn't save the game",
    });

  useShortcut({
    id: 'table.compendium',
    keys: 'b',
    label: 'Open or close rules reference',
    run: () => toggleCompendium(),
  });
  useShortcut({ id: 'table.save', keys: 'mod+s', label: 'Save game', allowInInputs: true, run: save });
  useShortcut({
    id: 'table.lens',
    keys: 'shift+l',
    label: 'Toggle referee lens',
    group: 'Referee',
    enabled: referee,
    run: () => setPreference('refereeLens', !lens),
  });
  useAction({
    id: 'table.compendium',
    label: 'Open rules reference',
    icon: 'book',
    shortcut: 'b',
    run: () => openCompendium(),
  });
  useAction({ id: 'table.save', label: 'Save game', icon: 'save', shortcut: 'mod+s', run: save });
  useAction({ id: 'table.saves', label: 'Saves', icon: 'download', run: () => setSavesOpen(true) });
  useAction({
    id: 'table.settings',
    label: 'Table settings',
    icon: 'settings',
    run: () => setSettingsOpen(true),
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
    label: lens ? 'Turn off referee lens' : 'Turn on referee lens',
    group: 'Referee',
    icon: lens ? 'eye-off' : 'eye',
    shortcut: 'shift+l',
    disabled: !referee,
    disabledReason: 'Only a referee can see the referee lens.',
    run: () => setPreference('refereeLens', !lens),
  });
  return null;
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
      <SavesDialog open={savesOpen} onOpenChange={setSavesOpen} />
      <TableSettingsDialog />
      <SeatsDialog />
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

/**
 * The play screen: the top bar, the map tool rail in a dungeon, the stage for the mode, the dock with the party,
 * feed, journal, and referee tabs, and the action bar. Each feature fills its slot.
 */
export function PlayShell() {
  const mode = useHeldMode();
  const location = usePartyLocation();
  const lens = useRefereeLens();
  const dockWidth = usePreferences((s) => s.dockWidth);
  const dockCollapsed = usePreferences((s) => s.dockCollapsed);
  const bookWidth = usePreferences((s) => s.bookWidth);
  const bookCovered = usePreferences((s) => s.bookCovered);
  const storedTab = usePreferences((s) => s.dockTab);
  const setPreference = usePreferences((s) => s.set);
  const pane = usePlayPane();
  const closeBook = useAdventureBook((s) => s.close);
  const tactical = mode === 'tactical';
  // Where the dock is a drawer, a battle on the grid uses the battle sheet over the board, so the drawer has no
  // Battle tab, and the tool rail, whose tools act on the map, is gone.
  const compact = useCompactBattle();
  const battleSheet = tactical && compact;
  const tab: DockTabId =
    storedTab === 'referee' && !lens ? 'party' : battleSheet && storedTab === 'party' ? 'feed' : storedTab;
  const unread = useUnreadFeed(tab === 'feed' && !dockCollapsed);
  // The journal's count says what the journal has that the reader hasn't opened there.
  const journal = useUnreadJournal();
  const unreadJournal = journal.viewing ? 0 : journal.unread.length;
  const ended = mode === 'game_over' || mode === 'victory';
  const phoneBattle = usePhoneBattleView(mode);
  const inDungeon = location?.kind === 'dungeon';
  // When a battle on the grid starts, the dock opens on the Battle tab. After that it stays as the person leaves it.
  const wasTactical = useRef(tactical);
  useEffect(() => {
    if (tactical && !wasTactical.current) {
      setPreference('dockTab', 'party');
      setPreference('dockCollapsed', false);
    }
    wasTactical.current = tactical;
  }, [tactical, setPreference]);
  // A request to open a retainer or a companion in the referee panel shows the panel, which answers it.
  const [dockDrawerOpen, setDockDrawerOpen] = useState(false);
  const personRequest = useRefereePerson((s) => s.request);
  const [seenPersonRequest, setSeenPersonRequest] = useState(personRequest);
  if (personRequest !== seenPersonRequest) {
    setSeenPersonRequest(personRequest);
    if (personRequest !== null && lens && compact) setDockDrawerOpen(true);
  }
  useEffect(() => {
    if (personRequest === null || !lens) return;
    setPreference('dockTab', 'referee');
    setPreference('dockCollapsed', false);
  }, [personRequest, lens, setPreference]);
  const selectTab = (next: string) => {
    if (next === 'party' || next === 'feed' || next === 'journal' || next === 'referee') {
      setPreference('dockTab', next);
      if (dockCollapsed) setPreference('dockCollapsed', false);
    }
  };

  const tabs: DockTab[] = [
    ...(battleSheet
      ? []
      : [
          tactical
            ? {
                value: 'party',
                label: 'Battle',
                icon: 'battle' as const,
                content: panel('The battle', <BattleTab />),
              }
            : {
                value: 'party',
                label: 'Party',
                icon: 'users' as const,
                content: panel('The party panel', <PartyPanel />),
              },
        ]),
    {
      value: 'feed',
      label: 'Feed',
      icon: 'feed',
      count: unread > 0 ? unread : undefined,
      content: panel('The feed', <FeedPanel />),
      // The feed keeps its scroll position and its loaded history across a tab switch.
      keepMounted: true,
    },
    {
      value: 'journal',
      label: 'Journal',
      icon: 'journal',
      count: unreadJournal > 0 ? unreadJournal : undefined,
      content: panel('The journal', <JournalPanel />),
    },
    ...(lens
      ? [
          {
            value: 'referee',
            label: 'Referee',
            icon: 'referee' as const,
            content: panel(
              'The referee tools',
              <Suspense fallback={<LoadingScreen label="Opening the referee tools" compact />}>
                <RefereePanel />
              </Suspense>,
            ),
          },
        ]
      : []),
  ];

  return (
    <ShownModeProvider mode={mode}>
      <TableLayout
        topBar={<ShellTopBar />}
        // The phone battle view covers the stage, and the map tools have nothing to act on.
        toolRail={
          phoneBattle || battleSheet ? undefined : <MapToolRail mapTools={inDungeon && !ended && !tactical} />
        }
        stage={panel('The stage', <Stage />)}
        dock={<Dock aria-label="Table panels" tabs={tabs} value={tab} onValueChange={selectTab} />}
        dockLabel="Table panels"
        // In town, the square's cards and the Leave town card hold every action, so the bar would show only the
        // caller, which the Leave town card and the inn page already state when it matters.
        actionBar={ended || mode === 'town' ? undefined : <ShellActionBar />}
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
      {(
        [...(battleSheet ? [] : ['party']), 'feed', 'journal', ...(lens ? ['referee'] : [])] as DockTabId[]
      ).map((id) => (
        <DockTabShortcut key={id} tab={id} onSelect={selectTab} />
      ))}
      <ShellShortcuts />
      <UnreadGameLens />
      <ShellOverlays />
    </ShownModeProvider>
  );
}
