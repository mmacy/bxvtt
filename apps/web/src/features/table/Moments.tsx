import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  PersonToken,
  useBoardBehind,
  useCompany,
  useFeed,
  useGameMode,
  useReduceMotion,
  useTableId,
  useTableStore,
  useTableUser,
  useTextContext,
} from '@/app';
import { Button, Card, IconButton, StageLiveRegion, TokenPortrait, cx, useScrolls } from '@/ui';
import { useSound, useStory } from '@/features/feed';
import { JournalHandout } from '@/features/journal';
import { LevelGainRows, useRecordPartyLevels, type LevelGain } from '@/features/sheet';
import { useMoments, type JournalMoment, type PersonMoment } from './momentsStore';
import styles from './moments.module.css';

const NO_LEVELS: readonly string[] = [];

/** The modes of a fight, which closes the level card and the party card as it starts. */
const FIGHT_MODES: ReadonlySet<string> = new Set(['encounter', 'battle', 'tactical']);

/** Reads new feed entries into the moments store as they arrive. */
function useTrackMoments(storyShown: boolean): void {
  const tableId = useTableId();
  const session = useTableStore((s) => s.game?.session_id);
  const feed = useFeed();
  const ctx = useTextContext();
  const selfId = useTableUser()?.id ?? null;
  const playing = useBoardBehind();
  const company = useCompany();
  const fighting = FIGHT_MODES.has(useGameMode() ?? '');
  const update = useMoments((s) => s.update);
  // A restore starts a new session at the same table. Drop open cards and anything waiting for a fight to end.
  useEffect(() => useMoments.getState().reset(), [session]);
  useEffect(() => useMoments.getState().remember(company), [company, session]);
  useEffect(() => {
    if (!fighting) return;
    useMoments.getState().closeLevels();
    useMoments.getState().closePeople();
  }, [fighting]);
  useEffect(() => {
    update({ tableId, feed, ctx, selfId, playing, storyShown });
  }, [update, tableId, session, feed, ctx, selfId, playing, storyShown]);
  // The story shows every entry that the card has, so the card goes once the reader has the story in view.
  useEffect(() => {
    if (storyShown) useMoments.getState().closeJournals();
  }, [storyShown]);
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
      // The journal note gives way and scrolls when the cards don't all fit, and the short cards keep their height.
      className={cx(
        styles.moment,
        tone === 'paper' ? styles.give : styles.keep,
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

/**
 * The level card: every character who gained a level since it opened, until the viewer closes it or a fight starts.
 *
 * @param except - The keys of the levels that another card shows.
 */
function LevelCard({ except }: { except: readonly string[] }) {
  const gained = useMoments((s) => s.levels);
  const levels = useMemo(
    () => (except.length === 0 ? gained : gained.filter((gain) => !except.includes(gain.key))),
    [gained, except],
  );
  const closeLevels = useMoments((s) => s.closeLevels);
  const { shown, leaving, gone } = useFading(levels);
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
function PartyCard() {
  const people = useMoments((s) => s.people);
  const closePeople = useMoments((s) => s.closePeople);
  const { shown, leaving, gone } = useFading(people);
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
function JournalNote({ hold }: { hold: boolean }) {
  const added = useMoments((s) => s.journals);
  const journals = hold ? NO_ENTRIES : added;
  const closeJournals = useMoments((s) => s.closeJournals);
  const { shown, leaving, gone } = useFading(journals);
  const list = useRef<HTMLDivElement>(null);
  // An entry that joins an open note scrolls into view, because a short stage shows only part of the note.
  const first = useRef<string | null>(null);
  const count = useRef(0);
  const newest = useRef(0);
  const scrollToNewest = () => {
    const entry = list.current?.children.item(newest.current);
    const body = list.current?.parentElement;
    if (entry && body) body.scrollTop += entry.getBoundingClientRect().top - body.getBoundingClientRect().top;
  };
  useLayoutEffect(() => {
    const joined = first.current !== null && first.current === journals[0]?.key ? count.current : null;
    if (joined === null) newest.current = 0;
    first.current = journals[0]?.key ?? null;
    count.current = journals.length;
    if (joined === null || joined >= journals.length) return;
    newest.current = joined;
    scrollToNewest();
  }, [journals]);
  // Another card that opens or closes changes the note's height, so the entry scrolls into view again.
  const showing = shown.length > 0;
  useEffect(() => {
    const body = list.current?.parentElement;
    if (!showing || !body || typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(() => {
      if (newest.current > 0) scrollToNewest();
    });
    observer.observe(body);
    return () => observer.disconnect();
  }, [showing]);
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
      <div ref={list} className={styles.entries}>
        {shown.map((entry) => (
          <JournalHandout key={entry.key} text={entry.text} speaker={entry.speaker} />
        ))}
      </div>
    </StageCard>
  );
}

/**
 * The text of what is new in a list of moments since the last render, which a polite region reads once. While `hold` is
 * `true`, the card is put away and nothing reads. What was added meanwhile reads when the card shows.
 */
function useNews<T extends { key: string }>(
  items: readonly T[],
  say: (item: T) => string,
  { onNews, hold = false }: { onNews?: () => void; hold?: boolean } = {},
): string {
  const [text, setText] = useState('');
  const announced = useRef(new Set<string>());
  const latest = useRef({ say, onNews });
  useEffect(() => {
    latest.current = { say, onNews };
  });
  // A closed card empties its region, or a screen reader would still find the text on the page.
  if ((items.length === 0 || hold) && text !== '') setText('');
  useEffect(() => {
    if (hold) return;
    if (items.length === 0) announced.current.clear();
    const fresh = items.filter((item) => !announced.current.has(item.key));
    if (fresh.length === 0) return;
    for (const item of fresh) announced.current.add(item.key);
    latest.current.onNews?.();
    setText(
      fresh
        .map((item) => latest.current.say(item))
        .filter(Boolean)
        .join(' '),
    );
  }, [items, hold]);
  return text;
}

const sayLevel = (gain: LevelGain) => gain.sentence;
const sayPerson = (change: PersonMoment) =>
  change.heard ? '' : [change.text, change.detail ?? ''].join(' ').trim();
const sayJournal = (entry: JournalMoment) => `Journal entry. ${entry.text}`;

/**
 * Reads new feed entries into the cards, and has the polite regions that read each card's news once. The stage mounts it
 * once and keeps it, so a card that moves between the map and a town page is never read twice.
 *
 * @param holdJournal - Whether the journal note waits, as {@link Moments} takes it, so its news waits too.
 */
export function MomentsNews({ holdJournal = false }: { holdJournal?: boolean }) {
  useTrackMoments(useStory().visible);
  useRecordPartyLevels();
  const sound = useSound();
  // The chime plays once for each batch of levels: when the card opens, and when a level gained later joins it.
  const levels = useNews(
    useMoments((s) => s.levels),
    sayLevel,
    { onNews: () => sound('level') },
  );
  const people = useNews(
    useMoments((s) => s.people),
    sayPerson,
  );
  const carded = useMoments((s) => s.journals);
  const told = useMoments((s) => s.told);
  const journals = useNews(
    useMemo(() => [...told, ...carded], [told, carded]),
    sayJournal,
    { hold: holdJournal },
  );
  return (
    <>
      <StageLiveRegion className="visually-hidden">{levels}</StageLiveRegion>
      <StageLiveRegion className="visually-hidden">{people}</StageLiveRegion>
      <StageLiveRegion className="visually-hidden">{journals}</StageLiveRegion>
    </>
  );
}

/**
 * The level card, the party card, and the journal note, in that order. {@link MomentsNews} fills them and reads them out.
 * None takes focus when it appears.
 *
 * @param place - Where the cards show: over the dungeon map, where they leave the party's square in view, or at the top
 *   of a town page, where they push the page down and cover nothing.
 * @param holdJournal - Whether the journal note waits, because it would cover a battle or the summary after one. It
 *   shows, with every entry added meanwhile, once this is `false`.
 * @param levelsExcept - The keys of the levels that another card shows, so the level card leaves them out.
 */
export function Moments({
  place,
  holdJournal = false,
  levelsExcept = NO_LEVELS,
}: {
  place: 'map' | 'page';
  holdJournal?: boolean;
  levelsExcept?: readonly string[];
}) {
  return (
    <div className={cx(styles.moments, place === 'map' ? styles.clearParty : styles.inPage)}>
      <LevelCard except={levelsExcept} />
      <PartyCard />
      <JournalNote hold={holdJournal} />
    </div>
  );
}

/** Whether a card shows at the top of the stage, so the stage's top slot can span a compact stage. */
export function useMomentsShown(): boolean {
  return useMoments((s) => s.levels.length > 0 || s.people.length > 0 || s.journals.length > 0);
}
