/**
 * Rolling a dungeon in the lobby: the form, the stocking step that shows what the dice put in each room, and the
 * same stocking read-only from an adventure's card.
 */
import type { AdventureSize, DungeonDesignTables } from '@bxvtt/shared/bxapi';
import type {
  AdventureListing,
  DungeonSize,
  RolledDungeon,
  StockingLevel,
  StockingRoom,
} from '@bxvtt/shared/protocol';
import { count, wanderingCheckLine } from '@bxvtt/shared/text';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import {
  checksOff,
  describeProblem,
  getApi,
  useAdventureSizes,
  usePreferences,
  useReduceMotion,
  useRulesEntry,
  useStandardEncounterTable,
  useTableUi,
  type ProblemMessage,
} from '@/app';
import { LevelView, levelHeightForNames, type LevelSpec, type LevelViewHandle } from '@/map';
import {
  Badge,
  Banner,
  breakpoints,
  Button,
  cx,
  DataTable,
  Dialog,
  Field,
  FullMessage,
  Icon,
  IconButton,
  LinkButton,
  NumberInput,
  SegmentedControl,
  Select,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TextInput,
  useMediaQuery,
  type DataColumn,
} from '@/ui';
import {
  CONTENTS_LABEL,
  CONTENTS_TONE,
  hasSpecialRoom,
  hasStockingMap,
  levelSpecOf,
  roomNotes,
  settingLabel,
  stockingCounts,
  stockingMap,
} from './stocking';
import styles from './lobby.module.css';
import wanderingStyles from './stockingWandering.module.css';

/** The value of the setting control that lets the dice choose. */
const ROLL_SETTING = 'roll';

const SIZES: Array<{ value: DungeonSize; label: string }> = [
  { value: 'small', label: 'Small' },
  { value: 'medium', label: 'Medium' },
  { value: 'large', label: 'Large' },
];

/** What a size holds: `1 level, 13 rooms`, or `2 levels, 17 rooms each`. */
function sizeText({ level_count: levels, layout: { room_count: rooms } }: AdventureSize): string {
  return `${count(levels, 'level', 'levels')}, ${count(rooms, 'room', 'rooms')}${levels > 1 ? ' each' : ''}`;
}

/** The form's values, which stay while the dialog is open. */
interface RollValues {
  town: string;
  name: string;
  size: DungeonSize;
  level: number;
  setting: string;
  more: boolean;
}

const START: RollValues = { town: '', name: '', size: 'small', level: 1, setting: ROLL_SETTING, more: false };

/** The name of a rolled dungeon, from its document. */
export function rolledName(rolled: RolledDungeon): string {
  const payload = (rolled.document as { payload?: { name?: unknown } }).payload;
  return typeof payload?.name === 'string' ? payload.name : '';
}

/**
 * W-14 and W-13: how often the shown level checks for wandering monsters, and that it rolls on the standard table
 * for its number. The link opens that table in the rules reference, or the wandering tables while bxapi's answer
 * for the level is on its way or failed. A level with checks off says so, and a level with a table of its own says
 * nothing about a standard table, so neither asks bxapi for one.
 */
function StockingWandering({ rolled, levelNumber }: { rolled: RolledDungeon; levelNumber: number }) {
  const spec = levelSpecOf(rolled, levelNumber);
  // A document that the map can't draw can lack the check, and then there is nothing to say.
  const wandering: LevelSpec['wandering'] | undefined = spec?.wandering;
  const standard = wandering !== undefined && !checksOff(wandering) && !wandering.table;
  const table = useStandardEncounterTable(standard ? levelNumber : null).data;
  const openCompendium = useTableUi((s) => s.openCompendium);
  if (wandering === undefined) return null;
  if (checksOff(wandering)) return <p className={styles.note}>No wandering monsters on this level.</p>;
  if (!standard) return null;
  return (
    <p className={wanderingStyles.line}>
      <Icon name="footprints" size={16} className={wanderingStyles.icon} />
      <span>
        {wanderingCheckLine(wandering.chance_in_six, wandering.interval_turns)}, from the{' '}
        <LinkButton
          className={wanderingStyles.link}
          onClick={() =>
            openCompendium({
              kind: 'tables',
              id: table ? `encounters/wandering-${table.id}` : 'encounters/wandering',
            })
          }
        >
          standard table for dungeon level {levelNumber}
        </LinkButton>
        .
      </span>
    </p>
  );
}

/** A room's badges after its contents: treasure and hidden. */
function RoomFlags({ room }: { room: StockingRoom }) {
  return (
    <>
      {room.treasure && <Badge tone="gold">Treasure</Badge>}
      {room.hidden && <Badge tone="referee">Hidden</Badge>}
    </>
  );
}

function ContentsBadge({ room }: { room: StockingRoom }) {
  return <Badge tone={CONTENTS_TONE[room.contents]}>{CONTENTS_LABEL[room.contents]}</Badge>;
}

/** How a room links to the map: whether it is chosen or under the pointer, and how to choose it. */
interface RoomLink {
  chosen: string | null;
  hovered: string | null;
  choose: (areaId: string) => void;
}

/**
 * A room's name as a button that centres the map on the room and outlines it. Its pressed state says whether the
 * room is the chosen one.
 */
function RoomButton({ room, link }: { room: StockingRoom; link: RoomLink }) {
  return (
    <button
      type="button"
      className={cx(styles.roomButton, room.contents === 'empty' && styles.muted)}
      aria-pressed={link.chosen === room.area_id}
      data-area-id={room.area_id}
      data-hovered={link.hovered === room.area_id || undefined}
      onClick={(event) => {
        // The row's own click handler would choose the room a second time.
        event.stopPropagation();
        link.choose(room.area_id);
      }}
    >
      {room.name}
    </button>
  );
}

/** The table's columns. With the map, the room's name is a button that links the row to the map. */
function roomColumns(link: RoomLink | null): DataColumn<StockingRoom>[] {
  return [
    {
      key: 'room',
      header: 'Room',
      width: '20%',
      cell: (room) =>
        link === null ? (
          <span className={cx(room.contents === 'empty' && styles.muted)}>{room.name}</span>
        ) : (
          <RoomButton room={room} link={link} />
        ),
    },
    { key: 'contents', header: 'Contents', width: '20%', cell: (room) => <ContentsBadge room={room} /> },
    {
      key: 'notes',
      header: 'Notes',
      cell: (room) => (
        <span className={cx(styles.roomNotes, room.contents === 'empty' && styles.muted)}>
          {roomNotes(room) !== '' && <span>{roomNotes(room)}</span>}
          <RoomFlags room={room} />
        </span>
      ),
    },
  ];
}

/** The rooms of one level: a table, or below the phone width a list of two lines per room. */
function Rooms({ level, phone, link }: { level: StockingLevel; phone: boolean; link: RoomLink | null }) {
  if (phone) {
    return (
      <ul className={styles.roomList} aria-label={`Level ${level.number}`}>
        {level.rooms.map((room) => (
          <li key={room.area_id} className={cx(styles.roomItem, link !== null && styles.roomItemLinked)}>
            <span className={styles.roomLine}>
              {link === null ? (
                <span className={cx(styles.roomName, room.contents === 'empty' && styles.muted)}>
                  {room.name}
                </span>
              ) : (
                <RoomButton room={room} link={link} />
              )}
              <ContentsBadge room={room} />
              <RoomFlags room={room} />
            </span>
            {roomNotes(room) !== '' && <span className={styles.note}>{roomNotes(room)}</span>}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <DataTable
      caption={`Level ${level.number}`}
      hideCaption
      columns={roomColumns(link)}
      rows={level.rooms}
      rowKey={(room) => room.area_id}
      selectedKey={link?.chosen ?? undefined}
      onRowClick={link === null ? undefined : (room) => link.choose(room.area_id)}
      className={cx(styles.roomTable, link !== null && styles.roomTableLinked)}
    />
  );
}

/** An element's inner width in CSS pixels, kept current, or `null` until the element is there and measured. */
function useWidth(element: HTMLElement | null): number | null {
  const [measured, setMeasured] = useState<{ element: HTMLElement; width: number } | null>(null);
  useLayoutEffect(() => {
    if (!element) return;
    const measure = () => setMeasured({ element, width: element.clientWidth });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return measured !== null && measured.element === element ? measured.width : null;
}

/** A text size token, such as `--text-2xs`, in CSS pixels, read from the page's stylesheet. */
function useTextTokenPx(token: string): number {
  return useMemo(() => {
    const root = document.documentElement;
    const value = getComputedStyle(root).getPropertyValue(token).trim();
    const size = parseFloat(value);
    const rem = parseFloat(getComputedStyle(root).fontSize) || 16;
    if (Number.isNaN(size)) return MIN_NAME_PX;
    return value.endsWith('rem') ? size * rem : size;
  }, [token]);
}

/** `--text-2xs` at the default root size, for a page without the kit's stylesheet, such as a unit test. */
const MIN_NAME_PX = 11;

/** The element that scrolls the dialog's body around an element. */
function scrollerOf(element: HTMLElement | null): HTMLElement | null {
  let node = element?.parentElement ?? null;
  while (node && !['auto', 'scroll'].includes(getComputedStyle(node).overflowY)) node = node.parentElement;
  return node;
}

/** Which tab shows below the phone width. */
type StockingTab = 'map' | 'rooms';

/** The chosen room and the room under the pointer, which last for one roll and one level. */
interface LinkState {
  rolled: RolledDungeon;
  level: number;
  chosen: string | null;
  /** Raised on each choice, so choosing the same room again centres on it again. */
  count: number;
  hovered: string | null;
}

/**
 * The stocking of a rolled dungeon: its setting, a level switcher, the counts of the shown level's rooms, a map of
 * the level, and a table of its rooms. Choosing a room in the table centres the map on it, and pointing at a room on
 * the map marks its row. The map sits beside the table on a wide screen and above it on a narrow one, and on a phone
 * the map and the rooms are two tabs, which open on the rooms and keep the referee's tab from level to level.
 */
export function StockingView({ rolled, levelIndex, onLevelChange }: StockingViewProps) {
  const phone = useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);
  const theme = usePreferences((s) => s.mapTheme);
  const reduceMotion = useReduceMotion();
  const { stocking } = rolled;
  const level = stocking.levels[levelIndex] ?? stocking.levels[0];
  const levelNumber = level?.number ?? null;
  const map = useMemo(
    () => (levelNumber === null ? null : stockingMap(rolled, levelNumber)),
    [rolled, levelNumber],
  );
  const [state, setState] = useState<LinkState | null>(null);
  const [tabState, setTabState] = useState<{ rolled: RolledDungeon; tab: StockingTab } | null>(null);
  const tab: StockingTab = tabState !== null && tabState.rolled === rolled ? tabState.tab : 'rooms';
  const setTab = (next: StockingTab) => setTabState({ rolled, tab: next });
  // Set when the referee chooses a room on a phone, so the map takes focus once it shows.
  const focusMap = useRef(false);
  const roomsRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<LevelViewHandle>(null);
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const frameWidth = useWidth(frame);
  const nameMinPx = useTextTokenPx('--text-2xs');
  // The height at which the names show at open. The stylesheet grows the frame toward it, within its limits.
  const namesHeight = useMemo(
    () =>
      map === null || frameWidth === null ? null : levelHeightForNames(map, frameWidth, nameMinPx, theme),
    [map, frameWidth, nameMinPx, theme],
  );
  // On a phone, where the dialog's body had scrolled the rooms when the referee left for the map.
  const roomsScroll = useRef(0);
  const current: LinkState =
    state !== null && state.rolled === rolled && state.level === levelNumber
      ? state
      : { rolled, level: levelNumber ?? 0, chosen: null, count: 0, hovered: null };
  const hovered = current.hovered;

  // Back on the rooms tab, the rooms are where the referee left them. The tab takes focus as it opens, which can
  // scroll the dialog's body to it, so the position is set again on the next frame.
  useLayoutEffect(() => {
    if (!phone || tab !== 'rooms') return;
    const restore = () => {
      const scroller = scrollerOf(roomsRef.current);
      if (scroller) scroller.scrollTop = roomsScroll.current;
    };
    restore();
    const frame = requestAnimationFrame(restore);
    return () => cancelAnimationFrame(frame);
  }, [phone, tab]);

  // A room chosen on a phone opens the map tab, and the map takes focus, so its arrow keys pan around the room.
  useEffect(() => {
    if (!focusMap.current || tab !== 'map' || namesHeight === null) return;
    focusMap.current = false;
    viewRef.current?.focus();
  }, [tab, namesHeight, current.count]);

  // Pointing at a room on the map brings its row into view. On a phone the rooms are on the other tab.
  useEffect(() => {
    if (hovered === null || phone) return;
    const row = roomsRef.current?.querySelector(`[data-area-id="${CSS.escape(hovered)}"]`);
    row?.scrollIntoView({ block: 'nearest' });
  }, [hovered, phone]);

  if (level === undefined) return null;
  /** Keeps the rooms' scroll position before the phone's map tab replaces them. */
  const leaveRooms = () => {
    if (phone && tab === 'rooms') roomsScroll.current = scrollerOf(roomsRef.current)?.scrollTop ?? 0;
  };
  const link: RoomLink | null =
    map === null
      ? null
      : {
          chosen: current.chosen,
          hovered: current.hovered,
          choose: (areaId) => {
            leaveRooms();
            focusMap.current = phone;
            setState({ ...current, chosen: areaId, count: current.count + 1 });
            setTab('map');
          },
        };

  const rooms = (
    <div ref={roomsRef}>
      <Rooms level={level} phone={phone} link={link} />
    </div>
  );
  const levelMap =
    map === null ? null : (
      <div ref={setFrame} className={styles.levelMap}>
        {/* The map waits for its frame's height, so it fits the level to the frame it will keep. */}
        {namesHeight !== null && (
          <LevelView
            ref={viewRef}
            map={map}
            ariaLabel={`Map of level ${level.number}`}
            nameMinPx={nameMinPx}
            theme={theme}
            reducedMotion={reduceMotion}
            outlinedAreaId={current.chosen}
            centre={current.chosen === null ? null : { areaId: current.chosen, count: current.count }}
            onAreaHover={(areaId) => setState({ ...current, hovered: areaId })}
            className={styles.levelMapView}
          />
        )}
        <div className={styles.mapZoom} role="group" aria-label="Map view">
          <IconButton
            icon="zoom-in"
            label="Zoom in"
            size="sm"
            tooltipSide="left"
            onClick={() => viewRef.current?.zoomIn()}
          />
          <IconButton
            icon="zoom-out"
            label="Zoom out"
            size="sm"
            tooltipSide="left"
            onClick={() => viewRef.current?.zoomOut()}
          />
        </div>
      </div>
    );

  return (
    <div
      className={styles.stocking}
      style={
        namesHeight === null ? undefined : ({ '--level-map-names': `${namesHeight}px` } as CSSProperties)
      }
    >
      {/* A dungeon named after its setting already shows the setting in its title. */}
      {stocking.setting.name !== rolledName(rolled) && (
        <p className={styles.stockingSetting}>{stocking.setting.name}</p>
      )}
      {hasSpecialRoom(level) && <p className={styles.note}>You describe special rooms.</p>}
      {stocking.levels.length > 1 && (
        <SegmentedControl
          aria-label="Level"
          size="sm"
          value={String(level.number)}
          onValueChange={(value) =>
            onLevelChange(
              Math.max(
                0,
                stocking.levels.findIndex((candidate) => String(candidate.number) === value),
              ),
            )
          }
          options={stocking.levels.map((candidate) => ({
            value: String(candidate.number),
            label: `Level ${candidate.number}`,
          }))}
        />
      )}
      <p className={styles.note}>{stockingCounts(level)}</p>
      <StockingWandering rolled={rolled} levelNumber={level.number} />
      {levelMap === null ? (
        rooms
      ) : phone ? (
        <Tabs
          value={tab}
          onValueChange={(next) => {
            if (next === 'map') leaveRooms();
            setTab(next === 'map' ? 'map' : 'rooms');
          }}
        >
          <TabsList stretch>
            <TabsTrigger value="map">Map</TabsTrigger>
            <TabsTrigger value="rooms">Rooms</TabsTrigger>
          </TabsList>
          <TabsContent value="map">{levelMap}</TabsContent>
          <TabsContent value="rooms">{rooms}</TabsContent>
        </Tabs>
      ) : (
        <div className={styles.stockingSplit}>
          {levelMap}
          {rooms}
        </div>
      )}
    </div>
  );
}

export interface StockingViewProps {
  rolled: RolledDungeon;
  /** The index of the shown level in `rolled.stocking.levels`. */
  levelIndex: number;
  onLevelChange: (index: number) => void;
}

/** The banner of a roll or an add that failed. */
function RollProblem({ problem }: { problem: ProblemMessage }) {
  return (
    <Banner tone="warning" title="The dungeon couldn't be rolled">
      <p className={styles.bannerLine}>{problem.detail}</p>
      {problem.engineDetail !== undefined && <FullMessage message={problem.engineDetail} />}
    </Banner>
  );
}

export interface RollDungeonDialogProps {
  tableId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after the dungeon goes onto the table, read or unread. */
  onAdded: (listing: AdventureListing) => void;
}

/** What **Add unread** does, as its tooltip, or as a hint where the pointer can't hover. */
const UNREAD_EXPLANATION =
  'Adds the dungeon without showing you its rooms, so nobody at the table reads it before play.';

type Busy = 'roll' | 'unread' | 'again' | 'add' | null;

/**
 * The roll dialog: the form, then the stocking step for a dungeon the referee reads before adding it. Nothing is
 * stored until **Add to table** or **Add unread**. A roll that answers after the dialog closed is dropped.
 */
export function RollDungeonDialog({ tableId, open, onOpenChange, onAdded }: RollDungeonDialogProps) {
  const [values, setValues] = useState<RollValues>(START);
  // The values as the last change left them, before React renders it. Enter in the level field commits the typed
  // level and rolls in one keystroke, so the roll reads them from here.
  const latest = useRef<RollValues>(START);
  const [rolled, setRolled] = useState<RolledDungeon | null>(null);
  const [levelIndex, setLevelIndex] = useState(0);
  const [busy, setBusy] = useState<Busy>(null);
  const [problem, setProblem] = useState<ProblemMessage | null>(null);
  const attempt = useRef(0);
  const townRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLSpanElement>(null);
  const stepRef = useRef<HTMLDivElement>(null);
  const sizeRef = useRef<HTMLFieldSetElement>(null);
  // The button whose request bxapi refused, which takes focus back once the request settles.
  const refocus = useRef<HTMLElement | null>(null);
  const design = useRulesEntry<DungeonDesignTables>(open ? 'tables/dungeon-design' : null);
  const sizes = useAdventureSizes(open);
  const sizeLineId = useId();

  // The stocking step takes focus on its title, and each new roll starts at the top.
  useEffect(() => {
    if (rolled === null) return;
    titleRef.current?.focus();
    stepRef.current?.parentElement?.scrollTo({ top: 0 });
  }, [rolled]);

  // Show more unmounts its own link, so focus moves to the first field it shows.
  const more = values.more;
  useEffect(() => {
    if (more) sizeRef.current?.querySelector<HTMLElement>('[data-state="on"]')?.focus();
  }, [more]);

  // After a refusal, focus goes back to the button that was pressed, which the request had disabled, when it fell
  // to the page or the dialog. Focus the referee moved elsewhere meanwhile stays where they put it.
  useEffect(() => {
    const target = refocus.current;
    if (busy !== null || target === null) return;
    refocus.current = null;
    const active = document.activeElement;
    if (active === null || active === document.body || active.getAttribute('role') === 'dialog')
      target.focus();
  }, [busy]);

  /** Closes or opens the dialog. Closing forgets the form and drops any request still on its way. */
  const changeOpen = (next: boolean) => {
    if (!next) {
      attempt.current += 1;
      latest.current = START;
      setValues(START);
      setRolled(null);
      setLevelIndex(0);
      setBusy(null);
      setProblem(null);
    }
    onOpenChange(next);
  };

  const set = <K extends keyof RollValues>(key: K, value: RollValues[K]) => {
    latest.current = { ...latest.current, [key]: value };
    setValues(latest.current);
  };
  const townMissing = values.town.trim() === '';
  const size = sizes.data?.items.find((candidate) => candidate.size === values.size);
  const body = () => {
    const current = latest.current;
    return {
      name: current.name.trim(),
      town: current.town.trim(),
      size: current.size,
      top_level: current.level,
      setting: current.setting === ROLL_SETTING ? null : current.setting,
    };
  };

  /** Runs one request, unless the dialog closed or another request started meanwhile. */
  const attemptRequest = async <T,>(
    kind: Exclude<Busy, null>,
    request: () => Promise<T>,
  ): Promise<T | null> => {
    attempt.current += 1;
    const mine = attempt.current;
    const pressed = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setBusy(kind);
    setProblem(null);
    try {
      const value = await request();
      return attempt.current === mine ? value : null;
    } catch (error) {
      if (attempt.current === mine) {
        setProblem(describeProblem(error));
        if (pressed?.tagName === 'BUTTON') refocus.current = pressed;
      }
      return null;
    } finally {
      if (attempt.current === mine) setBusy(null);
    }
  };

  const roll = async (kind: 'roll' | 'again') => {
    const result = await attemptRequest(kind, () =>
      getApi().rollDungeon(tableId, { ...body(), unread: false }),
    );
    if (result === null) return;
    setLevelIndex(0);
    setRolled(result);
  };

  const rollUnread = async () => {
    const listing = await attemptRequest('unread', () =>
      getApi().rollDungeon(tableId, { ...body(), unread: true }),
    );
    if (listing === null) return;
    changeOpen(false);
    onAdded(listing);
  };

  const add = async () => {
    if (rolled === null) return;
    const listing = await attemptRequest('add', () => getApi().addRolledDungeon(tableId, rolled));
    if (listing === null) return;
    changeOpen(false);
    onAdded(listing);
  };

  const onEnter = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (latest.current.town.trim() !== '' && busy === null) void roll('roll');
  };

  const working = busy !== null;
  const needTown = townMissing ? 'The town needs a name.' : undefined;
  const settings = design.data?.settings ?? [];

  const stockingFooter = (
    <div className={styles.stockingFooter}>
      <Button variant="ghost" disabled={working} onClick={() => changeOpen(false)}>
        Cancel
      </Button>
      <Button
        variant="ghost"
        disabled={working}
        onClick={() => {
          setRolled(null);
          setProblem(null);
          requestAnimationFrame(() => townRef.current?.focus());
        }}
      >
        Change
      </Button>
      <Button
        variant="secondary"
        loading={busy === 'again'}
        disabled={working}
        onClick={() => void roll('again')}
      >
        Roll again
      </Button>
      <Button
        variant="primary"
        loading={busy === 'add'}
        disabled={working}
        className={styles.addButton}
        onClick={() => void add()}
      >
        Add to table
      </Button>
    </div>
  );

  // A tooltip needs a pointer to hover or a keyboard to focus, so where the pointer can't hover, the sentence is a
  // hint under the buttons instead.
  const touch = useMediaQuery('(hover: none)');
  const unreadHintId = useId();
  const formFooter = (
    <>
      <Button variant="ghost" onClick={() => changeOpen(false)}>
        Cancel
      </Button>
      <Button
        variant="secondary"
        loading={busy === 'unread'}
        disabled={townMissing || working}
        disabledReason={working ? undefined : needTown}
        tooltip={touch ? null : UNREAD_EXPLANATION}
        aria-describedby={touch ? unreadHintId : undefined}
        onClick={() => void rollUnread()}
      >
        Add unread
      </Button>
      <Button
        variant="primary"
        loading={busy === 'roll'}
        disabled={townMissing || working}
        disabledReason={working ? undefined : needTown}
        onClick={() => void roll('roll')}
      >
        Roll and read
      </Button>
      {touch && (
        <p id={unreadHintId} className={styles.footerHint}>
          {UNREAD_EXPLANATION}
        </p>
      )}
    </>
  );

  const form = (
    <div className={styles.rollForm}>
      {problem !== null && <RollProblem problem={problem} />}
      <Field label="Town" required>
        <TextInput
          ref={townRef}
          value={values.town}
          maxLength={200}
          autoComplete="off"
          onChange={(event) => set('town', event.target.value)}
          onKeyDown={onEnter}
        />
      </Field>
      <Field label="Name" hint="Leave it empty to name the dungeon after its setting.">
        <TextInput
          value={values.name}
          maxLength={200}
          autoComplete="off"
          onChange={(event) => set('name', event.target.value)}
          onKeyDown={onEnter}
        />
      </Field>
      {values.more ? (
        <>
          <fieldset ref={sizeRef} className={styles.fieldset}>
            <legend className={styles.legend}>Size</legend>
            <SegmentedControl
              aria-label="Size"
              value={values.size}
              aria-describedby={size === undefined ? undefined : sizeLineId}
              onValueChange={(value) => {
                const chosen = SIZES.find((candidate) => candidate.value === value);
                if (chosen) set('size', chosen.value);
              }}
              options={SIZES.map(({ value, label }) => ({ value, label }))}
            />
            {/* The region is there before its text, so a screen reader reads the line after each choice. */}
            <p id={sizeLineId} className={styles.sizeLine} aria-live="polite">
              {size === undefined ? null : sizeText(size)}
            </p>
          </fieldset>
          <Field label="Dungeon level" hint="The level the party enters first.">
            {/* Enter in the field rolls, as Enter in Town does. The field commits the typed level first. */}
            <div
              onKeyDown={(event) => {
                // Only Enter in the field itself, not on its step buttons.
                if (event.target instanceof HTMLInputElement) onEnter(event);
              }}
            >
              <NumberInput
                value={values.level}
                min={1}
                max={100}
                onChange={(value) => set('level', value === null ? 1 : Math.min(100, Math.max(1, value)))}
              />
            </div>
          </Field>
          <Field label="Setting">
            <Select
              value={values.setting}
              onValueChange={(value) => set('setting', value)}
              options={[
                { value: ROLL_SETTING, label: 'Random' },
                ...settings.map((setting) => ({ value: setting.id, label: settingLabel(setting.name) })),
              ]}
            />
          </Field>
        </>
      ) : (
        <LinkButton tone="quiet" className={styles.moreLink} onClick={() => set('more', true)}>
          Show more
        </LinkButton>
      )}
    </div>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={changeOpen}
      size={rolled === null ? 'md' : hasStockingMap(rolled) ? 'xl' : 'lg'}
      dismissOnOutsideClick={false}
      title={
        rolled === null ? (
          'Roll a dungeon'
        ) : (
          <span ref={titleRef} tabIndex={-1}>
            {rolledName(rolled)}
          </span>
        )
      }
      initialFocus={townRef}
      footer={rolled === null ? formFooter : stockingFooter}
    >
      {rolled === null ? (
        form
      ) : (
        <div ref={stepRef}>
          {problem !== null && <RollProblem problem={problem} />}
          <StockingView rolled={rolled} levelIndex={levelIndex} onLevelChange={setLevelIndex} />
        </div>
      )}
    </Dialog>
  );
}

export interface StockingDialogProps {
  /** The dungeon to show, or `null` when the dialog is closed. */
  rolled: RolledDungeon | null;
  onClose: () => void;
}

/** A rolled dungeon's stocking, read-only, opened from its card. */
export function StockingDialog({ rolled, onClose }: StockingDialogProps) {
  const [shown, setShown] = useState<{ rolled: RolledDungeon | null; index: number }>({
    rolled: null,
    index: 0,
  });
  const levelIndex = shown.rolled === rolled ? shown.index : 0;
  const titleRef = useRef<HTMLSpanElement>(null);
  return (
    <Dialog
      open={rolled !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      size={rolled !== null && hasStockingMap(rolled) ? 'xl' : 'lg'}
      title={
        <span ref={titleRef} tabIndex={-1}>
          {rolled === null ? '' : rolledName(rolled)}
        </span>
      }
      initialFocus={titleRef}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      {rolled !== null && (
        <StockingView
          rolled={rolled}
          levelIndex={levelIndex}
          onLevelChange={(index) => setShown({ rolled, index })}
        />
      )}
    </Dialog>
  );
}
