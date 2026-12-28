import {
  capitalizeFirst,
  groupsAudience,
  conditionLabel,
  countedLabel,
  groupName,
  joinList,
  memberName,
  type EventIcon,
  type EventLine,
  type TextContext,
} from '@bxvtt/shared/text';
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { formatShortcut, PLAYBACK_SPEEDS, usePreferences, useReduceMotion } from '@/app';
import {
  ariaKeyShortcuts,
  Badge,
  breakpoints,
  Button,
  cx,
  Die,
  DropdownMenu,
  Icon,
  IconButton,
  SectionLabel,
  useMediaQuery,
  type IconName,
} from '@/ui';
import { firstOfRun, type Beat, type RoundDigest } from './playback';
import { SPEEDS } from './transport';
import type { PlaybackItem, PlaybackView } from './usePlayback';
import styles from './combat.module.css';
import { useBattleShortcut } from './useBattleShortcut';

const ICONS: Partial<Record<EventIcon, IconName>> = {
  step: 'footprints',
  run: 'footprints',
  sword: 'weapon-sword',
  dagger: 'weapon-dagger',
  shield: 'shield',
  arrow: 'weapon-bow',
  dice: 'dice',
  wound: 'heart',
  heart: 'heart',
  skull: 'skull',
  spell: 'spell',
  book: 'book',
  holy: 'class-cleric',
  scroll: 'scroll',
  potion: 'potion',
  wand: 'wand',
  coins: 'coins',
  chest: 'chest',
  gem: 'gem',
  star: 'flag',
  level: 'arrow-up',
  monsters: 'battle',
  clock: 'clock',
  referee: 'referee',
  info: 'info',
  flag: 'flag',
  party: 'users',
  warning: 'warning',
  ear: 'ear',
  torch: 'torch',
};

/** The kit icon for a line's icon hint. */
export function lineIcon(icon: EventIcon): IconName {
  return ICONS[icon] ?? 'info';
}

/** The context with each group as it was when the round began: with the creatures that died or got away in the round. */
function beforeLosses(digest: RoundDigest, ctx: TextContext): TextContext {
  const groups = { ...ctx.groups };
  for (const { groupId, count } of digest.slain) {
    const group = groupId === null ? undefined : groups[groupId];
    if (groupId !== null && group?.count !== undefined)
      groups[groupId] = { ...group, count: group.count + count };
  }
  for (const groupId of digest.escaped) {
    const group = groups[groupId];
    if (group !== undefined) groups[groupId] = { ...group, fled: false };
  }
  return { ...ctx, groups };
}

/**
 * The round in a few chips: who won initiative, damage both ways, who fell, what was slain, who flees.
 */
export function digestChips(
  digest: RoundDigest,
  ctx: TextContext,
): Array<{ text: string; tone: 'good' | 'bad' | 'neutral' }> {
  const chips: Array<{ text: string; tone: 'good' | 'bad' | 'neutral' }> = [];
  if (digest.wonInitiative !== null)
    chips.push({
      text: `${digest.wonInitiative === 'party' ? 'The party' : capitalizeFirst(groupsAudience(digest.rolledInitiative, beforeLosses(digest, ctx)).text)} won initiative`,
      tone: 'neutral',
    });
  if (digest.damageDealt > 0) chips.push({ text: `${digest.damageDealt} damage dealt`, tone: 'good' });
  if (digest.damageTaken > 0) chips.push({ text: `${digest.damageTaken} damage taken`, tone: 'bad' });
  if (digest.healed > 0) chips.push({ text: `${digest.healed} hit points healed`, tone: 'good' });
  // A group by its ID with a count: "2 goblins", "a goblin", "Mag Corrie".
  const counted = (groupId: string | null, count: number) => {
    const group = groupId ? ctx.groups[groupId] : undefined;
    if (!group) return count === 1 ? 'a monster' : `${count} monsters`;
    return countedLabel(group.label, group.labelPlural, count);
  };
  for (const slain of digest.slain) {
    const name = counted(slain.groupId, slain.count);
    chips.push({ text: `${capitalizeFirst(name)} slain`, tone: 'good' });
  }
  if (digest.fallen.length > 0)
    chips.push({ text: `${joinList(digest.fallen.map((id) => memberName(id, ctx)))} fell`, tone: 'bad' });
  for (const change of digest.conditions) {
    const member = change.tokenId?.startsWith('character-') ?? false;
    const who =
      member && change.tokenId ? memberName(change.tokenId, ctx) : counted(change.tokenId, change.count);
    chips.push({
      text: `${capitalizeFirst(who)} ${conditionLabel(change.condition).toLowerCase()}`,
      tone: member ? 'bad' : 'good',
    });
  }
  for (const groupId of digest.fleeing) {
    const group = ctx.groups[groupId];
    const name = group ? groupName(groupId, ctx) : 'the monsters';
    const one = group ? (group.count ?? 2) <= 1 : false;
    chips.push({ text: `${capitalizeFirst(name)} ${one ? 'is' : 'are'} fleeing`, tone: 'good' });
  }
  for (const groupId of digest.escaped) {
    const name = ctx.groups[groupId] ? groupName(groupId, ctx) : 'the monsters';
    chips.push({ text: `${capitalizeFirst(name)} escaped`, tone: 'neutral' });
  }
  return chips;
}

export interface PlaybackStripProps {
  playback: PlaybackView;
  ctx: TextContext;
  /** The heading of the last round's summary, such as "Round 2". */
  summaryTitle?: string;
  /** What to say about an entry whose events say nothing, such as a wait while the monsters ignore the party. */
  quietText?: (item: PlaybackItem) => string | null;
  /** Registers the playback's keyboard shortcuts. Only one strip on screen should. */
  shortcuts?: boolean;
}

/** The keys of the playback controls. */
export const PLAYBACK_KEYS = { pause: 'k', forward: '.', back: ',', skip: 'escape' } as const;

/**
 * The number of a round of a chase that goes on, such as "Chase round 2.", which stands for its sentence in the
 * encounter's panel: the panel states the distance above it. `undefined` for any other line.
 */
function roundNumber(line: EventLine): string | undefined {
  return line.code === 'encounter.pursuit.round' ? line.detail : undefined;
}

/** What the strip says about the last round at rest, or `null` when it has nothing to say. */
function restingResult(
  last: PlaybackItem | null,
  ctx: TextContext,
  quietText?: PlaybackStripProps['quietText'],
): { chips: ReturnType<typeof digestChips>; finalLine: string | null } | null {
  if (last === null) return null;
  const chips = digestChips(last.digest, ctx);
  const line = last.beats.at(-1)?.lines.at(-1);
  const finalLine = (last.chase && line && roundNumber(line)) || (line?.text ?? quietText?.(last) ?? null);
  return chips.length === 0 && !finalLine ? null : { chips, finalLine };
}

/** Whether the strip draws anything now: a beat, or the last round's result. */
export function stripHasContent(playback: PlaybackView, ctx: TextContext): boolean {
  return (playback.beat !== null && playback.current !== null) || restingResult(playback.last, ctx) !== null;
}

/**
 * The beat playing now, with its die and the playback controls, or the last round's summary with a replay
 * control. Before anything has played, and when a round has nothing to say, it draws nothing. The text sits in a live
 * region, so a screen reader reads each beat as it appears, and the summary when the round ends unless it repeats
 * the last beat. Pause and the step keys let a reader take the beats at their own pace.
 */
export function PlaybackStrip({
  playback,
  ctx,
  summaryTitle,
  quietText,
  shortcuts = true,
}: PlaybackStripProps) {
  const { beat, current, beatIndex, last, playing, paused, skip, replay } = playback;
  const focus = useFocusHandoff();
  // The strip's text box, which a beat's lines must fit. State, so the lines measure once the box is attached.
  const [body, setBody] = useState<HTMLDivElement | null>(null);
  // The beat that was on screen last.
  const [readBeat, setReadBeat] = useState<string | null>(null);
  const beatKey = beat !== null && current !== null ? `${current.seq}-${beatIndex}` : null;
  if (beatKey !== null && beatKey !== readBeat) setReadBeat(beatKey);
  const group = 'Battle';
  useBattleShortcut({
    duringPlayback: true,
    id: 'combat.playback.skip',
    keys: PLAYBACK_KEYS.skip,
    label: 'Skip round playback',
    group,
    enabled: shortcuts && playing,
    run: skip,
  });
  useBattleShortcut({
    duringPlayback: true,
    id: 'combat.playback.pause',
    keys: PLAYBACK_KEYS.pause,
    label: paused ? 'Resume round playback' : 'Pause round playback',
    group,
    enabled: shortcuts && playing,
    run: playback.togglePause,
  });
  useBattleShortcut({
    duringPlayback: true,
    id: 'combat.playback.forward',
    keys: PLAYBACK_KEYS.forward,
    label: 'Step forward one beat',
    group,
    enabled: shortcuts && playing,
    run: playback.stepForward,
  });
  useBattleShortcut({
    duringPlayback: true,
    id: 'combat.playback.back',
    keys: PLAYBACK_KEYS.back,
    label: playing ? 'Step back one beat' : 'Step back into the last round',
    group,
    enabled: shortcuts && playback.canStepBack,
    run: playback.stepBack,
  });

  if (beat !== null && current !== null) {
    const first = beat.lines[0];
    return (
      <div className={cx(styles.strip, styles.stripPlaying, beat.referee && styles.stripReferee)}>
        <div className={styles.stripDie} aria-hidden="true">
          {beat.roll ? (
            <Die
              key={beatKey}
              className={styles.stripRoll}
              sides={20}
              value={beat.roll.natural}
              size={34}
              highlight={beat.roll.natural === 20 ? 'max' : beat.roll.natural === 1 ? 'min' : undefined}
              decorative
            />
          ) : (
            <Icon name={first ? lineIcon(first.icon) : 'info'} size={20} />
          )}
        </div>
        <StripText bodyRef={setBody}>
          <div className={styles.stripLive} role="status" aria-live="polite" aria-atomic="true">
            <BeatText
              beat={beat}
              box={body}
              numbered={current.chase}
              key={`${current.seq}-${firstOfRun(current.beats, beatIndex)}`}
            />
          </div>
        </StripText>
        <PlaybackControls playback={playback} focus={focus} />
      </div>
    );
  }

  const result = restingResult(last, ctx, quietText);
  if (last !== null && result !== null) {
    const { chips, finalLine } = result;
    const round = last.digest.round;
    const title = summaryTitle ?? (round !== null ? `Round ${round} result` : 'Result');
    // Without counts, the result is the last beat's line, which that beat has read out unless the round was skipped.
    const read = chips.length === 0 && readBeat === `${last.seq}-${last.beats.length - 1}`;
    return (
      <div className={styles.strip}>
        <div className={styles.stripDie} aria-hidden="true">
          <Icon name={resultIcon(last)} size={20} />
        </div>
        <StripText bodyRef={setBody}>
          <div
            className={styles.stripLive}
            role={read ? undefined : 'status'}
            aria-live={read ? 'off' : 'polite'}
            aria-atomic="true"
          >
            <SummaryText
              key={`${last.seq}-${chips.length}`}
              title={title}
              chips={chips}
              finalLine={finalLine}
              box={body}
            />
          </div>
        </StripText>
        {last.beats.length > 0 && <ReplayControl replay={replay} focus={focus} />}
      </div>
    );
  }

  return null;
}

/**
 * The icon of a round's result card: the mark of a use for what a thing in the room did, footprints for a round of a chase,
 * and the battle icon for any other round.
 */
export function resultIcon({
  commandType,
  digest,
}: Pick<PlaybackItem, 'commandType'> & { digest: Pick<RoundDigest, 'chase'> }): IconName {
  if (commandType === 'use_feature') return 'hand';
  return digest.chase ? 'footprints' : 'battle';
}

/**
 * Text drawn by CSS from an attribute, so it takes room on screen without being in the document's text. A control
 * keeps the width of its widest form with it, and a search for the text on screen never matches it.
 */
function GhostText({ text }: { text: string }) {
  return <span className={styles.ghostText} data-text={text} />;
}

/**
 * The strip's text. It never scrolls and never takes keyboard focus: on the battle board, where the strip has a
 * fixed height, a beat too long for it folds its lines instead (see {@link BeatText}).
 */
function StripText({
  children,
  bodyRef,
}: {
  children: ReactNode;
  bodyRef?: (box: HTMLDivElement | null) => void;
}) {
  return (
    <div ref={bodyRef} className={styles.stripBody}>
      {children}
    </div>
  );
}

/**
 * How a beat's lines after the first show: the lines on screen, the lines a screen reader reads but the strip
 * folds away, and the count on screen of the lines it leaves out. The strip shows at most two lines after the
 * first, and counts the rest as "And {n} more."
 *
 * @param rest - The beat's lines after the first.
 * @param shown - How many of them fit on screen.
 */
export function foldLines<T>(rest: readonly T[], shown: number): { visible: T[]; folded: T[]; more: number } {
  const natural = Math.min(2, rest.length);
  const fit = Math.max(0, Math.min(shown, natural));
  return { visible: rest.slice(0, fit), folded: rest.slice(fit, natural), more: rest.length - fit };
}

/**
 * Folds the strip's lines until they fit the strip's text box. It starts from all `natural` lines and, while the
 * lines run past the box, folds one more, before the browser paints, so the strip never shows the overflow. Any
 * change to the size of the box or the lines (a resize, a rotation, a late font) starts again from the full set,
 * so a strip folds when the text grows and unfolds when it shrinks.
 *
 * @param box - The strip's text box, whose height the lines must fit, or `null` before it is attached.
 * @param natural - How many lines the content has before any folds.
 * @returns `shown`, how many of the lines fit, and `content`, the ref of the element that holds them.
 */
function useFold(
  box: HTMLDivElement | null,
  natural: number,
): { shown: number; content: RefObject<HTMLDivElement | null> } {
  const [shown, setShown] = useState(natural);
  // Counts the observer's passes, so each one measures again even when `shown` already equals `natural`.
  const [pass, setPass] = useState(0);
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const lines = content.current;
    if (!box || !lines) return;
    if (shown > 0 && lines.offsetHeight > box.clientHeight + 1) setShown(shown - 1);
  }, [box, shown, pass]);
  useLayoutEffect(() => {
    const lines = content.current;
    if (!box || !lines || typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    // The sizes that the last fold left, so a report of the fold's own change starts nothing.
    let settled = '';
    const sizes = () => `${box.clientWidth}x${box.clientHeight} ${lines.offsetWidth}x${lines.offsetHeight}`;
    const refold = () => {
      frame = 0;
      if (sizes() === settled) return;
      // Synchronously, so the browser never paints the full beat between the reset and the fold.
      flushSync(() => {
        setShown(natural);
        setPass((n) => n + 1);
      });
      settled = sizes();
    };
    // Folding inside the observer's callback changes the lines' height there, and the browser reports "ResizeObserver
    // loop completed with undelivered notifications". The next frame's callbacks run before it lays out and paints.
    const observer = new ResizeObserver(() => {
      if (frame === 0) frame = requestAnimationFrame(refold);
    });
    observer.observe(box);
    observer.observe(lines);
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [box, natural]);
  return { shown, content };
}

/**
 * A beat's lines: the first line, up to two more, and a count of the rest. The dice are in the story.
 *
 * On the battle board the strip keeps one height, so a beat whose lines don't fit it folds: the first line in
 * full, as many further lines as fit, and "And {n} more." for the rest (see {@link useFold}). The live region
 * around it still reads the beat as an unfolded strip shows it, because the lines folded away stay in the page for
 * a screen reader and the folded count is hidden from it. The feed keeps every line.
 *
 * @param beat - The beat on screen.
 * @param box - The strip's text box, or `null` before it is attached.
 * @param numbered - Whether the beat is part of a chase in the encounter's panel. A round then shows its number, and one
 *   that goes on shows nothing else. A screen reader reads the round's sentence and not its number, because the rounds go
 *   by faster than it speaks.
 */
function BeatText({ beat, box, numbered }: { beat: Beat; box: HTMLDivElement | null; numbered: boolean }) {
  const [first, ...rest] = beat.lines;
  const { shown, content } = useFold(box, Math.min(2, rest.length));
  const { visible, folded, more } = foldLines(rest, shown);
  const fold = folded.length > 0;
  const goesOn = numbered && first !== undefined && roundNumber(first) !== undefined;
  return (
    <div ref={content} className={styles.stripText}>
      {first && (
        <p
          className={cx(
            goesOn ? 'visually-hidden' : styles.stripLine,
            first.tone === 'bad' || first.tone === 'danger'
              ? styles.toneBad
              : first.tone === 'good' && styles.toneGood,
          )}
        >
          {beat.referee && (
            <Badge tone="referee" appearance="outline">
              Referee
            </Badge>
          )}{' '}
          {first.text}
        </p>
      )}
      {numbered && first?.eventType === 'pursuit' && first.detail !== undefined && (
        <p className={goesOn ? styles.stripLine : styles.stripSub} aria-hidden="true">
          {first.detail}
        </p>
      )}
      {visible.map((line, i) => (
        <p key={i} className={styles.stripSub}>
          {line.text}
        </p>
      ))}
      {folded.map((line, i) => (
        <p key={visible.length + i} className="visually-hidden">
          {line.text}
        </p>
      ))}
      {rest.length > 2 && (
        <p className={fold ? 'visually-hidden' : styles.stripSub}>And {rest.length - 2} more.</p>
      )}
      {fold && (
        <p className={styles.stripSub} aria-hidden="true">
          And {more} more.
        </p>
      )}
    </div>
  );
}

/**
 * The last round's summary: its label and the chips that fit the strip, then "And {n} more." for the chips that
 * don't. The chips left out stay in the live region for a screen reader, and the count is hidden from it.
 *
 * @param title - The summary's label.
 * @param chips - The round's chips, in order.
 * @param finalLine - What to say when the round has no chips.
 * @param box - The strip's text box, or `null` before it is attached.
 */
function SummaryText({
  title,
  chips,
  finalLine,
  box,
}: {
  title: string;
  chips: ReturnType<typeof digestChips>;
  finalLine: string | null;
  box: HTMLDivElement | null;
}) {
  const { shown, content } = useFold(box, chips.length);
  const left = chips.length - Math.min(shown, chips.length);
  return (
    <div ref={content} className={styles.stripText}>
      <SectionLabel level="none">{title}</SectionLabel>
      {chips.length > 0 ? (
        <ul className={styles.chips}>
          {chips.map((chip, i) => (
            <li
              key={chip.text}
              className={cx(
                styles.chip,
                chip.tone === 'good' && styles.chipGood,
                chip.tone === 'bad' && styles.chipBad,
                i >= shown && 'visually-hidden',
              )}
            >
              {chip.text}
            </li>
          ))}
          {/* The count stands beside the chips, because a line of its own would push another chip out. */}
          {left > 0 && (
            <li className={styles.stripSub} aria-hidden="true">
              And {left} more.
            </li>
          )}
        </ul>
      ) : (
        <p className={styles.stripSub}>{finalLine}</p>
      )}
    </div>
  );
}

/** When the strip's controls last unmounted with keyboard focus inside them, from `performance.now()`. */
let focusLostAt: number | null = null;

/** How long after the strip's controls unmount another control may take the focus they had, in milliseconds. */
const FOCUS_CLAIM_MS = 2000;

/** Notes that the strip's controls in `node` are unmounting with focus inside them. */
function noteLostFocus(node: HTMLElement | null): void {
  if (node?.contains(document.activeElement)) focusLostAt = performance.now();
}

/**
 * Whether the strip's controls just unmounted with keyboard focus inside them, such as when the battle board gives
 * way to the fight's summary. The summary's Replay then takes focus. Answers `true` once.
 */
export function claimStripFocus(): boolean {
  const lost = focusLostAt;
  focusLostAt = null;
  return lost !== null && performance.now() - lost < FOCUS_CLAIM_MS;
}

/** Where keyboard focus goes when the strip swaps its controls: to Replay, or to the pause button. */
type FocusTarget = 'replay' | 'pause';

interface FocusHandoff {
  /** Called as a set of controls unmounts: if focus is inside `node`, the next set takes it at `target`. */
  leave: (node: HTMLElement | null, target: FocusTarget) => void;
  /** Whether the controls that just mounted should take focus at `target`, because focus was lost. Answers once. */
  claim: (target: FocusTarget) => boolean;
}

/**
 * Keeps keyboard focus in the strip when its controls change. When playback ends, the pause and step buttons
 * unmount; a viewer who had focus on one of them lands on Replay rather than on the page. Replay hands focus back
 * to the pause button the same way.
 */
function useFocusHandoff(): FocusHandoff {
  const pending = useRef<FocusTarget | null>(null);
  const leave = useCallback((node: HTMLElement | null, target: FocusTarget) => {
    if (node?.contains(document.activeElement)) pending.current = target;
  }, []);
  const claim = useCallback((target: FocusTarget) => {
    if (pending.current !== target) return false;
    pending.current = null;
    // Only focus that was lost moves. A viewer who has since focused something else, such as a composer, keeps it.
    const active = document.activeElement;
    return active === null || active === document.body;
  }, []);
  return { leave, claim };
}

/** The summary's Replay button, which takes focus from the playback controls that it replaces. */
function ReplayControl({ replay, focus }: { replay: () => void; focus: FocusHandoff }) {
  const container = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const { leave, claim } = focus;
  // Below the phone breakpoint, Replay takes a line of its own under the result, so it never leaves the card.
  const phone = useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);
  useLayoutEffect(() => {
    if (claim('replay')) button.current?.focus();
    const node = container.current;
    return () => {
      leave(node, 'pause');
      noteLostFocus(node);
    };
  }, [leave, claim]);
  return (
    <div className={cx(styles.stripControls, phone && styles.stripControlsOwnLine)} ref={container}>
      <Button ref={button} size={phone ? 'md' : 'sm'} variant="ghost" icon="rotate" onClick={replay}>
        Replay
      </Button>
    </div>
  );
}

/** Pause and resume, step back and forward, the speed, and skip. */
function PlaybackControls({ playback, focus }: { playback: PlaybackView; focus: FocusHandoff }) {
  const { current, beatIndex, paused, skip } = playback;
  const total = current?.beats.length ?? 0;
  const container = useRef<HTMLDivElement>(null);
  const pause = useRef<HTMLButtonElement>(null);
  const { leave, claim } = focus;
  // Touch-sized controls in the phone battle view.
  const phone = useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);
  const size = phone ? 'md' : 'sm';
  useLayoutEffect(() => {
    if (claim('pause')) pause.current?.focus();
    const node = container.current;
    return () => {
      leave(node, 'replay');
      noteLostFocus(node);
    };
  }, [leave, claim]);
  return (
    <div className={styles.stripControls} ref={container}>
      <span className="visually-hidden" aria-live="polite">
        {paused ? 'Playback paused.' : ''}
      </span>
      {/* The count and the Play or Pause text keep the width of their widest form, so the controls never rewrap
          between beats or between playing and paused. */}
      <span className={cx(styles.stripCount, styles.steady)} aria-hidden="true">
        <span>
          {beatIndex + 1}/{total}
        </span>
        <span className={styles.steadyHidden}>
          <GhostText text={`${total}/${total}`} />
        </span>
      </span>
      <IconButton
        icon="step-back"
        label="Step back"
        tooltip="Step back one beat"
        shortcut={formatShortcut(PLAYBACK_KEYS.back)}
        size={size}
        variant="ghost"
        aria-keyshortcuts={ariaKeyShortcuts(PLAYBACK_KEYS.back)}
        disabled={!playback.canStepBack}
        disabledReason="This is the first beat."
        onClick={playback.stepBack}
      />
      <Button
        ref={pause}
        icon={paused ? 'play' : 'pause'}
        tooltip={paused ? 'Play the round from this beat' : 'Pause on this beat'}
        shortcut={formatShortcut(PLAYBACK_KEYS.pause)}
        size={size}
        variant={paused ? 'secondary' : 'ghost'}
        aria-keyshortcuts={ariaKeyShortcuts(PLAYBACK_KEYS.pause)}
        onClick={playback.togglePause}
      >
        <span className={styles.steady}>
          <span>{paused ? 'Play' : 'Pause'}</span>
          <span className={styles.steadyHidden} aria-hidden="true">
            <GhostText text={paused ? 'Pause' : 'Play'} />
          </span>
        </span>
      </Button>
      <IconButton
        icon="step-forward"
        label="Step forward"
        tooltip="Step forward one beat"
        shortcut={formatShortcut(PLAYBACK_KEYS.forward)}
        size={size}
        variant="ghost"
        aria-keyshortcuts={ariaKeyShortcuts(PLAYBACK_KEYS.forward)}
        onClick={playback.stepForward}
      />
      <SpeedMenu playback={playback} size={size} />
      <Button
        size={size}
        variant="ghost"
        icon="skip-forward"
        shortcut="Esc"
        aria-keyshortcuts="Escape"
        onClick={skip}
      >
        Skip
      </Button>
    </div>
  );
}

/** Chooses the playback speed and whether each round starts paused, which this browser remembers. */
function SpeedMenu({ playback, size }: { playback: PlaybackView; size: 'sm' | 'md' }) {
  const { speed, setSpeed } = playback;
  const startPaused = usePreferences((s) => s.startPaused);
  const setPreference = usePreferences((s) => s.set);
  const reduce = useReduceMotion();
  return (
    <DropdownMenu
      align="end"
      trigger={
        <Button
          size={size}
          variant="ghost"
          iconEnd="chevron-down"
          aria-label={`Playback speed: ${SPEEDS[speed].label}`}
        >
          {SPEEDS[speed].label}
        </Button>
      }
      items={[
        { type: 'label', label: 'Playback speed' },
        ...PLAYBACK_SPEEDS.map((value) => ({
          type: 'checkbox' as const,
          label: SPEEDS[value].label,
          checked: value === speed,
          onCheckedChange: () => setSpeed(value),
        })),
        { type: 'separator' },
        {
          type: 'checkbox',
          label: 'Start each round paused',
          checked: reduce || startPaused,
          onCheckedChange: (checked: boolean) => setPreference('startPaused', checked),
          disabled: reduce,
          disabledReason: reduce
            ? 'Your device is set to reduce motion, so rounds never play by themselves.'
            : null,
        },
      ]}
    />
  );
}
