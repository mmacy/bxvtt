import type { GameEntry, GameEvent } from '@bxvtt/shared/protocol';
import {
  describeEvent,
  directionLabel,
  extendContextWithEntryNames,
  roomName,
  type TextContext,
} from '@bxvtt/shared/text';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  arrivalPlaces,
  cachesNotEmptied,
  featuresToUse,
  pileContentsSentence,
  placeKey,
  rolledTreasureNumbers,
  scopedStorage,
  treasureRowText,
  useAction,
  useArrival,
  useCanSend,
  useCombatStage,
  useGameEntryAt,
  useHere,
  useLegalCommand,
  useMapBus,
  usePlayerTextContext,
  usePlayerView,
  useRefereeLens,
  useRevision,
  useShortcut,
  useTableId,
  useTableUser,
  type ArrivalSheetPlace,
  type Here,
  type HereFeature,
  type Permission,
} from '@/app';
import {
  ArrivalSheet,
  Badge,
  Button,
  DropdownMenu,
  Icon,
  IconButton,
  Parchment,
  Prose,
  StageLiveRegion,
  cx,
  type BadgeTone,
  type IconName,
  type MenuEntry,
} from '@/ui';
import {
  cacheMoreEntries,
  cacheSnippet,
  doorEntries,
  doorsHere,
  featureUseEntries,
  featureUseEntry,
  guardedReason,
  joinGroups,
  openTrapsHere,
  stairsHere,
  takeLabel,
  transitionAction,
  transitionDescription,
  townEntries,
  treasureEntries,
  type ActionContext,
} from './actions';
import { useMapFeedback, type SceneRect } from './feedback';
import { useActionContext, useDungeonNames, useSessionDoors } from './hooks';
import { playerLevelNames, qualifiedLevelLabel } from './levelNames';
import { doorLoreKey } from './levels';
import { levelKey } from '@/map';
import { isStageCompact, sameStage, sceneMaxHeight, windowStage, type StageSize } from './sceneSize';
import { useMoveParty } from './useMoveParty';
import styles from './explore.module.css';

const prefs = scopedStorage('explore');

/**
 * The sentence the feed uses for entering an area, such as "The party enters the kitchen.", from the text layer.
 */
export function enteredText(
  areaId: string,
  here: Pick<Here, 'dungeonId' | 'levelNumber'>,
  ctx: TextContext,
): string {
  const event = {
    event_type: 'location_entered',
    code: 'exploration.location.entered',
    visibility: 'player',
    location_kind: 'area',
    location_id: areaId,
    level_number: here.levelNumber,
    dungeon_id: here.dungeonId,
    narrative: null,
    via: null,
    transition_ref: null,
  } as unknown as GameEvent;
  return describeEvent(event, ctx)?.text ?? 'The party enters a new area.';
}

/** The count on the folded bar: "1 thing here", "3 things here". */
export function thingsHere(count: number): string {
  return count === 1 ? '1 thing here' : `${count} things here`;
}

/** One author's text as one spoken run: its paragraphs and lines joined by single spaces. */
function spokenText(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

/** What the scene panel's live region says when the party reaches a new place. */
export interface ArrivalSpeech {
  /** The feed's lines for reaching a dungeon or a level, such as "The party descends to level 2 of the Old Saltworks." */
  arrivalLines: readonly string[];
  /** The feed's line for walking into a room, or `null` outside every room. */
  roomLine: string | null;
  /** The places on the arrival sheet, outermost first, when this is a first arrival. */
  places: readonly ArrivalSheetPlace[];
  /** The room's text, when this is the party's first visit to the room. */
  roomText: string;
}

/**
 * The announcement for reaching a place (A-01 to A-04): each feed line, followed on a first visit by the text the
 * players read there. With one place's text the feed line already names the place, so no name is spoken. With two,
 * each place's name comes before its text (lead rulings 44 and 62), so a listener hears where the dungeon's text
 * ends and the level's begins. A return speaks the lines alone.
 */
export function arrivalAnnouncement(speech: ArrivalSpeech): string {
  const parts: string[] = [...speech.arrivalLines];
  const named = speech.places.length > 1;
  for (const place of speech.places) {
    if (named) parts.push(/[.!?…]$/.test(place.name) ? place.name : `${place.name}.`);
    parts.push(spokenText(place.text));
  }
  if (speech.roomLine !== null) parts.push(speech.roomLine);
  if (speech.roomText.trim() !== '') parts.push(spokenText(speech.roomText));
  return parts.join(' ');
}

/** The feed's lines for the places a command's entry reports reaching, read with the entry's own names. */
function locationLines(entry: GameEntry, ctx: TextContext): { arrival: string[]; room: string | null } {
  const context = extendContextWithEntryNames(ctx, entry.names);
  const arrival: string[] = [];
  let room: string | null = null;
  for (const event of entry.events) {
    if (event.event_type !== 'location_entered') continue;
    const text = describeEvent(event, context).text;
    if (text === '') continue;
    if ((event as { location_kind?: unknown }).location_kind === 'area') room = text;
    else arrival.push(text);
  }
  return { arrival, room };
}

/** Which edges of the panel's scrolling text have more text past them, for the fade. */
type MoreEdge = 'none' | 'start' | 'end' | 'both';

function moreEdge(body: HTMLElement): MoreEdge {
  const above = body.scrollTop > 1;
  const below = body.scrollTop + body.clientHeight < body.scrollHeight - 1;
  if (above && below) return 'both';
  if (above) return 'start';
  if (below) return 'end';
  return 'none';
}

/** A change of the party's square that the panel hasn't acted on yet, waiting for the command's feed entry. */
interface PendingChange {
  /** The game revision the change arrived with. */
  revision: number;
  /** Whether the party reached another place (a dungeon, a level, or a room), not only another square. */
  newPlace: boolean;
  /** The room the party stands in, or `null` outside every room. */
  areaId: string | null;
}

/** Whether an arrival's dungeon has text for the players. */
function arrivalHasDungeonText(arrival: { dungeon: { description: string } | null }): boolean {
  return arrival.dungeon !== null && arrival.dungeon.description.trim() !== '';
}

type KnownTrapState = 'found' | 'sprung' | 'removed';

/**
 * The badge for a trap the party knows about: beside a treasure, beside a door, or beside the room's name in the
 * header for a room trap.
 */
export function treasureTrapBadge(state: KnownTrapState): {
  label: string;
  tone: BadgeTone;
  icon?: IconName;
} {
  switch (state) {
    case 'found':
      return { label: 'Trapped', tone: 'warning', icon: 'trap' };
    case 'sprung':
      return { label: 'Trap sprung', tone: 'neutral' };
    case 'removed':
      return { label: 'Trap disarmed', tone: 'neutral' };
  }
}

/**
 * The accessible name of a treasure's More menu, which differs for each treasure when several lie here.
 *
 * @param cache - The treasure.
 * @param count - How many treasures here have a More menu.
 * @param numbers - The rolled treasures' numbers, from `rolledTreasureNumbers`.
 */
export function treasureMoreLabel(
  cache: Pick<HereFeature, 'id' | 'description'>,
  count: number,
  numbers: ReadonlyMap<string, number> = new Map(),
): string {
  if (count <= 1) return 'More for this treasure';
  const snippet = cacheSnippet(cache);
  return snippet === null ? `More for treasure ${numbers.get(cache.id) ?? 1}` : `More for ${snippet}`;
}

interface RowProps {
  icon: IconName;
  children: ReactNode;
  action?: ReactNode;
}

function Row({ icon, children, action }: RowProps) {
  return (
    <li className={styles.sceneRow}>
      <Icon name={icon} size={16} className={styles.sceneRowIcon} />
      <div className={styles.sceneRowText}>{children}</div>
      {action && <div className={styles.sceneRowAction}>{action}</div>}
    </li>
  );
}

const MENU_HELP = {
  Door: 'Choose what to do with this door',
} as const;

/** One action as a button, or several as a menu. */
function Actions({ entries, label }: { entries: MenuEntry[]; label: keyof typeof MENU_HELP }) {
  const actionable = entries.filter((entry) => entry.type !== 'label' && entry.type !== 'separator');
  if (actionable.length === 0) return null;
  const [only] = actionable;
  if (actionable.length === 1 && only && (only.type === undefined || only.type === 'item')) {
    return (
      <Button
        size="sm"
        variant="secondary"
        disabled={only.disabled}
        disabledReason={only.disabledReason}
        onClick={() => only.onSelect?.()}
      >
        {only.label}
      </Button>
    );
  }
  return (
    <DropdownMenu
      align="end"
      items={entries}
      trigger={
        <Button size="sm" variant="secondary" iconEnd="chevron-down" tooltip={MENU_HELP[label]}>
          {label}
        </Button>
      }
    />
  );
}

/** Whether `take_treasure` is legal now, and whether the viewer may send it. */
interface TakeState {
  legal: boolean;
  permission: Permission;
}

/**
 * The dropped goods on the party's cell: what lies there, from the pile's coins and contents, and the Pick up
 * button. Its visible label is short, and its accessible name says what it picks up.
 */
function PileRow({ here, take, ctx }: { here: Here; take: TakeState; ctx: ActionContext }) {
  const contentsId = useId();
  const text = usePlayerTextContext();
  const contents = here.pile === null ? '' : pileContentsSentence(here.pile, text);
  const action = take.legal ? (
    <Button
      size="sm"
      variant="secondary"
      aria-label="Pick up dropped goods"
      aria-describedby={contents === '' ? undefined : contentsId}
      disabled={!take.permission.allowed}
      disabledReason={take.permission.reason}
      onClick={() => ctx.run({ command_type: 'take_treasure', feature_id: 'pile' })}
    >
      Pick up
    </Button>
  ) : undefined;
  return (
    <Row icon="coins" action={action}>
      <span>Dropped goods lie here.</span>
      {contents !== '' && (
        <span id={contentsId} className={styles.sceneSub}>
          {contents}
        </span>
      )}
    </Row>
  );
}

/**
 * One treasure where the party stands: its description, the trap the party knows about, and its actions. Take
 * is a button of its own, and the rest of the actions sit in the More menu. An emptied treasure stays on the list
 * with an "Emptied" badge and no actions. A treasure out of reach says to step closer while the party explores.
 */
function TreasureRow({
  cache,
  list,
  menus,
  here,
  take,
  ctx,
}: {
  cache: HereFeature;
  /** Every treasure on the list, for the rolled treasures' numbers. */
  list: readonly HereFeature[];
  /** How many treasures on the list have a More menu. */
  menus: number;
  here: Here;
  take: TakeState;
  ctx: ActionContext;
}) {
  const descriptionId = useId();
  const text = treasureRowText(cache, list);
  if (cache.emptied) {
    return (
      <Row icon="chest">
        <span className={styles.sceneLine}>
          <span className={styles.sceneMuted}>{text}</span>
          <Badge tone="neutral">Emptied</Badge>
        </span>
      </Row>
    );
  }
  const badge = cache.trapState ? treasureTrapBadge(cache.trapState) : null;
  const guarded = guardedReason(ctx, cache);
  const more = cache.inReach ? cacheMoreEntries(ctx, cache) : [];
  const showTake = cache.inReach && take.legal;
  const action =
    showTake || more.length > 0 ? (
      <div className={styles.sceneRowButtons}>
        {showTake && (
          <Button
            size="sm"
            variant="secondary"
            aria-describedby={descriptionId}
            disabled={guarded !== null || !take.permission.allowed}
            disabledReason={guarded ?? take.permission.reason}
            onClick={() => ctx.run({ command_type: 'take_treasure', feature_id: cache.id })}
          >
            {takeLabel(cache)}
          </Button>
        )}
        {more.length > 0 && (
          <DropdownMenu
            align="end"
            items={more}
            trigger={
              <IconButton
                icon="more"
                size="sm"
                variant="ghost"
                label={treasureMoreLabel(cache, menus, rolledTreasureNumbers(list))}
              />
            }
          />
        )}
      </div>
    ) : undefined;
  return (
    <Row icon="chest" action={action}>
      <span className={styles.sceneLine}>
        <span id={descriptionId}>{text}</span>
        {cache.guarded && <Badge tone="danger">Guarded</Badge>}
        {badge && (
          <Badge tone={badge.tone} icon={badge.icon}>
            {badge.label}
          </Badge>
        )}
      </span>
      {here.exploring && !cache.inReach && <span className={styles.sceneSub}>Step closer to reach it.</span>}
    </Row>
  );
}

/**
 * One feature where the party stands: its description, which the latest view states, and for a feature the party
 * can work, such as a lever, a button with the author's label. bxapi's reasons disable the button while it would
 * refuse the act. A feature the party can't reach from its square has no button, and says to step closer while the
 * party explores.
 */
function FeatureRow({ feature, here, ctx }: { feature: HereFeature; here: Here; ctx: ActionContext }) {
  const descriptionId = useId();
  const usable = featuresToUse(here).some((candidate) => candidate.id === feature.id);
  const entry = usable ? featureUseEntry(ctx, feature) : null;
  const action = entry ? (
    <Button
      size="sm"
      variant="secondary"
      aria-describedby={feature.description.trim() === '' ? undefined : descriptionId}
      disabled={entry.disabled}
      disabledReason={entry.disabledReason}
      onClick={() => entry.onSelect?.()}
    >
      {entry.label}
    </Button>
  ) : undefined;
  const outOfReach = here.exploring && feature.useLabel !== '' && !usable;
  return (
    <Row
      icon={feature.kind === 'construction_trick' ? 'search' : feature.useLabel !== '' ? 'hand' : 'eye'}
      action={action}
    >
      <span id={descriptionId}>{feature.description}</span>
      {outOfReach && <span className={styles.sceneSub}>Step closer to reach it.</span>}
    </Row>
  );
}

/** The browser-storage name of the hold on a table's scene panel for one user. */
function heldStorageKey(tableId: string, userId: string): string {
  return `scene.held.${tableId}.${userId}`;
}

/** `I` and the palette's entry for the scene panel, registered only while the panel is on the stage. */
function SceneShortcut({ run }: { run: () => void }) {
  useShortcut({ id: 'explore.scene', keys: 'i', label: 'Open the scene panel', group: 'Party', run });
  useAction({
    id: 'explore.scene',
    label: 'Open the scene panel',
    group: 'Party',
    icon: 'map',
    shortcut: 'i',
    run,
  });
  return null;
}

/**
 * What the party perceives where it stands, as a referee would read it aloud: the place's name, the texts the
 * players read there, and what's here (stairs, treasure, dropped goods, doors, features, and known traps), each with
 * its action.
 *
 * On a first arrival at a dungeon or a level, an arrival sheet shows the dungeon's text, then the level's, from
 * `GameState.arrival`, above the room's text. The panel opens by itself on a first visit to a place with text or
 * with something new to act on, and never with the referee lens on. Only the reader folds it. A panel the reader
 * opened (Expand, `I`, or the palette) stays open until the reader presses Collapse, through the reader's own steps,
 * presses on the map, and new places (lead ruling 102). A panel that opened by itself folds on a step the reader
 * sent inside the same place or on a press on the map. Nothing folds it on a timer, and another member's step
 * changes nothing. It announces each new place to screen readers without moving focus.
 *
 * The stage keeps the panel mounted for the whole game and passes `onStage` false while the party is in town, in a
 * fight, or behind the fight's summary on a phone. The panel then renders nothing but keeps following the party, so
 * entering a dungeon from town or ending a fight is news to it, and only a real page load starts without an
 * announcement (lead ruling 98).
 */
export function ScenePanel({
  onStage = true,
  underNotice = false,
}: {
  onStage?: boolean;
  underNotice?: boolean;
}) {
  const here = useHere();
  const view = usePlayerView();
  const ctx = useActionContext();
  const moveParty = useMoveParty();
  // The announcement names places as the players know them, like everything else on the panel (ruling 94).
  const ctxText = usePlayerTextContext();
  const doorLore = useSessionDoors();
  const takeLegal = useLegalCommand('take_treasure') !== null;
  const takePermission = useCanSend('take_treasure');
  const lens = useRefereeLens();
  const me = useTableUser()?.id ?? null;
  const tableId = useTableId();
  const arrival = useArrival();
  const revision = useRevision();
  const listed = useDungeonNames();
  // The panel names where the party is, which the party has reached, so its names come from the player view.
  const names = useMemo(
    () => playerLevelNames(view ?? { explored: [], dungeons: [] }, listed),
    [view, listed],
  );
  const [open, setOpen] = useState(false);
  // A panel the reader opened is held open until the reader collapses it (lead ruling 102). A panel that opened by
  // itself on a first arrival isn't held. The hold is remembered per table and user in this browser.
  const heldKey = me === null ? null : heldStorageKey(tableId, me);
  const [held, setHeld] = useState(() => heldKey !== null && prefs.read(heldKey) === true);
  const [heldFor, setHeldFor] = useState(heldKey);
  if (heldFor !== heldKey) {
    setHeldFor(heldKey);
    setHeld(heldKey !== null && prefs.read(heldKey) === true);
  }
  useEffect(() => {
    if (heldKey === null) return;
    if (held) prefs.write(heldKey, true);
    else prefs.remove(heldKey);
  }, [held, heldKey]);
  const [tall, setTall] = useState(false);
  const [fresh, setFresh] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  // Each announcement empties the live region and fills it after a commit, and only while the panel is on the stage.
  // The region is then in the page, empty, before its text arrives, which a screen reader needs to hear the text as
  // news. That covers a panel that shows in the same update as the arrival, such as entering from town.
  const [deferred, setDeferred] = useState<string | null>(null);
  const say = (text: string) => {
    setAnnouncement('');
    setDeferred(text);
  };
  // The place where this browser saw an arrival sheet arrive live, so the sheet settles onto the panel once.
  const [settleAt, setSettleAt] = useState<string | null>(null);
  const [seen, setSeen] = useState<{ place: string; cell: string } | undefined>(undefined);
  const [pending, setPending] = useState<PendingChange | null>(null);
  const [summaryWas, setSummaryWas] = useState(false);
  const [noticeWas, setNoticeWas] = useState(false);
  const [openBeforeSummary, setOpenBeforeSummary] = useState(false);
  const [heldBeforeSummary, setHeldBeforeSummary] = useState(false);
  const [focusTitle, setFocusTitle] = useState(0);
  const [overflow, setOverflow] = useState(false);
  const [footerScrolls, setFooterScrolls] = useState(false);
  const [more, setMore] = useState<MoreEdge>('none');
  const [stageSize, setStageSize] = useState<StageSize | null>(null);
  const [pickOpened, setPickOpened] = useState(false);
  const [rect, setRect] = useState<Omit<SceneRect, 'tall'> | null>(null);
  const pendingEntry = useGameEntryAt(pending?.revision ?? null);
  const summaryOpen = useCombatStage((s) => s.aftermath !== null);
  const picking = useMapBus((s) => s.pick !== null);
  // The size of the map's stage sets the panel's width and height. Until it is measured, the window stands in.
  const stageNow = stageSize ?? windowStage();
  // The panel's height follows the stage with a transition, but the first measurement replaces the window's size
  // with the stage's, and that correction isn't something to animate. The transition starts a frame later.
  const [settled, setSettled] = useState(false);
  const measured = stageSize !== null;
  useEffect(() => {
    if (!measured) return;
    const frame = requestAnimationFrame(() => setSettled(true));
    return () => cancelAnimationFrame(frame);
  }, [measured]);
  const sectionRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const contentId = useId();
  const bodyId = useId();

  const area = here?.area ?? null;
  const areaId = area?.id ?? null;
  const place = here === null ? null : placeKey(here.dungeonId, here.levelNumber, areaId);
  const cell = here === null ? null : here.position.join(',');
  const places = arrivalPlaces(arrival);
  const roomText = area?.description ?? '';
  const hasRoomText = roomText.trim() !== '';
  const hasBody = places.length > 0 || hasRoomText;
  // Off a keyed room the title is the level's label, so a sheet with the level's text alone needs no heading. Over
  // a room's name, or over the dungeon's text alone, the place's name stays (lead ruling 16).
  const singleIsLevel =
    places.length === 1 &&
    arrival?.level != null &&
    arrival.level.description.trim() !== '' &&
    !arrivalHasDungeonText(arrival);
  const showSingleHeading = !(singleIsLevel && area === null);
  const stairs = stairsHere(here);
  // The way back to town shows while the player view says the party can take it, as the action bar's button does.
  const townExit = here !== null && view !== null && view.can_travel_to_town;
  const openCaches = here === null ? [] : cachesNotEmptied(here);
  const doors = view === null ? [] : doorsHere(view);
  const openTraps = view === null ? [] : openTrapsHere(view);
  // Something new to act on opens the panel on a first visit. A door or a passage alone doesn't, because the party
  // usually walks in through the door the list would show (lead decision 8).
  const somethingToActOn =
    here !== null &&
    (stairs.length > 0 ||
      townExit ||
      openCaches.length > 0 ||
      here.pile !== null ||
      here.features.length > 0 ||
      here.roomTrap !== null ||
      openTraps.length > 0 ||
      doors.some((door) => door.trap !== null));

  // The open and fold rules run during render, as React recommends for state that follows a prop. Each change of
  // the party's square waits for its command's feed entry, which says whether the place is new to the party and who
  // sent the step.
  let nextOpen = open;
  let nextHeld = held;
  // In town the panel remembers the town as the last place, so the next dungeon square it sees is news: an arrival,
  // or a return to the square the party left (A-04), never a page load.
  if (here === null && revision !== null && seen?.place !== 'town') {
    setSeen({ place: 'town', cell: '' });
    if (pending !== null) setPending(null);
  }
  if (here !== null && place !== null && cell !== null && revision !== null) {
    if (seen === undefined) {
      // A page load, a reload, or a reconnect opens the panel when the place has text to read.
      nextOpen = hasBody && !lens;
      setSeen({ place, cell });
    } else {
      let waiting = pending;
      if (waiting !== null && (pendingEntry !== null || revision > waiting.revision)) {
        const entry = pendingEntry;
        if (waiting.newPlace) {
          const first =
            arrival !== null ||
            (entry?.arrival != null &&
              (entry.arrival.dungeon !== null ||
                entry.arrival.level !== null ||
                (entry.arrival.area_id !== null && entry.arrival.area_id === waiting.areaId)));
          setFresh(true);
          // A new place ends the tall state, so the panel never covers the map while the party walks on.
          setTall(false);
          if (first && (hasBody || somethingToActOn) && !lens) nextOpen = true;
          if (entry !== null) {
            const lines = locationLines(entry, ctxText);
            const firstRoom = entry.arrival?.area_id != null && entry.arrival.area_id === waiting.areaId;
            say(
              arrivalAnnouncement({
                arrivalLines: lines.arrival,
                roomLine: lines.room,
                places: entry.arrival?.dungeon != null || entry.arrival?.level != null ? places : [],
                roomText: firstRoom ? roomText : '',
              }),
            );
            // The sheet settles once, as the arrival comes in, and only onto a panel that opens with it.
            if (
              (entry.arrival?.dungeon != null || entry.arrival?.level != null) &&
              places.length > 0 &&
              nextOpen
            )
              setSettleAt(place);
          } else if (area !== null) {
            say(enteredText(area.id, here, ctxText));
          }
        } else if (entry !== null && me !== null && entry.user_id === me) {
          // The reader moved the party inside the place, so the reader has turned to the map, unless the reader
          // opened the panel and holds it open. Either way the panel returns to its normal height.
          if (!held) nextOpen = false;
          setTall(false);
        }
        waiting = null;
        setPending(null);
      }
      if (seen.place !== place || seen.cell !== cell) {
        setSeen({ place, cell });
        setPending({ revision, newPlace: seen.place !== place || (waiting?.newPlace ?? false), areaId });
      }
    }
  }
  // While the fight's summary is open, the panel folds to its title bar, because the summary already holds the pick
  // up and take rows (E-21). Expanding it stacks it above the summary. Afterwards it opens again if it was open.
  if (summaryOpen !== summaryWas) {
    setSummaryWas(summaryOpen);
    if (summaryOpen) {
      setOpenBeforeSummary(nextOpen);
      setHeldBeforeSummary(held);
      nextOpen = false;
    } else {
      nextOpen = openBeforeSummary;
      nextHeld = heldBeforeSummary;
    }
  }
  // On a compact stage the notice that only one person is left takes the top, so the panel folds to its title bar under
  // it, a held panel too. The reader can expand it again.
  const noticeNow = underNotice && isStageCompact(stageNow.width);
  if (noticeNow !== noticeWas) {
    setNoticeWas(noticeNow);
    if (noticeNow) {
      nextOpen = false;
      nextHeld = false;
    }
  }
  // A held panel is open whenever the reader can see it, so it is open on a page load anywhere, after town, and
  // after a fight. Only the fight's summary folds it, and the hold waits until the summary closes.
  if (nextHeld && !summaryOpen) nextOpen = true;
  if (nextHeld !== held) setHeld(nextHeld);
  if (nextOpen !== open) setOpen(nextOpen);
  // Folding ends the settle motion for good, so Expand, I, or a referee's own first open doesn't replay it.
  if (!nextOpen && settleAt !== null) setSettleAt(null);
  // Folding ends the tall state, and Expand opens the panel at its normal height.
  if (!nextOpen && tall) setTall(false);
  // On a compact stage the panel folds while the reader picks a square or a target, so the prompt and the map are
  // clear. The reader's own fold and the tall state stay as they were, and the panel returns to them when the pick
  // ends. Expand during the pick brings the panel back for that pick (lead ruling 98 keeps only the reader folding).
  const pickFolds = picking && isStageCompact(stageNow.width);
  if (!pickFolds && pickOpened) setPickOpened(false);
  const expanded = nextOpen && (!pickFolds || pickOpened);

  useEffect(() => {
    if (!fresh) return;
    const timer = setTimeout(() => setFresh(false), 1600);
    return () => clearTimeout(timer);
  }, [fresh]);
  useEffect(() => {
    if (!onStage || deferred === null) return;
    // The text goes in after the empty live region is in the page, so the screen reader hears it as news.
    const timer = setTimeout(() => {
      setAnnouncement(deferred);
      setDeferred(null);
    }, 0);
    return () => clearTimeout(timer);
  }, [onStage, deferred]);
  // A press on the map folds a panel that opened by itself: the reader has turned to the map. A held panel stays.
  // Off the stage, the map belongs to the fight. A press that picks a square while the pick has folded the panel
  // leaves the reader's own choice alone.
  useEffect(() => {
    if (!onStage || pickFolds || held) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof HTMLCanvasElement && target.getAttribute('aria-roledescription') === 'map')
        setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [onStage, pickFolds, held]);
  // `I` opens the panel and moves focus to its title, so a screen reader starts reading at the place.
  const openAndFocus = () => {
    setOpen(true);
    setHeld(true);
    setFocusTitle((n) => n + 1);
  };
  useEffect(() => {
    if (focusTitle === 0) return;
    // From the command palette, the palette returns focus to where it was as it closes, so the title takes focus
    // once no dialog is open.
    let frame = 0;
    const attempt = (tries: number) => {
      if (document.querySelector('[role="dialog"]') !== null && tries < 60) {
        frame = requestAnimationFrame(() => attempt(tries + 1));
        return;
      }
      titleRef.current?.focus();
    };
    attempt(0);
    return () => cancelAnimationFrame(frame);
  }, [focusTitle]);

  // "Show more" shows when the panel's content is taller than the normal panel: its border, header, text, and list,
  // without the row that holds the button, so the row can't make the button come and go. A move to a place whose
  // content fits ends the tall state, so a state nobody can see never covers the map later (lead ruling 88).
  useLayoutEffect(() => {
    const section = sectionRef.current;
    if (section === null) return;
    const measure = () => {
      const stage = section.offsetParent instanceof HTMLElement ? section.offsetParent.offsetParent : null;
      const measured =
        stage instanceof HTMLElement && stage.clientWidth > 0 && stage.clientHeight > 0
          ? { width: stage.clientWidth, height: stage.clientHeight }
          : null;
      setStageSize((now) => (sameStage(now, measured) ? now : measured));
      // Where the panel lies on the stage, for the camera and for the controls under a tall panel.
      if (stage instanceof HTMLElement && measured !== null) {
        const at = section.getBoundingClientRect();
        const from = stage.getBoundingClientRect();
        const next = {
          x: Math.round(at.left - from.left),
          y: Math.round(at.top - from.top),
          width: Math.round(at.width),
          height: Math.round(at.height),
        };
        setRect((now) =>
          now !== null &&
          now.x === next.x &&
          now.y === next.y &&
          now.width === next.width &&
          now.height === next.height
            ? now
            : next,
        );
      } else setRect(null);
      const body = bodyRef.current;
      const header = headerRef.current;
      const footer = footerRef.current;
      const content =
        section.offsetHeight -
        section.clientHeight +
        (header?.offsetHeight ?? 0) +
        (body?.scrollHeight ?? 0) +
        (footer?.offsetHeight ?? 0);
      const over = body !== null && content > sceneMaxHeight(measured ?? windowStage()) + 1;
      setFooterScrolls(footer !== null && footer.scrollHeight > footer.clientHeight + 1);
      setOverflow(over);
      // A panel that a pick has folded measures nothing, so it keeps the tall state it will return to.
      if (!over && expanded) setTall(false);
      setMore(body === null ? 'none' : moreEdge(body));
    };
    measure();
    // A size change measures on the next frame, so the state it sets can't resize an observed element inside the
    // observer's own callback, which the browser reports as a ResizeObserver loop.
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    window.addEventListener('resize', later);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later);
    if (observer !== null) {
      for (const element of [section, headerRef.current, textRef.current, footerRef.current]) {
        if (element) observer.observe(element);
      }
      const stage = section.offsetParent instanceof HTMLElement ? section.offsetParent.offsetParent : null;
      if (stage instanceof HTMLElement) observer.observe(stage);
    }
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', later);
      observer?.disconnect();
    };
  }, [expanded, place, hasBody, onStage]);
  // A new place's text starts at its top.
  useLayoutEffect(() => {
    bodyRef.current?.scrollTo?.({ top: 0 });
  }, [place]);

  // While the panel is open, the map keeps the party clear of it, puts the party's note under the party, and
  // takes the controls under a tall panel out of the tab order. It needs to know where the panel is.
  const setSceneRect = useMapFeedback((s) => s.setSceneRect);
  const caches = here?.caches ?? [];
  const passageCount = here?.transitions.filter((transition) => transition.kind === 'passage').length ?? 0;
  const rows =
    stairs.length +
    (townExit ? 1 : 0) +
    passageCount +
    caches.length +
    (here?.pile ? 1 : 0) +
    doors.length +
    openTraps.length +
    (here?.features.length ?? 0);
  // Nothing to read and nothing in the list leaves the header alone, with nothing to fold (S-08).
  const foldable = hasBody || rows > 0;
  const shown = onStage && expanded && foldable && here !== null && view !== null && ctx !== null;
  useEffect(() => {
    // A panel that is open but can't be measured reports no extent, which covers nothing.
    setSceneRect(shown ? { ...(rect ?? { x: 0, y: 0, width: 0, height: 0 }), tall } : null);
  }, [shown, rect, tall, setSceneRect]);
  useEffect(() => () => setSceneRect(null), [setSceneRect]);
  // Expand holds the panel open and Collapse ends the hold.
  const toggle = () => {
    if (pickFolds && !expanded) {
      setOpen(true);
      setHeld(true);
      setPickOpened(true);
    } else {
      setOpen(!expanded);
      setHeld(!expanded);
    }
  };

  if (!onStage || here === null || view === null || ctx === null) return null;
  const key = levelKey(here.dungeonId, here.levelNumber);
  const [x, y] = here.position;
  const take: TakeState = { legal: takeLegal, permission: takePermission };
  // The More menu offers something only for a treasure in reach.
  const menus = openCaches.filter((cache) => cache.inReach && cacheMoreEntries(ctx, cache).length > 0).length;
  const passages = here.transitions.filter(
    (transition): transition is typeof transition & { side: 'north' | 'east' | 'south' | 'west' } =>
      transition.kind === 'passage' &&
      (transition.side === 'north' ||
        transition.side === 'east' ||
        transition.side === 'south' ||
        transition.side === 'west'),
  );
  const roomTrap = here.roomTrap ? treasureTrapBadge(here.roomTrap) : null;
  // In a room the title is the room's name. Off every room it is the level's label, with the dungeon after it when
  // the party knows two dungeons (S-05).
  const title = area ? roomName(area.name) : qualifiedLevelLabel(names, here);
  // An emptied treasure and the room's trap don't count: the count is the cue that something here wants attention.
  const count =
    stairs.length +
    (townExit ? 1 : 0) +
    passages.length +
    openCaches.length +
    (here.pile ? 1 : 0) +
    doors.length +
    here.features.length;
  const quick = joinGroups(
    [
      ...(stairs.length > 0 && ctx.can('use_stairs')
        ? [
            {
              label: transitionAction(stairs[0] ?? { kind: 'stairs_down' }),
              icon: 'stairs' as const,
              onSelect: () => ctx.run({ command_type: 'use_stairs' }),
            },
          ]
        : []),
      ...townEntries(ctx),
    ],
    ctx.can('move_party')
      ? passages.map((passage) => ({
          label: `Go through the ${directionLabel(passage.side).toLowerCase()} passage`,
          icon: 'arrow-right' as const,
          onSelect: () => void moveParty(passage.side),
        }))
      : [],
    treasureEntries(ctx),
    featureUseEntries(ctx),
    doors.flatMap((door) => {
      const entries = doorEntries(
        ctx,
        door.direction,
        door,
        doorLore[doorLoreKey(key, x, y, door.direction)],
      );
      const items = entries.slice(1);
      return items.some((entry) => entry.type !== 'label')
        ? [
            {
              type: 'submenu' as const,
              label: `Door to the ${directionLabel(door.direction).toLowerCase()}`,
              icon: door.open ? ('door-open' as const) : ('door' as const),
              items,
            },
          ]
        : [];
    }),
  );
  const scrolls = more !== 'none';

  return (
    <section
      ref={sectionRef}
      className={cx(styles.scene, fresh && styles.sceneFresh)}
      aria-label="Scene panel"
      data-tall={tall ? 'true' : undefined}
      data-settled={settled ? 'true' : undefined}
      data-compact={isStageCompact(stageNow.width) ? 'true' : undefined}
      style={
        {
          '--scene-stage-width': `${stageNow.width}px`,
          '--scene-stage-height': `${stageNow.height}px`,
          '--scene-max-height': `${sceneMaxHeight(stageNow)}px`,
        } as CSSProperties
      }
    >
      <SceneShortcut run={openAndFocus} />
      <header ref={headerRef} className={cx(styles.sceneHeader, !foldable && styles.sceneHeaderAlone)}>
        <Icon name={area ? 'map' : 'footprints'} size={16} className={styles.sceneHeaderIcon} />
        <div className={styles.sceneTitleGroup}>
          <h2 ref={titleRef} id={titleId} className={styles.sceneTitle} tabIndex={-1} data-scene-title="">
            {title}
          </h2>
          {roomTrap && (
            <Badge tone={roomTrap.tone} icon={roomTrap.icon} className={styles.sceneTitleBadge}>
              {roomTrap.label}
            </Badge>
          )}
        </div>
        {!expanded && quick.length > 0 && (
          <DropdownMenu
            align="end"
            items={quick}
            trigger={
              <Button
                size="sm"
                variant="secondary"
                icon="more"
                tooltip="Choose an action for something here"
                aria-label={thingsHere(count)}
              >
                {/* On a phone the button shows the number alone, so the room's name keeps the space. */}
                <span aria-hidden="true">
                  {count}
                  <span className={styles.sceneCountWords}>
                    {count === 1 ? ' thing here' : ' things here'}
                  </span>
                </span>
              </Button>
            }
          />
        )}
        {!expanded && quick.length === 0 && count > 0 && (
          <span className={styles.sceneMeta}>{thingsHere(count)}</span>
        )}
        {foldable && (
          <IconButton
            icon={expanded ? 'minimize' : 'maximize'}
            label={expanded ? 'Collapse' : 'Expand'}
            size="sm"
            aria-expanded={expanded}
            aria-controls={contentId}
            onClick={toggle}
          />
        )}
      </header>
      <StageLiveRegion className={styles.srOnly}>{announcement}</StageLiveRegion>
      {expanded && foldable && (
        <div id={contentId} className={styles.sceneContent}>
          {hasBody && (
            <div
              ref={bodyRef}
              id={bodyId}
              className={styles.sceneBody}
              data-more={more}
              tabIndex={scrolls ? 0 : undefined}
              aria-labelledby={scrolls ? titleId : undefined}
              onScroll={(event) => setMore(moreEdge(event.currentTarget))}
            >
              <div ref={textRef} className={styles.sceneText} onAnimationEnd={() => setSettleAt(null)}>
                <ArrivalSheet
                  places={places}
                  form="card"
                  headingLevel={3}
                  showSingleHeading={showSingleHeading}
                  className={settleAt === place ? styles.sceneSettle : undefined}
                />
                {hasRoomText && (
                  <Parchment variant="note" className={styles.sceneParchment}>
                    <Prose text={roomText} variant="card" />
                  </Parchment>
                )}
              </div>
            </div>
          )}
          {(overflow || tall) && (
            <div className={cx(styles.sceneMore, rows === 0 && styles.sceneMoreLast)}>
              <Button
                variant="ghost"
                size="sm"
                icon={tall ? 'chevron-up' : 'chevron-down'}
                aria-expanded={tall}
                aria-controls={bodyId}
                onClick={() => setTall((value) => !value)}
              >
                {tall ? 'Show less' : 'Show more'}
              </Button>
            </div>
          )}
          {rows > 0 && (
            <div
              ref={footerRef}
              className={cx(styles.sceneFooter, !hasBody && styles.sceneFooterAlone)}
              tabIndex={footerScrolls ? 0 : undefined}
              aria-labelledby={footerScrolls ? titleId : undefined}
            >
              <ul className={styles.sceneList} aria-label="Things here">
                {stairs.map((transition) => (
                  <Row
                    key={`${transition.kind}-${transition.position.join(',')}`}
                    icon={transition.kind === 'stairs_up' ? 'arrow-up' : 'stairs'}
                    action={
                      ctx.can('use_stairs') ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => ctx.run({ command_type: 'use_stairs' })}
                        >
                          {transitionAction(transition)}
                        </Button>
                      ) : undefined
                    }
                  >
                    {transitionDescription(transition)}
                  </Row>
                ))}
                {townExit && (
                  <Row
                    icon="town"
                    action={
                      ctx.can('travel_to_town') ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => ctx.run({ command_type: 'travel_to_town' })}
                        >
                          Return to town
                        </Button>
                      ) : undefined
                    }
                  >
                    The way back to town is here.
                  </Row>
                )}
                {passages.map((passage) => (
                  <Row
                    key={`passage-${passage.side}`}
                    icon="arrow-right"
                    action={
                      ctx.can('move_party') ? (
                        <Button size="sm" variant="secondary" onClick={() => void moveParty(passage.side)}>
                          Go through
                        </Button>
                      ) : undefined
                    }
                  >
                    {`A passage leads through the ${directionLabel(passage.side).toLowerCase()} wall.`}
                  </Row>
                ))}
                {caches.map((cache) => (
                  <TreasureRow
                    key={cache.id}
                    cache={cache}
                    list={caches}
                    menus={menus}
                    here={here}
                    take={take}
                    ctx={ctx}
                  />
                ))}
                {here.pile && <PileRow here={here} take={take} ctx={ctx} />}
                {doors.map((door) => {
                  const name = directionLabel(door.direction).toLowerCase();
                  const entries = doorEntries(
                    ctx,
                    door.direction,
                    door,
                    doorLore[doorLoreKey(key, x, y, door.direction)],
                  );
                  const known = entries.length > 1 && entries[1]?.type === 'label' ? entries[1].label : null;
                  // The header's badge shows the room's trap, so the door's row shows the same state only once.
                  const trap =
                    door.trap !== null && door.trap !== here.roomTrap ? treasureTrapBadge(door.trap) : null;
                  return (
                    <Row
                      key={door.direction}
                      icon={door.open ? 'door-open' : 'door'}
                      action={
                        <Actions entries={entries.filter((entry) => entry.type !== 'label')} label="Door" />
                      }
                    >
                      <span className={styles.sceneLine}>
                        <span>
                          A door to the {name} is{' '}
                          {door.open
                            ? door.wedged
                              ? 'wedged open'
                              : 'open'
                            : door.wedged
                              ? 'wedged shut'
                              : 'closed'}
                          .
                        </span>
                        {door.held && <Badge tone="magic">Held</Badge>}
                        {door.wizardLocked && <Badge tone="magic">Wizard locked</Badge>}
                        {trap && (
                          <Badge tone={trap.tone} icon={trap.icon}>
                            {trap.label}
                          </Badge>
                        )}
                      </span>
                      {known && <span className={styles.sceneSub}>{known}</span>}
                    </Row>
                  );
                })}
                {openTraps.map((side) => {
                  // The header's badge shows the room's trap, so the row shows the same state only once.
                  const trap = side.trap !== here.roomTrap ? treasureTrapBadge(side.trap) : null;
                  return (
                    <Row key={`trap-${side.direction}`} icon="trap">
                      <span className={styles.sceneLine}>
                        <span>
                          A trap lies beyond the {directionLabel(side.direction).toLowerCase()} side.
                        </span>
                        {trap && (
                          <Badge tone={trap.tone} icon={trap.icon}>
                            {trap.label}
                          </Badge>
                        )}
                      </span>
                    </Row>
                  );
                })}
                {here.features.map((feature) => (
                  <FeatureRow key={feature.id} feature={feature} here={here} ctx={ctx} />
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
