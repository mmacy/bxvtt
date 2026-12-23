import { encounterAudience, roomName } from '@bxvtt/shared/text';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  TOWN_PLACE,
  placeKey,
  setPageCollapsed,
  useAction,
  useGameMode,
  usePlaceNews,
  usePlayerTextContext,
  usePlayerView,
  useShortcut,
  useShownMode,
} from '@/app';
import { Badge, PageFoldButton, Parchment, Prose, StageLiveRegion, useScrolls } from '@/ui';
import { useDungeonNames } from './hooks';
import { playerLevelNames, qualifiedLevelLabel } from './levelNames';
import { ThingsList, treasureTrapBadge, useThings } from './SceneThings';
import styles from './explore.module.css';

/** The place the party is in, as the head of the page column and the announcements name it. */
interface PlaceNow {
  /** The key the marks for changed text use. */
  key: string;
  name: string;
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
    return { key: TOWN_PLACE, name: view.town_name, text: view.town_description };
  if (things === null) return null;
  const { here } = things;
  return {
    key: placeKey(here.dungeonId, here.levelNumber, here.area?.id ?? null),
    name: here.area ? roomName(here.area.name) : qualifiedLevelLabel(names, here),
    text: here.area?.description ?? '',
  };
}

/**
 * Says that the text of the place, or of a thing in it, reads differently from the last time. The stage mounts it once,
 * so it speaks with the page column folded and on a phone too.
 */
export function PlaceNewsAnnouncer() {
  const place = usePlaceNow();
  const news = usePlaceNews((s) => s.news);
  let text = '';
  if (place !== null && news !== null && news.place === place.key) {
    text = [
      ...(news.text || news.changed.length > 0 ? [`The text of ${place.name} changed.`] : []),
      ...(news.added.length > 0 ? [`Something new is in ${place.name}.`] : []),
    ].join(' ');
  }
  return <StageLiveRegion className={styles.srOnly}>{text}</StageLiveRegion>;
}

/** `I` and the palette's entry for the room, which show the page column and move focus to the room's name. */
function RoomShortcut({ run }: { run: () => void }) {
  useShortcut({
    id: 'explore.scene',
    keys: 'i',
    label: 'Expand the room and story',
    group: 'Panels',
    run,
  });
  useAction({
    id: 'explore.scene',
    label: 'Expand the room and story',
    group: 'Panels',
    icon: 'map',
    shortcut: 'i',
    run,
  });
  return null;
}

/**
 * The room at the top of the page column, in every mode: its name, its text on paper, and the things here with a button
 * for each act. In town it has the town's name and text. During an encounter the things stay, with their buttons off,
 * and in a battle the text folds to three lines. The texts of a dungeon and a level are in the story.
 *
 * The scene panel in the stage goes on announcing each new place, so this block has no live region of its own.
 */
export function RoomBlock() {
  const place = usePlaceNow();
  const things = useThings();
  const mode = useShownMode();
  const now = useGameMode();
  const text = usePlayerTextContext();
  const news = usePlaceNews((s) => s.news);
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const scrolls = useScrolls(body);
  const [focusTitle, setFocusTitle] = useState(0);
  const key = place?.key ?? null;
  // A new place's text starts at its top.
  useEffect(() => {
    body.current?.scrollTo?.({ top: 0 });
  }, [key]);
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
      title.current?.focus();
    };
    attempt(0);
    return () => cancelAnimationFrame(frame);
  }, [focusTitle]);
  if (place === null) return null;
  const marks = news !== null && news.place === place.key ? news : null;
  const roomTrap = things?.here.roomTrap ? treasureTrapBadge(things.here.roomTrap) : null;
  const met = encounterAudience(text);
  const blocked =
    mode === 'encounter' || mode === 'battle' || mode === 'tactical'
      ? `You can't do this while ${met.text} ${met.plural ? 'are' : 'is'} here.`
      : null;
  const fighting = mode === 'battle' || mode === 'tactical';
  // The view is ahead of a round that still plays, so what a fight left behind waits for the fight's end on screen.
  const listed = things !== null && things.rows > 0 && !(fighting && now !== mode);
  const hasText = place.text.trim() !== '';
  return (
    <section className={styles.room} aria-labelledby={titleId} data-room="">
      <RoomShortcut
        run={() => {
          setPageCollapsed(false);
          setFocusTitle((n) => n + 1);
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
      {(hasText || listed) && (
        <div
          ref={body}
          className={styles.roomBody}
          tabIndex={scrolls ? 0 : undefined}
          role={scrolls ? 'group' : undefined}
          aria-labelledby={scrolls ? titleId : undefined}
        >
          {hasText && (
            <Parchment variant="note">
              {/* Other text, or another place, starts folded or open again as the mode has it. */}
              <Prose
                key={`${place.key} ${place.text}`}
                text={place.text}
                variant="card"
                {...(fighting && marks?.text !== true ? { clampLines: 3 } : {})}
              />
            </Parchment>
          )}
          {listed && <ThingsList things={things} blocked={blocked} />}
        </div>
      )}
    </section>
  );
}
