import { partyMovesAbout, type FeedEntry, type GameEntry } from '@bxvtt/shared/protocol';
import {
  coinParts,
  describeEvents,
  extendContextWithEntryNames,
  joinList,
  type Coins,
  type TextContext,
} from '@bxvtt/shared/text';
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
  cachesToTake,
  getApi,
  pileContentsLine,
  treasureRowText,
  useCanSend,
  useCombatStage,
  useFeed,
  useGame,
  useGameMode,
  useHere,
  usePileHere,
  usePlayerTextContext,
  usePlayerView,
  useReduceMotion,
  useRefereeLens,
  useParty,
  useSendCommand,
  useTableStoreApi,
  useTableUser,
  useTextContext,
  type TableStore,
} from '@/app';
import { Badge, breakpoints, Button, cx, Icon, useMediaQuery } from '@/ui';
import { useSound } from '@/features/feed';
import { isOwnJournalEntry, JournalHandout } from '@/features/journal';
import { LevelGainRows, levelGains, type LevelGain } from '@/features/sheet';
import {
  CLOSED_QUIETLY,
  encounterHadNoRound,
  fightEntries,
  fightEvents,
  isMeetingEntry,
  summarizeFight,
  xpSentence,
} from './fight';
import { claimStripFocus, PlaybackStrip } from './PlaybackStrip';
import { RangeTrack } from './RangeTrack';
import { useCombatPeople } from './people';
import type { AnyEvent } from './playback';
import { recordSnapshot } from './memory';
import { tallestColumn } from './tray';
import { useTacticalUi } from './tactical/state';
import { usePlayback, usePublishPlayback } from './usePlayback';
import styles from './combat.module.css';

export interface AftermathProps {
  /** The revision the fight ended at. The entry with this revision is the fight's last. */
  endRevision: number;
  /** Plays feed entries after this `seq`. */
  afterSeq: number;
  /**
   * Whether this viewer has already watched the last round, or can't tell, as after a reload. The summary then
   * starts at rest, with the round ready to replay.
   */
  played?: boolean;
  /**
   * Whether the browser opened the table after the battle ended, as after a reload, so nothing on the page had
   * focus to hand on and the summary leaves focus where the page put it.
   */
  restored?: boolean;
  onClose: () => void;
}

/**
 * The end of a fight or an encounter: the last round played back, unless the battle board already played it, then
 * how it ended, what the party defeated and what that's worth, what the slain left behind, and who fell.
 */
export function Aftermath({
  endRevision,
  afterSeq,
  played = false,
  restored = false,
  onClose,
}: AftermathProps) {
  const feed = useFeed();
  const ctx = useTextContext();
  const reduce = useReduceMotion();
  // Below the phone breakpoint the summary fills the phone battle view, with touch-sized controls.
  const phone = useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);
  const mode = useGameMode();
  const wilderness = usePlayerView()?.location.kind === 'wilderness';
  // The board of a battle on the grid stays in sight above its summary.
  const onGrid = useTacticalUi((s) => s.ended !== false);
  const pile = usePileHere();
  const lens = useRefereeLens();
  const sessionId = useGame()?.session_id;
  const [foughtIn] = useState(sessionId);
  const accept = useCallback(
    (entry: GameEntry) => entry.revision === endRevision && entry.session_id === foughtIn,
    [endRevision, foughtIn],
  );
  const playback = usePlayback(
    played ? { afterSeq, accept, history: true, historyFrom: afterSeq } : { afterSeq, accept },
  );
  // The track draws the fight as it stood, so its colors come from there too: a deserter has left the party by now.
  const people = useCombatPeople((playback.current ?? playback.last)?.before ?? null);
  // The party panel and the top bar follow the last round while it plays here, and settle when it ends.
  usePublishPlayback(playback, useParty());
  // Once played, the last entry is the history the summary starts from, at `afterSeq` itself.
  const end = feed.find(
    (e) => e.kind === 'game' && accept(e) && (played ? e.seq >= afterSeq : e.seq > afterSeq),
  );
  const summary = useMemo(() => {
    if (!end) return null;
    const fight = fightEvents(feed, end.seq, ctx);
    return summarizeFight(fight.events, fight.ctx);
  }, [feed, end, ctx]);
  const selfId = useTableUser()?.id ?? null;
  const story = useMemo(
    () => (end ? fightStory(feed, end.seq, ctx, selfId) : null),
    [feed, end, ctx, selfId],
  );
  const journals = story?.journals ?? NO_JOURNALS;
  const levels = story?.levels ?? NO_LEVELS;

  // The summary stays until the viewer closes it, a new encounter begins, or the party moves on. Where the party stood
  // comes from the first look at it, because the fight can end where it began.
  const place = usePartyPlace();
  const [stood] = useState(place);
  // A restore puts another game in its place, where this fight may never have been.
  const moved = place !== stood || sessionId !== foughtIn;
  useEffect(() => {
    if (moved || !partyMovesAbout(mode)) onClose();
  }, [mode, moved, onClose]);

  // The level chime plays once, when a summary with a level block reaches rest. A summary restored after a reload
  // plays none.
  const sound = useSound();
  const chimed = useRef(restored);
  const atRest = summary !== null && !playback.playing;
  useEffect(() => {
    if (!atRest || levels.length === 0 || chimed.current) return;
    chimed.current = true;
    sound('level');
  }, [atRest, levels.length, sound]);

  // Esc closes the summary only on a fresh key press: not a held key's repeats, and not the press that skipped the
  // last round's playback and brought the summary up.
  const mountedAt = useRef(Infinity);
  useEffect(() => {
    mountedAt.current = performance.now();
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat || event.timeStamp < mountedAt.current) return;
      if (!playback.playing) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, playback.playing]);

  // The title goes into its live region after the summary mounts, so a screen reader announces it once. The levels
  // gained follow it, because the feed leaves them to the summary.
  const title = useRef<HTMLHeadingElement>(null);
  const titleMore = useRef<HTMLSpanElement>(null);
  const titleText = summary?.title ?? '';
  const moreText = levels.map((gain) => gain.sentence).join(' ');
  useLayoutEffect(() => {
    if (title.current) title.current.textContent = titleText;
    if (titleMore.current) titleMore.current.textContent = moreText;
  }, [titleText, moreText]);

  // Goods that the party has taken since aren't left behind any more.
  const [pileSeen, setPileSeen] = useState(false);
  if (summary === null) return null;
  const xp = xpSentence(summary, { referee: lens });
  const good = summary.outcome === 'victory' || summary.outcome === 'parley' || summary.outcome === 'turned';
  // At rest, the track shows how the fight ended, from the last round's final beat.
  const rest = playback.last;
  // The range track and the replay draw an abstract battle. A fight on the battle grid has neither.
  // After a chase the monsters are where the party lost sight of them, so no track says how far away they are, and the
  // rounds of the battle before it say nothing of the chase.
  const chased = summary.outcome === 'escaped';
  const track =
    summary.tactical || (chased && !playback.playing)
      ? null
      : (playback.track ?? (rest ? (rest.states.at(-1) ?? rest.start) : null));
  // The pick up row lists the pile, so the facts leave out what was left behind.
  const pileShown = pile !== null;
  if (pileShown && !pileSeen) setPileSeen(true);
  return (
    <section
      className={cx(styles.board, styles.aftermath, phone ? styles.boardFull : !onGrid && styles.boardFixed)}
      aria-label={summary.title}
      role="region"
    >
      <header className={cx(styles.boardHead, styles.headKeepClose)}>
        <div className={styles.boardTitle}>
          <Icon name={good ? 'flag' : summary.outcome === 'defeat' ? 'skull' : 'footprints'} size={18} />
          <div className={styles.aftermathTitle} aria-live="polite" aria-atomic="true">
            <h2 ref={title} className={styles.heading} />
            <span ref={titleMore} className="visually-hidden" />
          </div>
          {summary.rounds > 0 && !chased && (
            <Badge tone="neutral">
              {summary.rounds} {summary.rounds === 1 ? 'round' : 'rounds'}
            </Badge>
          )}
        </div>
        <Button size={phone ? 'md' : 'sm'} variant="ghost" icon="close" shortcut="Esc" onClick={onClose}>
          Close
        </Button>
      </header>
      {track && (
        <RangeTrack
          wilderness={wilderness}
          track={track}
          colors={people.colors}
          focus={playback.beat?.focus}
          pops={playback.beat?.pops}
          popKey={playback.current ? `${playback.current.seq}-${playback.beatIndex}` : undefined}
          animate={!reduce}
          // The lane fits its tallest column. While the last round plays, that's the round's tallest, so nothing moves
          // between two beats.
          laneRows={
            playback.playing && playback.current
              ? tallestColumn([
                  ...(playback.current.start ? [playback.current.start] : []),
                  ...playback.current.states,
                ])
              : undefined
          }
          over={!playback.playing}
        />
      )}
      {playback.playing ? (
        <PlaybackStrip playback={playback} ctx={ctx} />
      ) : (
        <div className={styles.aftermathBody}>
          {journals.length > 0 && (
            <div role="group" aria-label="Journal" className={styles.aftermathJournal}>
              {journals.map((entry) => (
                <JournalHandout key={entry.key} text={entry.text} speaker={entry.speaker} />
              ))}
            </div>
          )}
          {levels.length > 0 && (
            <LevelGainRows gains={levels} label="Levels gained" className={styles.aftermathLevels} />
          )}
          {summary.sentence !== '' && <p className={styles.aftermathSentence}>{summary.sentence}</p>}
          <dl className={styles.facts}>
            {summary.defeated.length > 0 && (
              <div className={styles.fact}>
                <dt>Defeated</dt>
                <dd>{capitalize(joinList(summary.defeated.map((d) => d.text)))}</dd>
              </div>
            )}
            {xp && (
              <div className={styles.fact}>
                <dt>Experience</dt>
                <dd>{xp}</dd>
              </div>
            )}
            {summary.loot.length > 0 && !pileShown && !pileSeen && (
              <div className={styles.fact}>
                <dt>Left behind</dt>
                <dd>{capitalize(joinList(summary.loot))}</dd>
              </div>
            )}
            {summary.fallen.length > 0 && (
              <div className={cx(styles.fact, styles.factBad)}>
                <dt>Fallen</dt>
                <dd>{joinList(summary.fallen)}</dd>
              </div>
            )}
            {(
              [
                ['Deserted', summary.deserted],
                ['Joined', summary.joined],
                ['Left', summary.left],
              ] as const
            ).map(
              ([label, names]) =>
                names.length > 0 && (
                  <div key={label} className={styles.fact}>
                    <dt>{label}</dt>
                    <dd>{joinList([...names])}</dd>
                  </div>
                ),
            )}
          </dl>
          <EndControls restored={restored}>
            <PickUp />
            {!summary.tactical && playback.last && playback.last.beats.length > 0 && (
              <Button size="sm" variant="ghost" icon="rotate" onClick={playback.replay}>
                {chased ? 'Replay the chase' : summary.rounds > 0 ? 'Replay last round' : 'Replay encounter'}
              </Button>
            )}
          </EndControls>
        </div>
      )}
    </section>
  );
}

/**
 * The square or the hex that the party stands on, or the town, as one string to compare. The hex goes by its address on the
 * party's map, because two hexes can have the same heading.
 */
function usePartyPlace(): string {
  const view = usePlayerView();
  const location = view?.location;
  if (location?.kind === 'dungeon')
    return `${location.dungeon_id}:${location.level_number}:${location.position?.join(',') ?? ''}`;
  const travel = view?.travel;
  return location?.kind === 'wilderness' && travel != null
    ? `hex:${travel.chart.setting_id}:${travel.at}`
    : 'town';
}

/**
 * The summary's controls. When focus was lost as the summary appeared, because the playback controls or the action bar's
 * Skip playback had it or because it was on the page body (E-19), it goes to the first thing that the party can pick up,
 * and otherwise to Replay. A summary restored after a reload takes focus only from the strip's controls.
 */
function EndControls({ restored, children }: { restored: boolean; children: ReactNode }) {
  const controls = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const active = document.activeElement;
    const claimed = claimStripFocus();
    if ((claimed || !restored) && (active === null || active === document.body))
      controls.current?.querySelector<HTMLElement>('button:not([aria-disabled="true"], :disabled)')?.focus();
  }, [restored]);
  return (
    <div ref={controls} className={styles.endControls}>
      {children}
    </div>
  );
}

/** Points the party at what it can pick up where it stands: dropped goods, or a treasure hoard. */
export function PickUp() {
  const here = useHere();
  const canTake = useCanSend('take_treasure');
  const ctx = useTextContext();
  const playerText = usePlayerTextContext();
  const contentsId = useId();
  const { send, pendingType } = useSendCommand();
  const [outcome, setOutcome] = useState<{ tone: 'success' | 'info' | 'danger'; text: string } | null>(null);
  const caches = cachesToTake(here);
  const pile = usePileHere();
  const contents = pile === null ? '' : pileContentsLine(pile, playerText);
  // The answer stays on screen after the goods are gone.
  if (pile === null && caches.length === 0 && outcome === null) return null;
  // Report what bxapi answered, including that there was nothing to take, so the button never fails silently.
  const take = async (featureId: string) => {
    setOutcome(null);
    const result = await send(
      { command_type: 'take_treasure', feature_id: featureId },
      { display: 'inline' },
    );
    if (result.status === 'accepted') setOutcome(takeOutcome(result.result.events as AnyEvent[], ctx));
    else if (result.message !== null) setOutcome({ tone: 'danger', text: result.message });
  };
  const busy = pendingType === 'take_treasure';
  return (
    <div className={styles.pickUp}>
      {outcome && (
        <p className={cx(styles.pickUpOutcome, outcome.tone === 'danger' && styles.toneBad)} role="status">
          {outcome.text}
        </p>
      )}
      {pile !== null && (
        <div className={styles.pickUpRow}>
          <Icon name="coins" size={16} />
          <span className={styles.pickUpBlock}>
            <span className={styles.pickUpText}>Dropped goods</span>
            {contents !== '' && (
              <span id={contentsId} className={styles.pickUpSub}>
                {contents}
              </span>
            )}
          </span>
          <Button
            size="sm"
            variant="secondary"
            loading={busy}
            disabled={!canTake.allowed}
            disabledReason={canTake.reason}
            aria-describedby={contents === '' ? undefined : contentsId}
            onClick={() => void take('pile')}
          >
            Pick up
          </Button>
        </div>
      )}
      {caches.map((cache) => (
        <CacheRow
          key={cache.id}
          // Numbered among every cache here, as the scene panel numbers them, so one cache has one name.
          text={treasureRowText(cache, here?.caches ?? caches)}
          trapFound={cache.trapState === 'found'}
          busy={busy}
          canTake={canTake}
          onTake={() => void take(cache.id)}
        />
      ))}
    </div>
  );
}

/**
 * One treasure the party can take where it stands: its description in full, and the take button. When the
 * party has found a trap on it, a "Trapped" badge sits beside the text and the button reads "Take anyway", so the
 * player decides. The client never says whether a trap exists before the party finds it.
 */
function CacheRow({
  text,
  trapFound,
  busy,
  canTake,
  onTake,
}: {
  /** The row's text, from `treasureRowText`. */
  text: string;
  trapFound: boolean;
  busy: boolean;
  canTake: { allowed: boolean; reason: string | null };
  onTake: () => void;
}) {
  const textId = useId();
  // The text wraps in full. When it's too long to share a line, the badge and the button move to the next line.
  return (
    <div className={styles.pickUpRow}>
      <span className={styles.pickUpLineGroup}>
        <Icon name="chest" size={16} className={styles.pickUpIcon} />
        <span id={textId} className={styles.pickUpLine}>
          {text}
        </span>
      </span>
      <span className={styles.pickUpControls}>
        {trapFound && (
          <Badge tone="warning" icon="trap">
            Trapped
          </Badge>
        )}
        <Button
          size="sm"
          variant="secondary"
          loading={busy}
          disabled={!canTake.allowed}
          disabledReason={canTake.reason}
          aria-describedby={textId}
          onClick={onTake}
        >
          {trapFound ? 'Take anyway' : 'Take'}
        </Button>
      </span>
    </div>
  );
}

/**
 * Whether an event acquired coins: any coin by denomination, which counts loot worth less than 1 gp, or the gp
 * value when every coin count is zero, as in an event from before osrlib 2.7.
 */
function acquiredCoins(event: AnyEvent): boolean {
  const coins = event.coins;
  if (typeof coins === 'object' && coins !== null && coinParts(coins as Coins).length > 0) return true;
  return typeof event.coins_gp_value === 'number' && event.coins_gp_value > 0;
}

/**
 * What a take answered: the lines that say who took what, or that there was nothing to take when nobody took
 * anything.
 */
export function takeOutcome(
  events: readonly AnyEvent[],
  ctx: TextContext,
): { tone: 'success' | 'info'; text: string } {
  const took = events.some(
    (e) =>
      e.event_type === 'item_acquired' &&
      ((Array.isArray(e.item_ids) && e.item_ids.length > 0) || acquiredCoins(e)),
  );
  if (!took) return { tone: 'info', text: 'There was nothing to pick up.' };
  const lines = describeEvents(
    events.filter((e) => e.event_type === 'item_acquired'),
    ctx,
  )
    .map((l) => l.text)
    .filter((t) => !/takes nothing/.test(t));
  return { tone: 'success', text: lines.join(' ') };
}

const NO_JOURNALS: ReadonlyArray<{ key: string; text: string; speaker: string | null }> = [];
const NO_LEVELS: readonly LevelGain[] = [];

/**
 * What a fight's entries say beyond the fight itself: the journal entries its triggers added, leaving out the
 * reader's own, and the levels its awards brought. A journal entry written as the party met the creatures describes
 * them before the fight, so the summary leaves it out (see `isMeetingEntry`).
 *
 * @param feed - The feed, oldest first.
 * @param endSeq - The `seq` of the entry that ended the fight.
 * @param ctx - The text context.
 * @param selfId - The reader's user ID.
 */
export function fightStory(
  feed: readonly FeedEntry[],
  endSeq: number,
  ctx: TextContext,
  selfId: string | null,
): { journals: Array<{ key: string; text: string; speaker: string | null }>; levels: LevelGain[] } {
  const journals: Array<{ key: string; text: string; speaker: string | null }> = [];
  const levels: LevelGain[] = [];
  for (const entry of fightEntries(feed, endSeq)) {
    const named = extendContextWithEntryNames(ctx, entry.names);
    levels.push(...levelGains(entry.events, named, String(entry.seq)));
    if (isOwnJournalEntry(entry, selfId) || isMeetingEntry(entry)) continue;
    entry.events.forEach((event, index) => {
      if (event.event_type !== 'journal_entry_added' || event.visibility === 'referee') return;
      const speaker = event.speaker?.trim() ?? '';
      journals.push({
        key: `${entry.seq}-${index}`,
        text: event.text,
        speaker: speaker === '' ? null : speaker,
      });
    });
  }
  return { journals, levels };
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Empties the after-fight slot. */
export function closeAftermath(): void {
  useCombatStage.getState().closeAftermath();
}

/** How `showAftermath` shows the summary. */
export interface AftermathOptions {
  played?: boolean;
  endRevision?: number | null;
  restored?: boolean;
}

/**
 * Shows the aftermath in the shell's after-fight slot, when the battle board or the encounter panel unmounts at
 * the end of a fight, or when a browser opens the table just after a battle ended.
 *
 * @param store - The table store, to read the revision the fight ended at and the feed so far.
 * @param options.played - Whether the last round has already played here, or can't be known to have, so the summary
 *   starts at rest. The battle board passes it, because it played the round before it unmounted.
 * @param options.endRevision - The revision the fight ended at, when the game may have moved on since, as when
 *   someone acts while this browser still plays the last round. Defaults to the game's revision.
 * @param options.restored - Whether the browser opened the table after the battle ended.
 */
export function showAftermath(store: TableStore, options: AftermathOptions = {}): void {
  const state = store.getState();
  const endRevision = options.endRevision ?? state.game?.revision;
  if (endRevision === undefined) return;
  const games = state.feed.filter((e) => e.kind === 'game');
  // A restored game starts at revision 0 again, so an entry from before the restore can have the same revision. The end's
  // own entry can be on its way.
  const ended = games.findLast((e) => e.revision === endRevision && e.session_id === state.game?.session_id);
  const afterSeq = options.played
    ? (ended?.seq ?? 0)
    : ((ended === undefined ? games.at(-1) : games.findLast((e) => e.seq < ended.seq))?.seq ?? 0);
  useCombatStage
    .getState()
    .showAftermath(
      <Aftermath
        key={endRevision}
        endRevision={endRevision}
        afterSeq={afterSeq}
        played={options.played ?? false}
        restored={options.restored ?? false}
        onClose={closeAftermath}
      />,
    );
}

/** Whether an event ends the encounter in a way that, with no battle fought, closes with no summary. */
function isQuietEnd(event: GameEntry['events'][number]): boolean {
  return event.event_type === 'encounter_ended' && CLOSED_QUIETLY.has(event.outcome);
}

/**
 * Whether the game's newest entry ended a battle and nothing has happened since, so a browser that opens the table
 * now shows the fight's summary at rest. A battle broken off before a round resolved has none.
 *
 * @param state - The table store's state.
 */
export function battleJustEnded(state: ReturnType<TableStore['getState']>): boolean {
  const game = state.game;
  if (!game || !partyMovesAbout(game.mode)) return false;
  const newest = state.feed.filter((e) => e.kind === 'game').at(-1);
  return (
    newest !== undefined &&
    newest.kind === 'game' &&
    newest.session_id === game.session_id &&
    newest.revision === game.revision &&
    newest.events.some((e) => e.event_type === 'battle_ended') &&
    // A battle that closed quietly before a round resolved, as when the referee broke it off, has no summary.
    !(encounterHadNoRound(state.feed) && newest.events.some(isQuietEnd))
  );
}

/** The longest a reload waits for the battle as it stood before it shows the summary without a track, in ms. */
export const BATTLE_END_WAIT_MS = 1500;

/**
 * Shows the summary of a battle that ended just before this browser opened the table, at rest, with the last round
 * ready to replay. It checks once, when the table's game and feed first arrive. The server holds the battle as it
 * stood before the last round, so the summary's track plays the round's events from there, as it does in a
 * browser that watched the battle. When the server no longer holds it, as after a restart, the summary shows no
 * track, because nothing else states where everyone stood. Renders nothing.
 */
export function RestoreAftermath() {
  const store = useTableStoreApi();
  const game = useGame();
  const feed = useFeed();
  const checked = useRef(false);
  const ready = game !== null && feed.length > 0;
  const sessionId = game?.session_id ?? '';
  useEffect(() => {
    if (!ready || checked.current) return;
    checked.current = true;
    if (!battleJustEnded(store.getState())) return;
    const { tableId } = store.getState();
    const show = () => {
      if (useCombatStage.getState().aftermath === null && battleJustEnded(store.getState()))
        showAftermath(store, { played: true, restored: true });
    };
    // A request that hangs never holds the summary back: past the wait, it shows without a track.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), BATTLE_END_WAIT_MS);
    });
    Promise.race([getApi().getBattleEnd(tableId), timeout])
      .then((end) => {
        if (end !== null && end.end_revision === store.getState().game?.revision)
          recordSnapshot({
            sessionId,
            revision: end.revision,
            encounter: end.encounter,
            party: end.party,
            companions: end.companions,
            marching_order: end.marching_order,
            referee: null,
          });
      })
      .catch(() => {
        // Without the battle as it stood, the summary shows everything but the track.
      })
      .finally(() => {
        clearTimeout(timer);
        show();
      });
  }, [ready, sessionId, store]);
  return null;
}
