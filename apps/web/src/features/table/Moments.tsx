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
import {
  PersonToken,
  useCombatStage,
  useCompany,
  useFeed,
  useGameMode,
  useReduceMotion,
  useTableId,
  useTableUser,
  useTextContext,
} from '@/app';
import { Button, Card, IconButton, StageLiveRegion, TokenPortrait, cx } from '@/ui';
import { useSound } from '@/features/feed';
import { JournalHandout } from '@/features/journal';
import { LevelGainRows, useRecordPartyLevels, type LevelGain } from '@/features/sheet';
import { useMoments, type JournalMoment, type PersonMoment } from './momentsStore';
import styles from './moments.module.css';

/** The modes of a fight, which closes the party card as it starts. */
const FIGHT_MODES: ReadonlySet<string> = new Set(['encounter', 'battle', 'tactical']);

/** Reads new feed entries into the moments store as they arrive. */
function useTrackMoments(): void {
  const tableId = useTableId();
  const feed = useFeed();
  const ctx = useTextContext();
  const selfId = useTableUser()?.id ?? null;
  const playing = useCombatStage((s) => s.playing);
  const company = useCompany();
  const fighting = FIGHT_MODES.has(useGameMode() ?? '');
  const update = useMoments((s) => s.update);
  // A stage that mounts starts after the newest entry, so a reload or a new page never brings a moment back.
  useEffect(() => useMoments.getState().reset(), []);
  useEffect(() => useMoments.getState().remember(company), [company]);
  useEffect(() => {
    if (fighting) useMoments.getState().closePeople();
  }, [fighting]);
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
  tone: 'gold' | 'plain' | 'paper';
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
      // The level card keeps its height, and the others give way and scroll when they don't all fit.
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

/** The token of someone whom the party card names, in their class and ring color even after they leave. */
function MomentToken({ memberId, name }: { memberId: string; name: string }) {
  const company = useCompany();
  const known = useMoments((s) => s.known);
  const person = company.find((other) => other.id === memberId) ?? known.get(memberId);
  // A new game counts its people from the start again, so an ID alone can name someone else.
  if (person === undefined || person.name !== name) return <TokenPortrait name={name} size={40} decorative />;
  return <PersonToken id={memberId} person={person} size={40} />;
}

/** The party card: everyone who joined, left, or became a player character since it opened. */
function PartyCard({ onAnnounce }: { onAnnounce: (text: string) => void }) {
  const people = useMoments((s) => s.people);
  const closePeople = useMoments((s) => s.closePeople);
  const { shown, leaving, gone } = useFading(people);
  const announced = useRef(new Set<string>());
  useEffect(() => {
    const fresh = people.filter((change) => !announced.current.has(change.key));
    if (fresh.length === 0) return;
    for (const change of fresh) announced.current.add(change.key);
    onAnnounce(
      fresh.map((change: PersonMoment) => [change.text, change.detail ?? ''].join(' ').trim()).join(' '),
    );
  }, [people, onAnnounce]);
  if (shown.length === 0) return null;
  return (
    <StageCard
      label="Party changes"
      tone="plain"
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
            closePeople();
          }}
        />
      }
    >
      <ul className={styles.people}>
        {shown.map((change) => (
          <li key={change.key} className={styles.person}>
            <MomentToken memberId={change.memberId} name={change.name} />
            <span className={styles.personText}>
              <span className={styles.personHeadline}>{change.text}</span>
              {change.detail !== null && <span className={styles.personDetail}>{change.detail}</span>}
            </span>
          </li>
        ))}
      </ul>
    </StageCard>
  );
}

/** What the note shows while it waits. */
const NO_ENTRIES: readonly JournalMoment[] = [];

/** The journal note: every journal entry added since it opened, oldest first, until the viewer closes it. */
function JournalNote({ hold, onAnnounce }: { hold: boolean; onAnnounce: (text: string) => void }) {
  const added = useMoments((s) => s.journals);
  const journals = hold ? NO_ENTRIES : added;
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
 * The level card, the party card, and the journal note at the top of the stage, in that order, with the polite regions
 * that read each one once as it shows. None takes focus when it appears.
 *
 * @param onMap - Whether the stage shows the dungeon map, so the cards must leave the party's square in view.
 * @param holdJournal - Whether the journal note waits, because it would cover the battle board. It shows, with every
 *   entry added meanwhile, once this is `false`.
 */
export function Moments({ onMap, holdJournal = false }: { onMap: boolean; holdJournal?: boolean }) {
  useTrackMoments();
  useRecordPartyLevels();
  const [levels, announceLevels] = useState('');
  const [people, announcePeople] = useState('');
  const [journals, announceJournals] = useState('');
  return (
    <>
      {/* On the map, the cards together stop above the middle of the stage, where the map keeps the party. */}
      <div className={cx(styles.moments, onMap && styles.clearParty)}>
        <LevelCard onAnnounce={announceLevels} />
        <PartyCard onAnnounce={announcePeople} />
        <JournalNote hold={holdJournal} onAnnounce={announceJournals} />
      </div>
      <StageLiveRegion className="visually-hidden">{levels}</StageLiveRegion>
      <StageLiveRegion className="visually-hidden">{people}</StageLiveRegion>
      <StageLiveRegion className="visually-hidden">{journals}</StageLiveRegion>
    </>
  );
}

/** Whether a card shows at the top of the stage, so the stage's top slot can span a compact stage. */
export function useMomentsShown(): boolean {
  return useMoments((s) => s.levels.length > 0 || s.people.length > 0 || s.journals.length > 0);
}
