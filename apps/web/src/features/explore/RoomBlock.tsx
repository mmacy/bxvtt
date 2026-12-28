import { areaPlace, capitalizeFirst, encounterAudience, placeInSentence, roomName } from '@bxvtt/shared/text';
import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react';
import {
  TOWN_PLACE,
  placeKey,
  setPageCollapsed,
  useAction,
  useBoardBehind,
  useGame,
  useGameMode,
  usePlaceNews,
  usePlayerTextContext,
  usePlayerView,
  useRevision,
  useShortcut,
  useShownGame,
  useShownMode,
} from '@/app';
import {
  Badge,
  cx,
  fadesClass,
  PageFoldButton,
  Parchment,
  Prose,
  StageLiveRegion,
  useMoreEdge,
  useScrolls,
} from '@/ui';
import { townText } from '@/features/town/services';
import { HexBlock } from '@/features/travel/HexBlock';
import { useDungeonNames } from './hooks';
import { playerLevelNames, qualifiedLevelLabel } from './levelNames';
import { TownPeople } from './TownPeople';
import { ALL_ROWS, FOLDED_LINES, useColumnFit } from './columnFit';
import { useMapFeedback } from './feedback';
import { FoldedThings, treasureTrapBadge, useThings, type Things } from './SceneThings';
import styles from './explore.module.css';

/** The place the party is in, as the head of the page column and the announcements name it. */
interface PlaceNow {
  /** The key the marks for changed text use. */
  key: string;
  name: string;
  /** The name inside a sentence, such as "the guardroom". */
  inSentence: string;
  text: string;
}

/** The room, the level outside every room, or the town that the party is in, or `null` before the game loads. */
function usePlaceNow(): PlaceNow | null {
  const view = usePlayerView();
  const things = useThings();
  const listed = useDungeonNames();
  // The page names where the party is, which the party has reached, so its names come from the player view.
  const names = useMemo(
    () => playerLevelNames(view ?? { explored: [], dungeons: [] }, listed),
    [view, listed],
  );
  if (view === null) return null;
  if (view.location.kind === 'town')
    return {
      key: TOWN_PLACE,
      name: view.town_name,
      inSentence: view.town_name,
      text: townText(view.town_description, view.town_services),
    };
  if (view.location.kind !== 'dungeon' || things === null) return null;
  const { here } = things;
  const level = qualifiedLevelLabel(names, here);
  return {
    key: placeKey(here.dungeonId, here.levelNumber, here.area?.id ?? null),
    name: here.area ? roomName(here.area.name) : level,
    inSentence: here.area ? areaPlace(here.area.name) : placeInSentence(level),
    text: here.area?.description ?? '',
  };
}

/**
 * Whether the screen still plays a fight that is over. The view is ahead of what the reader sees then: goods lie on the
 * floor, a text may have changed, or the party has fled to another place, and each would give the end away.
 */
function useFightPlaysOut(): boolean {
  const shown = useShownMode();
  const now = useGameMode();
  // A chase can also take the party straight to other creatures, and the mode is then the same.
  const chase = useBoardBehind() && shown === 'encounter';
  return chase || ((shown === 'battle' || shown === 'tactical') && now !== shown);
}

/**
 * Says that the text of the place, or of a thing in it, reads differently from the last time. The stage mounts it once,
 * so it speaks with the page column folded and on a phone too. What a fight's end changed waits until the end has played.
 */
export function PlaceNewsAnnouncer() {
  const place = usePlaceNow();
  const news = usePlaceNews((s) => s.news);
  const playsOut = useFightPlaysOut();
  const [said, setSaid] = useState('');
  let text = '';
  if (place !== null && news !== null && news.place === place.key) {
    const named = place.inSentence;
    text = [
      ...(news.text || news.groups || news.changed.length > 0 ? [`${capitalizeFirst(named)} changed.`] : []),
      ...(news.added.length > 0 || news.uses.length > 0 ? [`New in ${named}.`] : []),
    ].join(' ');
  }
  if (!playsOut && text !== said) setSaid(text);
  return <StageLiveRegion className={styles.srOnly}>{playsOut ? said : text}</StageLiveRegion>;
}

/** `I` and the palette's entry for the place, which show the page column and move focus to the place's name. */
export function RoomShortcut({ run, label = 'Room and story' }: { run: () => void; label?: string }) {
  useShortcut({
    id: 'explore.scene',
    keys: 'i',
    label,
    group: 'Panels',
    run,
  });
  useAction({
    id: 'explore.scene',
    label,
    group: 'Panels',
    icon: 'map',
    shortcut: 'i',
    run,
  });
  return null;
}

/**
 * Moves focus to a heading each time it is asked. From the command palette, the palette returns focus to where it was as
 * it closes, so the heading takes focus once no dialog is open.
 *
 * @returns Asks for the focus.
 */
export function useFocusOnAsk(title: RefObject<HTMLElement | null>): () => void {
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    if (asked === 0) return;
    let frame = 0;
    const attempt = (tries: number) => {
      if (document.querySelector('[role="dialog"]') !== null && tries < 60) {
        frame = requestAnimationFrame(() => attempt(tries + 1));
        return;
      }
      title.current?.focus();
    };
    attempt(0);
    return () => cancelAnimationFrame(frame);
  }, [asked, title]);
  return () => setAsked((n) => n + 1);
}

/** The place at the top of the page column: the party's hex while it's on the map of the country, and else its room or town. */
export function PlaceBlock() {
  const { view } = useShownGame();
  return view?.location.kind === 'wilderness' && view.travel != null ? <HexBlock /> : <RoomBlock />;
}

/**
 * The room at the top of the page column, in every mode: its name, its text on paper, and the things here with a button
 * for each act. In town it has the town's name and text, and the people and places there. During an encounter the things
 * stay, with their buttons off except for what the party can do beside calm creatures. The text folds to three lines in a
 * battle, and to two where the things don't all fit under the whole of it. Rows that still don't fit are behind
 * **Show more**, and opening the text or the list lets the whole column scroll. The texts of a
 * dungeon and a level are in the story. While the last round of a fight plays, the block stays as it was before that
 * round.
 *
 * The scene panel in the stage goes on announcing each new place, so this block has no live region of its own.
 */
export function RoomBlock() {
  const placeNow = usePlaceNow();
  const thingsNow = useThings();
  const revision = useRevision();
  const session = useGame()?.session_id ?? null;
  const playsOut = useFightPlaysOut();
  const [kept, setKept] = useState<{
    session: string | null;
    revision: number | null;
    place: PlaceNow | null;
    things: Things | null;
  }>({ session, revision, place: placeNow, things: thingsNow });
  if (!playsOut && (kept.revision !== revision || kept.session !== session))
    setKept({ session, revision, place: placeNow, things: thingsNow });
  const place = playsOut ? kept.place : placeNow;
  const things = playsOut ? kept.things : thingsNow;
  const mode = useShownMode();
  const text = usePlayerTextContext();
  const news = usePlaceNews((s) => s.news);
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const scrolls = useScrolls(body);
  useMoreEdge(body);
  const paper = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const block = useRef<HTMLElement>(null);
  // Another place or text, and the start and the end of an encounter, show everything folded again.
  const openKey = place === null ? '' : `${place.key} ${mode === 'encounter'} ${place.text}`;
  const [opened, setOpened] = useState({ key: openKey, text: false, things: false });
  const open = opened.key === openKey ? opened : { key: openKey, text: false, things: false };
  const fit = useColumnFit({ block, body, paper, list }, open.text || open.things);
  // `Shift` `G` asks for a treasure's button, which can be in a row that doesn't show.
  useEffect(
    () =>
      useMapFeedback.subscribe((now, before) => {
        if (
          now.sceneAsked !== before.sceneAsked &&
          list.current?.querySelector('[data-past] [data-treasure-act]')
        )
          setOpened((was) => ({ key: openKey, text: was.key === openKey && was.text, things: true }));
      }),
    [openKey],
  );
  const focusTitle = useFocusOnAsk(title);
  const key = place?.key ?? null;
  // A new place's text starts at its top.
  useEffect(() => {
    body.current?.scrollTo?.({ top: 0 });
  }, [key]);
  if (place === null) return null;
  const marks = !playsOut && news !== null && news.place === place.key ? news : null;
  const roomTrap = things?.here.roomTrap ? treasureTrapBadge(things.here.roomTrap) : null;
  const met = encounterAudience(text);
  const blocked =
    mode === 'encounter' || mode === 'battle' || mode === 'tactical'
      ? `${capitalizeFirst(met.text)} ${met.plural ? 'are' : 'is'} here.`
      : null;
  const fighting = mode === 'battle' || mode === 'tactical';
  const listed = things !== null && things.rows > 0;
  const folds = (fighting && marks?.text !== true) || (listed && fit.folds);
  const inTown = place.key === TOWN_PLACE;
  const hasText = place.text.trim() !== '';
  return (
    <section
      ref={block}
      className={styles.room}
      aria-labelledby={titleId}
      data-room=""
      data-lists={listed ? '' : undefined}
      data-opened={open.text || open.things ? '' : undefined}
    >
      <RoomShortcut
        run={() => {
          setPageCollapsed(false);
          focusTitle();
        }}
      />
      <header className={styles.roomHeader}>
        <h2 ref={title} id={titleId} className={styles.roomTitle} tabIndex={-1} data-scene-title="">
          {place.name}
        </h2>
        {roomTrap && (
          <Badge tone={roomTrap.tone} icon={roomTrap.icon} className={styles.sceneTitleBadge}>
            {roomTrap.label}
          </Badge>
        )}
        {marks?.text === true && (
          <Badge tone="accent" className={styles.sceneTitleBadge}>
            Changed
          </Badge>
        )}
        <PageFoldButton className={styles.roomFold} />
      </header>
      {(hasText || listed || inTown) && (
        <div
          ref={body}
          className={cx(styles.roomBody, fadesClass)}
          tabIndex={scrolls ? 0 : undefined}
          role={scrolls ? 'group' : undefined}
          aria-labelledby={scrolls ? titleId : undefined}
        >
          {hasText && (
            <Parchment ref={paper} variant="note" className={styles.roomPaper}>
              {/* Other text, or another place, starts folded or open again as the mode has it. */}
              <Prose
                key={`${place.key} ${place.text}`}
                text={place.text}
                variant="card"
                expanded={open.text}
                onExpandedChange={(text) => setOpened({ ...open, text })}
                {...(folds ? { clampLines: fighting ? 3 : FOLDED_LINES } : {})}
              />
            </Parchment>
          )}
          {inTown && <TownPeople />}
          {listed && (
            <FoldedThings
              ref={list}
              things={things}
              blocked={blocked}
              fit={!open.things && (open.text || fit.besideOpen) ? ALL_ROWS : fit.rows}
              open={open.things}
              onOpenChange={(next) => setOpened({ ...open, things: next })}
            />
          )}
        </div>
      )}
    </section>
  );
}
