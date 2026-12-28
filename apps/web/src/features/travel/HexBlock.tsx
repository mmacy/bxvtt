import { useEffect, useId, useRef, useState } from 'react';
import { setPageCollapsed, useShortcut, useShownMode } from '@/app';
import { useHexDescription } from '@/features/referee/wilderness/RefereeMap';
import { FOLDED_LINES, useColumnFit } from '@/features/explore/columnFit';
import { RoomShortcut, useFocusOnAsk } from '@/features/explore/RoomBlock';
import { thingsHere } from '@/features/explore/ScenePanel';
import explore from '@/features/explore/explore.module.css';
import { useRestCardShown, useRestUi } from '@/features/rest';
import { cx, fadesClass, Icon, PageFoldButton, Parchment, Prose, useMoreEdge, useScrolls } from '@/ui';
import { HexEyebrow, HexHeading, HexThings, TerrainButton } from './HexThings';
import { hexEyebrow, hexName, hexPlace } from './place';
import styles from './travel.module.css';

/**
 * The party's hex at the top of the page column, in every mode while the party is on the map of the country, as the room is
 * in a dungeon: its name, the author's text, what is here with an act for each, and the landmarks in sight. During an
 * encounter the acts are off. While a round plays, the block stays as it was before that round.
 */
export function HexBlock() {
  const view = useHexDescription();
  const mode = useShownMode();
  const place = hexPlace(view);
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const block = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const rest = useRef<HTMLDivElement>(null);
  const scrolls = useScrolls(body);
  useMoreEdge(body);
  const focusTitle = useFocusOnAsk(title);
  // Another hex or text, and the start and the end of an encounter, show the text folded again.
  const openKey = place === null ? '' : `${place.at} ${mode === 'encounter'} ${place.text}`;
  const [opened, setOpened] = useState<string | null>(null);
  const open = opened === openKey;
  const fit = useColumnFit({ block, body, paper, list, rest }, open);
  const at = place?.at;
  useEffect(() => {
    body.current?.scrollTo?.({ top: 0 });
  }, [at]);
  if (place === null) return null;
  const hasText = place.text.trim() !== '';
  const fighting = mode === 'battle' || mode === 'tactical';
  return (
    <section
      ref={block}
      className={explore.room}
      aria-labelledby={titleId}
      data-room=""
      data-hex-block=""
      data-lists=""
      data-opened={open ? '' : undefined}
    >
      <RoomShortcut
        label="Current hex"
        run={() => {
          setPageCollapsed(false);
          focusTitle();
        }}
      />
      <header className={cx(explore.roomHeader, styles.header)}>
        <div className={styles.names}>
          <HexEyebrow place={place} />
          <h2 ref={title} id={titleId} className={explore.roomTitle} tabIndex={-1} data-scene-title="">
            <HexHeading place={place} />
          </h2>
        </div>
        <PageFoldButton className={explore.roomFold} />
      </header>
      {(hasText || place.count > 0 || place.landmarks.length > 0) && (
        <div
          ref={body}
          className={cx(explore.roomBody, fadesClass)}
          tabIndex={scrolls ? 0 : undefined}
          role={scrolls ? 'group' : undefined}
          aria-labelledby={scrolls ? titleId : undefined}
        >
          {hasText && (
            <Parchment ref={paper} variant="note" className={explore.roomPaper}>
              <Prose
                key={openKey}
                text={place.text}
                variant="card"
                expanded={open}
                onExpandedChange={(next) => setOpened(next ? openKey : null)}
                {...(fighting || fit.folds ? { clampLines: fighting ? 3 : FOLDED_LINES } : {})}
              />
            </Parchment>
          )}
          <div ref={rest}>
            <HexThings place={place} />
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * The party's hex as one bar over the map, where the screen has no page column. The bar is a button with the hex's name and
 * how many things are here, and it opens the block with the acts.
 */
export function HexPlaceBar() {
  const view = useHexDescription();
  const mode = useShownMode();
  const place = hexPlace(view);
  const id = useId();
  const title = useRef<HTMLButtonElement>(null);
  const focusTitle = useFocusOnAsk(title);
  // Another hex, and an encounter, close the block over the map.
  const key = `${place?.at ?? ''} ${mode ?? ''}`;
  const [opened, setOpened] = useState<string | null>(null);
  const resting = useRestCardShown();
  const open = opened === key && !resting;
  // A phone has room for one of the two, so the card about resting closes the block, and the block closes the card.
  if (resting && opened !== null) setOpened(null);
  const show = () => {
    useRestUi.getState().close();
    setOpened(key);
  };
  useShortcut({
    id: 'travel.place.close',
    keys: 'escape',
    label: 'Close',
    enabled: open,
    onPage: true,
    unlisted: true,
    run: () => setOpened(null),
  });
  if (place === null) return null;
  const count = place.count === 0 ? null : thingsHere(place.count);
  const eyebrow = hexEyebrow(place);
  return (
    <section className={styles.place} aria-label={place.heading} data-hex-place="">
      <RoomShortcut
        label="Current hex"
        run={() => {
          show();
          focusTitle();
        }}
      />
      <h2 className={styles.placeHeading}>
        <button
          ref={title}
          type="button"
          className={styles.placeBar}
          aria-label={[hexName(place), count].filter((part) => part !== null).join(', ')}
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={() => (open ? setOpened(null) : show())}
        >
          <span className={styles.placeName}>{place.heading}</span>{' '}
          <span className={styles.placeMeta}>{eyebrow !== null && `· ${eyebrow}`}</span>{' '}
          {count !== null && <span className={styles.placeCount}>{count}</span>}
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} className={styles.chevron} />
        </button>
      </h2>
      {open && (
        <div id={id} className={styles.placeBody}>
          {place.terrain !== null && <TerrainButton terrain={place.terrain} />}
          {place.text.trim() !== '' && (
            <Parchment variant="note">
              <Prose text={place.text} variant="card" />
            </Parchment>
          )}
          <HexThings place={place} />
        </div>
      )}
    </section>
  );
}
