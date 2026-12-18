import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { useCombatStage, useFeed, useReduceMotion, useTableId, useTableUser, useTextContext } from '@/app';
import { Button, Card, IconButton, StageLiveRegion, cx } from '@/ui';
import { useSound } from '@/features/feed';
import { JournalHandout } from '@/features/journal';
import { LevelGainRows, useRecordPartyLevels, type LevelGain } from '@/features/sheet';
import { useMoments, type JournalMoment } from './momentsStore';
import styles from './moments.module.css';

/** Reads new feed entries into the moments store as they arrive. */
function useTrackMoments(): void {
  const tableId = useTableId();
  const feed = useFeed();
  const ctx = useTextContext();
  const selfId = useTableUser()?.id ?? null;
  const playing = useCombatStage((s) => s.playing);
  const update = useMoments((s) => s.update);
  // A stage that mounts starts after the newest entry, so a reload or a new page never brings a moment back.
  useEffect(() => useMoments.getState().reset(), []);
  useEffect(() => {
    update({ tableId, feed, ctx, selfId, playing });
  }, [update, tableId, feed, ctx, selfId, playing]);
}

/** Whether an element's content is taller than the element, so it scrolls and takes focus for keyboard scrolling. */
function useScrolls(ref: RefObject<HTMLElement | null>): boolean {
  const [scrolls, setScrolls] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const measure = () => setScrolls(element.scrollHeight > element.clientHeight + 1);
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const child of Array.from(element.children)) observer.observe(child);
    return () => observer.disconnect();
  });
  return scrolls;
}

/** The longest a closing card stays on screen if its fade never reports its end, in ms. */
const LEAVE_FALLBACK_MS = 400;

/**
 * A card at the top of the stage that fades in as it rises, and fades out when it closes. With reduced motion it
 * appears and goes without motion. Its body scrolls inside the card when it is taller than the card may grow.
 */
function StageCard({
  label,
  leaving,
  onLeft,
  close,
  tone,
  children,
}: {
  label: string;
  leaving: boolean;
  onLeft: () => void;
  close: ReactNode;
  tone: 'gold' | 'paper';
  children: ReactNode;
}) {
  const reduce = useReduceMotion();
  const labelId = useId();
  const body = useRef<HTMLDivElement>(null);
  const scrolls = useScrolls(body);
  // A closing card goes once its fade ends, at once with reduced motion, and in any case after a short wait, so a
  // fade that never reports its end can't keep it on screen.
  useEffect(() => {
    if (!leaving) return;
    if (reduce) {
      onLeft();
      return;
    }
    const timer = setTimeout(onLeft, LEAVE_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [leaving, reduce, onLeft]);
  return (
    <section
      aria-labelledby={labelId}
      // A closing card is on its way out, so nothing in it can be reached.
      inert={leaving}
      aria-hidden={leaving || undefined}
      // The level card keeps its height, and the journal note gives way and scrolls when the two don't fit.
      className={cx(
        styles.moment,
        tone === 'gold' && styles.keep,
        !reduce && (leaving ? styles.leave : styles.enter),
      )}
      onAnimationEnd={(event) => {
        if (leaving && event.target === event.currentTarget) onLeft();
      }}
    >
      <span id={labelId} className="visually-hidden">
        {label}
      </span>
      <Card padding="sm" className={cx(styles.card, tone === 'gold' && styles.gold)}>
        <div
          ref={body}
          className={styles.body}
          tabIndex={scrolls ? 0 : undefined}
          aria-labelledby={scrolls ? labelId : undefined}
        >
          {children}
        </div>
        <div className={styles.close}>{close}</div>
      </Card>
    </section>
  );
}

/**
 * Keeps what a closed card showed while it fades out. A new card replaces the fading one.
 *
 * @param items - What the card shows now. An empty list closes it.
 */
function useFading<T>(items: readonly T[]): { shown: readonly T[]; leaving: boolean; gone: () => void } {
  const [last, setLast] = useState<readonly T[]>(items);
  // Keeps the newest list as the store changes, adjusting state during render as React recommends.
  if (items.length > 0 && items !== last) setLast(items);
  const gone = useCallback(() => setLast([]), []);
  return {
    shown: items.length > 0 ? items : last,
    leaving: items.length === 0 && last.length > 0,
    gone,
  };
}

/** Moves focus that a closing card held to the stage, so the next Tab starts there. */
function focusStage(from: HTMLElement | null): void {
  const stage = from?.closest('main');
  if (stage instanceof HTMLElement) stage.focus();
}

/** The level card: every character who gained a level since it opened, until the viewer closes it. */
function LevelCard({ onAnnounce }: { onAnnounce: (text: string) => void }) {
  const levels = useMoments((s) => s.levels);
  const closeLevels = useMoments((s) => s.closeLevels);
  const sound = useSound();
  const { shown, leaving, gone } = useFading(levels);
  // Each row reads once as it arrives, and the chime plays once for each batch of rows: when the card opens, and
  // when a level gained later joins the open card.
  const announced = useRef(new Set<string>());
  useEffect(() => {
    const fresh = levels.filter((gain) => !announced.current.has(gain.key));
    if (fresh.length === 0) return;
    sound('level');
    for (const gain of fresh) announced.current.add(gain.key);
    onAnnounce(fresh.map((gain: LevelGain) => gain.sentence).join(' '));
  }, [levels, sound, onAnnounce]);
  useEffect(() => {
    if (levels.length === 0) announced.current.clear();
  }, [levels]);
  if (shown.length === 0) return null;
  return (
    <StageCard
      label="Level gained"
      tone="gold"
      leaving={leaving}
      onLeft={gone}
      close={
        <IconButton
          icon="close"
          label="Close"
          size="sm"
          variant="ghost"
          onClick={(event) => {
            focusStage(event.currentTarget);
            closeLevels();
          }}
        />
      }
    >
      <LevelGainRows gains={shown} />
    </StageCard>
  );
}

/** The journal note: every journal entry added since it opened, oldest first, until the viewer closes it. */
function JournalNote({ onAnnounce }: { onAnnounce: (text: string) => void }) {
  const journals = useMoments((s) => s.journals);
  const closeJournals = useMoments((s) => s.closeJournals);
  const { shown, leaving, gone } = useFading(journals);
  const announced = useRef(new Set<string>());
  useEffect(() => {
    const fresh = journals.filter((entry) => !announced.current.has(entry.key));
    if (fresh.length === 0) return;
    for (const entry of fresh) announced.current.add(entry.key);
    onAnnounce(fresh.map((entry: JournalMoment) => `Journal entry. ${entry.text}`).join(' '));
  }, [journals, onAnnounce]);
  if (shown.length === 0) return null;
  return (
    <StageCard
      label={shown.length === 1 ? 'Journal entry' : 'Journal entries'}
      tone="paper"
      leaving={leaving}
      onLeft={gone}
      close={
        <Button
          size="sm"
          variant="ghost"
          icon="close"
          onClick={(event) => {
            focusStage(event.currentTarget);
            closeJournals();
          }}
        >
          Close
        </Button>
      }
    >
      <div className={styles.entries}>
        {shown.map((entry) => (
          <JournalHandout key={entry.key} text={entry.text} speaker={entry.speaker} />
        ))}
      </div>
    </StageCard>
  );
}

/**
 * The level card and the journal note at the top of the stage, level card first, with the polite regions that read
 * each one once as it shows. Neither takes focus when it appears.
 *
 * @param onMap - Whether the stage shows the dungeon map, so the two must leave the party's square in view.
 */
export function Moments({ onMap }: { onMap: boolean }) {
  useTrackMoments();
  useRecordPartyLevels();
  const [levels, announceLevels] = useState('');
  const [journals, announceJournals] = useState('');
  return (
    <>
      {/* On the map, the two together stop above the middle of the stage, where the map keeps the party. */}
      <div className={cx(styles.moments, onMap && styles.clearParty)}>
        <LevelCard onAnnounce={announceLevels} />
        <JournalNote onAnnounce={announceJournals} />
      </div>
      <StageLiveRegion className="visually-hidden">{levels}</StageLiveRegion>
      <StageLiveRegion className="visually-hidden">{journals}</StageLiveRegion>
    </>
  );
}

/** Whether the level card or the journal note shows, so the stage's top slot can span a compact stage. */
export function useMomentsShown(): boolean {
  return useMoments((s) => s.levels.length > 0 || s.journals.length > 0);
}
