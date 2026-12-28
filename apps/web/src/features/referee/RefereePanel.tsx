import { formatClockReading, roomName, sessionModeLabel } from '@bxvtt/shared/text';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import {
  useAction,
  useAdventureKeyRequest,
  useMapBus,
  usePreferences,
  usePlayerView,
  useRefereePerson,
  useTableStore,
  useTableUi,
} from '@/app';
import { useShownClock } from '@/features/table/clock';
import {
  Badge,
  Banner,
  Button,
  EmptyState,
  Icon,
  IconButton,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useCloseDock,
  type IconName,
} from '@/ui';
import { DetailsProvider, IdMark, useDetails } from './details';
import { EndedGuardProvider, endedSentence, useGameEnded } from './endedGuard';
import { RevealGuardProvider } from './revealGuard';
import { usePartyMoved } from './nowMark';
import styles from './RefereePanel.module.css';
import { AreaKey } from './sections/AreaKey';
import { CommandConsole } from './sections/CommandConsole';
import { WildernessTools } from './wilderness/Tools';
import { Generators } from './sections/Generators';
import { HereNow } from './sections/HereNow';
import { QuickActions } from './sections/QuickActions';
import { RefereeLog } from './sections/RefereeLog';
import { RefereeNotes } from './sections/RefereeNotes';
import { StoryState } from './sections/StoryState';
import { qualifiedLevelLabel } from './model/levelNames';
import { useRefereeData, type RefereeData } from './useReferee';
import { useShowMap } from './book/pane';
import { StripTools } from './book/StripButton';

/** The sections of the referee panel. */
export type RefereeSection = 'now' | 'actions' | 'story' | 'key' | 'tables' | 'commands' | 'log' | 'notes';

const SECTIONS: ReadonlyArray<{
  value: RefereeSection;
  label: string;
  /** The section's name, which is the heading under the tabs, and the tab's name where it shows its icon alone. */
  title: string;
  icon: IconName;
}> = [
  {
    value: 'now',
    label: 'Now',
    title: 'Current location',
    icon: 'eye',
  },
  {
    value: 'actions',
    label: 'Act',
    title: 'Quick actions',
    icon: 'hand',
  },
  {
    value: 'story',
    label: 'Quests',
    title: 'Quests, flags, gates, and triggers',
    icon: 'flag',
  },
  {
    value: 'key',
    label: 'Key',
    title: 'Adventure key',
    icon: 'book',
  },
  {
    value: 'tables',
    label: 'Roll',
    title: 'Generators',
    icon: 'dice',
  },
  { value: 'log', label: 'Log', title: 'Referee log', icon: 'feed' },
  {
    value: 'notes',
    label: 'Notes',
    title: 'Private notes',
    icon: 'edit',
  },
  {
    value: 'commands',
    label: 'All',
    title: 'All commands',
    icon: 'command',
  },
];

/** Below this width the section tabs show icons only, with the section's name under them. */
const LABELS_FROM_PX = 560;

function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width;
      if (next !== undefined) setWidth(next);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/** Where the party is and what time it is, always in view. */
function StatusStrip({ data }: { data: RefereeData }) {
  const requestFocus = useMapBus((s) => s.requestFocus);
  const closeDock = useCloseDock();
  const showMap = useShowMap();
  const { state, here, place, ctx, names } = data;
  const { showIds, setShowIds } = useDetails();
  const clock = useShownClock();
  const mapName = usePlayerView()?.travel?.chart.name;
  if (!state) return null;
  const encounter = state.encounter;
  // Off a keyed area the title is the level's label (N-30), so the detail line has nothing to add (N-25). In town the
  // title is the town's name, and the "In town" badge says the rest.
  const level = here ? { dungeonId: here.dungeon.id, levelNumber: here.level.number } : null;
  const levelLabel = level ? qualifiedLevelLabel(names, level) : '';
  const where =
    place?.kind === 'town'
      ? (ctx.townName ?? 'Town')
      : place?.kind === 'wilderness'
        ? mapName?.trim() || 'Wilderness'
        : here
          ? here.area
            ? roomName(here.area.name)
            : levelLabel
          : 'In the dungeon';
  const detail = here?.area ? levelLabel : null;
  const coords = place?.kind === 'dungeon' ? `cell ${place.x}, ${place.y}` : null;
  const monsters = encounter?.groups.reduce((sum, g) => sum + g.monster_ids.length, 0) ?? 0;
  return (
    <div className={styles.strip}>
      <div className={styles.stripMain}>
        <div className={styles.where}>
          <span className={styles.whereName}>{where}</span>
          <span className={styles.whereDetail}>
            {detail}
            {coords && (
              <IdMark className={styles.coords}>
                {detail === null ? '' : ' · '}
                {coords}
              </IdMark>
            )}
          </span>
        </div>
        <StripTools data={data}>
          {place?.kind === 'dungeon' && (
            <IconButton
              icon="target"
              label="Center map on party"
              size="sm"
              variant="ghost"
              onClick={() => {
                showMap();
                requestFocus({ kind: 'party' });
                closeDock();
              }}
            />
          )}
        </StripTools>
      </div>
      <div className={styles.stripMeta}>
        <Badge tone={state.battle ? 'danger' : encounter ? 'warning' : 'neutral'}>
          {sessionModeLabel(state.mode)}
        </Badge>
        <span className={styles.clock}>
          <span className="visually-hidden">Game clock: </span>
          {clock === null || clock.daytime === null ? (
            <Icon name="hourglass" size={14} />
          ) : (
            <Icon name={clock.daytime ? 'sun' : 'moon'} size={14} label={clock.daytime ? 'Day' : 'Night'} />
          )}
          {clock?.time ?? formatClockReading(state.clock_rounds)}
        </span>
        {encounter && (
          <span className={styles.alert}>
            {monsters === 1 ? '1 monster' : `${monsters} monsters`}
            {encounter.groups[0] ? `, ${encounter.groups[0].distance_feet} ft` : ''}
          </span>
        )}
        <Switch className={styles.idSwitch} label="Show IDs" checked={showIds} onCheckedChange={setShowIds} />
      </div>
    </div>
  );
}

/** While the game is over, a line that says so, with the saves behind a button. */
function EndedBanner() {
  const ended = useGameEnded();
  const setSavesOpen = useTableUi((s) => s.setSavesOpen);
  if (!ended) return null;
  return (
    <div className={styles.endedBanner}>
      <Banner
        tone="neutral"
        title={endedSentence(ended)}
        actions={
          <Button size="sm" variant="secondary" onClick={() => setSavesOpen(true)}>
            View saves
          </Button>
        }
      />
    </div>
  );
}

/** Palette actions that open a section of the panel. */
function SectionActions({ onOpen }: { onOpen: (section: RefereeSection) => void }) {
  const setPreference = usePreferences((s) => s.set);
  const open = (section: RefereeSection) => {
    setPreference('dockTab', 'referee');
    setPreference('dockCollapsed', false);
    onOpen(section);
  };
  useAction({
    id: 'referee.now',
    label: 'Referee: current location',
    group: 'Referee',
    icon: 'eye',
    run: () => open('now'),
  });
  useAction({
    id: 'referee.actions',
    label: 'Referee: quick actions',
    group: 'Referee',
    icon: 'hand',
    run: () => open('actions'),
  });
  useAction({
    id: 'referee.story',
    label: 'Referee: quests, flags, gates, and triggers',
    group: 'Referee',
    icon: 'flag',
    run: () => open('story'),
  });
  useAction({
    id: 'referee.key',
    label: 'Referee: adventure key',
    group: 'Referee',
    icon: 'book',
    run: () => open('key'),
  });
  useAction({
    id: 'referee.tables',
    label: 'Referee: generators',
    group: 'Referee',
    icon: 'dice',
    run: () => open('tables'),
  });
  useAction({
    id: 'referee.log',
    label: 'Referee: log',
    group: 'Referee',
    icon: 'feed',
    run: () => open('log'),
  });
  useAction({
    id: 'referee.notes',
    label: 'Referee: private notes',
    group: 'Referee',
    icon: 'edit',
    run: () => open('notes'),
  });
  useAction({
    id: 'referee.commands',
    label: 'Referee: all commands',
    group: 'Referee',
    icon: 'command',
    run: () => open('commands'),
  });
  return null;
}

/**
 * The referee tab of the dock, shown only to a referee with the lens on: the key for where the party stands,
 * quick actions, the story state, the whole adventure key, the generators, the referee's log, private notes,
 * and a form for every referee command.
 */
export function RefereePanel() {
  const data = useRefereeData();
  // A restored save is another game, so every form starts again with it, and the log reads its own events. Only the
  // referee's notes, which stay with the table, go on as they are.
  const session = useTableStore((s) => s.game?.session_id);
  // A request to show a room in the adventure key, such as from the adventure module, turns to the Key. A request
  // made while the panel was hidden is still pending when it mounts, so the panel opens on the Key.
  const keyRequest = useAdventureKeyRequest((s) => s.request);
  // A request to open a retainer or a companion, such as from their sheet, turns to the Act tab the same way.
  const personRequest = useRefereePerson((s) => s.request);
  const [section, setSection] = useState<RefereeSection>(
    keyRequest !== null ? 'key' : personRequest !== null ? 'actions' : 'now',
  );
  const [seenKeyRequest, setSeenKeyRequest] = useState(keyRequest);
  if (keyRequest !== seenKeyRequest) {
    setSeenKeyRequest(keyRequest);
    if (keyRequest !== null) setSection('key');
  }
  const [seenPersonRequest, setSeenPersonRequest] = useState(personRequest);
  if (personRequest !== seenPersonRequest) {
    setSeenPersonRequest(personRequest);
    if (personRequest !== null) setSection('actions');
  }
  const rootRef = useRef<HTMLDivElement>(null);
  const width = useWidth(rootRef);
  // When focus was in a form that went with the last game, it stays in the panel.
  const focused = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (focused.current?.isConnected !== false || document.activeElement !== document.body) return;
    rootRef.current?.querySelector<HTMLElement>('[role="tabpanel"][data-state="active"]')?.focus();
  }, [session]);
  const showLabels = width >= LABELS_FROM_PX;
  const current = SECTIONS.find((s) => s.value === section) ?? SECTIONS[0];
  const partyMoved = usePartyMoved(section);

  if (!data.state) {
    return (
      <div className={styles.root}>
        <EmptyState icon="referee" size="compact" title="No game is running" />
      </div>
    );
  }

  return (
    <DetailsProvider>
      <EndedGuardProvider>
        <RevealGuardProvider>
          <div
            className={styles.root}
            ref={rootRef}
            onFocus={(event) => {
              focused.current = event.target;
            }}
          >
            <SectionActions onOpen={setSection} />
            <StatusStrip data={data} />
            <EndedBanner />
            <Tabs
              value={section}
              onValueChange={(value) => setSection(value as RefereeSection)}
              variant="enclosed"
              className={styles.tabs}
            >
              <div className={styles.tabBar}>
                <TabsList aria-label="Referee tools" stretch className={styles.tabList}>
                  {SECTIONS.map((s) => (
                    <TabsTrigger
                      key={s.value}
                      value={s.value}
                      icon={s.icon}
                      iconOnly={!showLabels}
                      mark={s.value === 'now' && partyMoved ? 'party moved' : undefined}
                      className={showLabels ? undefined : styles.iconTab}
                    >
                      {showLabels ? s.label : s.title}
                    </TabsTrigger>
                  ))}
                </TabsList>
                <h2 className={styles.sectionName}>{current?.title}</h2>
              </div>
              <TabsContent value="now" className={styles.content}>
                <HereNow key={session} data={data} />
              </TabsContent>
              <TabsContent value="actions" className={styles.content}>
                <QuickActions key={session} data={data} />
              </TabsContent>
              <TabsContent value="story" className={styles.content}>
                <StoryState key={session} data={data} />
              </TabsContent>
              <TabsContent value="key" className={styles.content} keepMounted>
                <AreaKey key={session} data={data} />
              </TabsContent>
              <TabsContent value="tables" className={styles.content} keepMounted>
                <Generators key={session} data={data}>
                  <WildernessTools data={data} />
                </Generators>
              </TabsContent>
              <TabsContent value="log" className={styles.content}>
                <RefereeLog key={session} />
              </TabsContent>
              <TabsContent value="notes" className={styles.content} keepMounted>
                <RefereeNotes />
              </TabsContent>
              <TabsContent value="commands" className={styles.content}>
                <CommandConsole key={session} />
              </TabsContent>
            </Tabs>
          </div>
        </RevealGuardProvider>
      </EndedGuardProvider>
    </DetailsProvider>
  );
}
