import type { GameEntry, GameEvent } from '@bxvtt/shared/protocol';
import {
  commandInfo,
  describeEvent,
  directionLabel,
  extendContextWithEntryNames,
  roomName,
  type TextContext,
} from '@bxvtt/shared/text';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  arrivalPlaces,
  calmGroups,
  placeKey,
  scopedStorage,
  useAction,
  useArrival,
  useCombatStage,
  useGameEntryAt,
  useHere,
  useMapBus,
  useNoReferee,
  usePlaceNews,
  usePlayerTextContext,
  usePlayerView,
  useRefereeLens,
  useRevision,
  useShortcut,
  useTableId,
  useTableStore,
  useTableUser,
  type ArrivalSheetPlace,
  type Here,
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
  fadesClass,
  moreEdge,
  useMoreEdge,
  type MoreEdge,
  usePageFits,
} from '@/ui';
import { doorEntries, joinGroups, transitionAction, townEntries, treasureEntries } from './actions';
import { useMapFeedback, type SceneRect } from './feedback';
import { useActionContext, useDungeonNames, useSessionDoors } from './hooks';
import { playerLevelNames, qualifiedLevelLabel } from './levelNames';
import { doorLoreKey } from './levels';
import { levelKey } from '@/map';
import { isStageCompact, sameStage, sceneMaxHeight, windowStage, type StageSize } from './sceneSize';
import { useMoveParty } from './useMoveParty';
import { thingUseEntries } from './uses';
import { ALL_ROWS, FOLDED_LINES, MORE_HEIGHT, fitRows, sameRows, showRows, type RowFit } from './columnFit';
import { FoldedThings, treasureTrapBadge, useThings } from './SceneThings';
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
 * sent inside the same place or on a press on the map, except a first tap on a phone that shows the way. Nothing folds it on a timer, and another member's step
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
  docked = false,
}: {
  onStage?: boolean;
  underNotice?: boolean;
  /**
   * Whether the page column shows the room, so the panel draws nothing over the map. It goes on following the party
   * and announcing each new place.
   */
  docked?: boolean;
}) {
  const here = useHere();
  const view = usePlayerView();
  const ctx = useActionContext();
  const moveParty = useMoveParty();
  // The announcement names places as the players know them, like everything else on the panel (ruling 94).
  const ctxText = usePlayerTextContext();
  const doorLore = useSessionDoors();
  const lens = useRefereeLens();
  const noReferee = useNoReferee();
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
  // A thing whose trap moves the party has its answer on the line beside the actions, which a screen reader hears before
  // the new place. The game can arrive ahead of that answer.
  const working = useTableStore((s) => s.pendingCommand === 'use_feature');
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
  const [fit, setFit] = useState<RowFit>(ALL_ROWS);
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
  const contentRef = useRef<HTMLDivElement>(null);
  useMoreEdge(contentRef);
  const listRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const contentId = useId();
  const bodyId = useId();

  // Beside the page column the panel only speaks, and it is measured afresh when a narrower window draws it.
  const drawn = onStage && !docked;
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
  const things = useThings();
  const changed = usePlaceNews((s) => s.news?.text === true && s.news.place === place);
  const stairs = things?.stairs ?? [];
  const atExit = things !== null && things.exit !== null;
  const openCaches = things?.openCaches ?? [];
  const doors = things?.doors ?? [];
  const openTraps = things?.openTraps ?? [];
  // Something new to act on opens the panel on a first visit. A door or a passage alone doesn't, because the party
  // usually walks in through the door the list would show (lead decision 8).
  const somethingToActOn =
    here !== null &&
    (stairs.length > 0 ||
      atExit ||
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
    if (!onStage || deferred === null || working) return;
    // The text goes in after the empty live region is in the page, so the screen reader hears it as news.
    const timer = setTimeout(() => {
      setAnnouncement(deferred);
      setDeferred(null);
    }, 0);
    return () => clearTimeout(timer);
  }, [onStage, deferred, working]);
  // A press on the map folds a panel that opened by itself: the reader has turned to the map. A held panel stays.
  // Off the stage, the map belongs to the fight. A press that picks a square while the pick has folded the panel
  // leaves the reader's own choice alone. Where a walk takes two taps, the panel waits for the end of the press and stays
  // when the map asks for it, because folding moves the map, and the second tap has to find the square of the first.
  const tapsTwice = !usePageFits();
  useEffect(() => {
    if (!drawn || pickFolds || held) return;
    let onMap = false;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      onMap = target instanceof HTMLCanvasElement && target.getAttribute('aria-roledescription') === 'map';
      if (!onMap) return;
      if (tapsTwice) useMapFeedback.getState().holdMap(false);
      else setOpen(false);
    };
    // The map has answered the tap by the time the event reaches the document.
    const onPointerUp = () => {
      if (onMap && tapsTwice && !useMapFeedback.getState().mapHeld) setOpen(false);
      onMap = false;
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointerup', onPointerUp);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('pointerup', onPointerUp);
    };
  }, [drawn, pickFolds, held, tapsTwice]);
  // `I` opens the panel and moves focus to its title, so a screen reader starts reading at the place.
  const openAndFocus = () => {
    setOpen(true);
    setHeld(true);
    setFocusTitle((n) => n + 1);
  };
  // `Shift` `G` asks for the panel's buttons, which a folded panel doesn't have.
  useEffect(() => {
    if (!drawn) return;
    return useMapFeedback.subscribe((now, before) => {
      if (now.sceneAsked === before.sceneAsked) return;
      setOpen(true);
      setHeld(true);
      // The treasure can be in a row that doesn't fit.
      if (listRef.current?.querySelector('[data-past] [data-treasure-act]')) setTall(true);
    });
  }, [drawn]);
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
      const list = listRef.current;
      const frame = section.offsetHeight - section.clientHeight + (header?.offsetHeight ?? 0);
      const text = body?.scrollHeight ?? 0;
      // The list as it is with every row, and the padding and the line around it.
      const rowsHeight = (list?.firstElementChild as HTMLElement | null | undefined)?.offsetHeight ?? 0;
      const footerStyle = footer === null ? null : getComputedStyle(footer);
      const around =
        footerStyle === null
          ? 0
          : [footerStyle.paddingTop, footerStyle.paddingBottom, footerStyle.borderTopWidth].reduce(
              (sum, value) => sum + (Number.parseFloat(value) || 0),
              0,
            );
      const most = sceneMaxHeight(measured ?? windowStage());
      const over = frame + text + rowsHeight + around > most + 1;
      // The list has the height under the text's first lines, in whole rows. The panel's one Show more is under the list
      // when a row is left out, and otherwise under the text.
      if (list !== null) {
        const line = textRef.current?.querySelector<HTMLElement>('[data-voice]') ?? null;
        const least =
          body === null || line === null
            ? 0
            : Math.min(
                text,
                line.getBoundingClientRect().top -
                  body.getBoundingClientRect().top +
                  body.scrollTop +
                  FOLDED_LINES * (Number.parseFloat(getComputedStyle(line).lineHeight) || 0),
              );
        // While the panel is tall the fit stays, so the button that the reader pressed stays where it is.
        const next =
          tall || !over ? showRows(list) : fitRows(list, most - frame - around - least - MORE_HEIGHT, 0);
        setFit((was) => (tall || sameRows(was, next) ? was : next));
      }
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
      for (const element of [
        section,
        headerRef.current,
        textRef.current,
        footerRef.current,
        listRef.current?.firstElementChild,
      ]) {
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
  }, [expanded, place, hasBody, drawn, tall]);
  // A new place's text starts at its top.
  useLayoutEffect(() => {
    bodyRef.current?.scrollTo?.({ top: 0 });
  }, [place]);

  // While the panel is open, the map keeps the party clear of it, puts the party's note under the party, and
  // takes the controls under a tall panel out of the tab order. It needs to know where the panel is.
  const setSceneRect = useMapFeedback((s) => s.setSceneRect);
  const rows = things?.rows ?? 0;
  // Nothing to read and nothing in the list leaves the header alone, with nothing to fold (S-08).
  const foldable = hasBody || rows > 0;
  const shown = drawn && expanded && foldable && things !== null;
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

  if (!onStage || here === null || things === null || ctx === null) return null;
  if (docked) return <StageLiveRegion className={styles.srOnly}>{announcement}</StageLiveRegion>;
  const key = levelKey(here.dungeonId, here.levelNumber);
  const [x, y] = here.position;
  const { passages } = things;
  const roomTrap = here.roomTrap ? treasureTrapBadge(here.roomTrap) : null;
  // In a room the title is the room's name. Off every room it is the level's label, with the dungeon after it when
  // the party knows two dungeons (S-05).
  const title = area ? roomName(area.name) : qualifiedLevelLabel(names, here);
  const count = things.count;
  const quick = joinGroups(
    calmGroups(area).length > 0 && ctx.can('approach')
      ? [
          {
            label: commandInfo('approach').button,
            icon: 'users' as const,
            onSelect: () => ctx.run({ command_type: 'approach' }),
          },
        ]
      : [],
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
    thingUseEntries(ctx),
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
  const listCut = fit.rows !== null;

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
        {changed && (
          <Badge tone="accent" className={styles.sceneTitleBadge}>
            Changed
          </Badge>
        )}
        {!expanded && quick.length > 0 && (
          <DropdownMenu
            align="end"
            items={quick}
            trigger={
              <Button size="sm" variant="secondary" icon="more" aria-label={thingsHere(count)}>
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
        <div ref={contentRef} id={contentId} className={cx(styles.sceneContent, fadesClass)}>
          {hasBody && (
            <div
              ref={bodyRef}
              id={bodyId}
              className={cx(styles.sceneBody, fadesClass)}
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
                  named={!noReferee}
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
          {(overflow || tall) && !listCut && (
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
            <div ref={footerRef} className={cx(styles.sceneFooter, !hasBody && styles.sceneFooterAlone)}>
              <FoldedThings
                ref={listRef}
                things={things}
                fit={fit}
                open={tall && listCut}
                onOpenChange={setTall}
              />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
