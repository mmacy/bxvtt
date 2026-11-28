import {
  capitalizeFirst,
  conditionLabel,
  countedLabel,
  groupName,
  joinList,
  memberName,
  type TextContext,
} from '@bxvtt/shared/text';
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { formatShortcut, PLAYBACK_SPEEDS, usePreferences, useReduceMotion, useShortcut } from '@/app';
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
} from '@/ui';
import { lineIcon, type Beat, type RoundDigest } from './playback';
import { SPEEDS } from './transport';
import type { PlaybackItem, PlaybackView } from './usePlayback';
import styles from './combat.module.css';

/** The round in a few chips: who acted first, damage both ways, who fell, what was slain, who flees. */
export function digestChips(
  digest: RoundDigest,
  ctx: TextContext,
): Array<{ text: string; tone: 'good' | 'bad' | 'neutral' }> {
  const chips: Array<{ text: string; tone: 'good' | 'bad' | 'neutral' }> = [];
  if (digest.first)
    chips.push({
      text: digest.first === 'party' ? 'The party acted first' : 'The monsters acted first',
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
  /** What to show before anything has played, or `null` to show nothing. */
  idle: string | null;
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
 * The beat playing now, with its die and the playback controls, or the last round's summary with a replay
 * control. The text sits in a live region in every state, so a screen reader reads each beat as it appears and
 * the summary when the round ends. Pause and the step keys let a reader take the beats at their own pace.
 */
export function PlaybackStrip({
  playback,
  ctx,
  idle,
  summaryTitle,
  quietText,
  shortcuts = true,
}: PlaybackStripProps) {
  const { beat, current, beatIndex, last, playing, paused, skip, replay } = playback;
  const focus = useFocusHandoff();
  const group = 'Battle';
  useShortcut({
    id: 'combat.playback.skip',
    keys: PLAYBACK_KEYS.skip,
    label: 'Skip round playback',
    group,
    enabled: shortcuts && playing,
    run: skip,
  });
  useShortcut({
    id: 'combat.playback.pause',
    keys: PLAYBACK_KEYS.pause,
    label: paused ? 'Resume round playback' : 'Pause round playback',
    group,
    enabled: shortcuts && playing,
    run: playback.togglePause,
  });
  useShortcut({
    id: 'combat.playback.forward',
    keys: PLAYBACK_KEYS.forward,
    label: 'Step forward one beat',
    group,
    enabled: shortcuts && playing,
    run: playback.stepForward,
  });
  useShortcut({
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
              key={`${current.seq}-${beatIndex}`}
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
        <StripText>
          <div className={styles.stripLive} role="status" aria-live="polite" aria-atomic="true">
            <BeatText beat={beat} className={styles.stripText} key={`${current.seq}-${beatIndex}`} />
          </div>
        </StripText>
        <PlaybackControls playback={playback} focus={focus} />
      </div>
    );
  }

  if (last !== null) {
    const chips = digestChips(last.digest, ctx);
    const finalLine = last.beats.at(-1)?.lines.at(-1)?.text ?? (quietText ? quietText(last) : null);
    const round = last.digest.round;
    // An entry with nothing to say gets no box at all.
    if (chips.length === 0 && !finalLine) return idle === null ? null : <IdleStrip text={idle} />;
    const title = summaryTitle ?? (round !== null ? `Round ${round} result` : 'Result');
    return (
      <div className={styles.strip}>
        <div className={styles.stripDie} aria-hidden="true">
          <Icon name="battle" size={20} />
        </div>
        <StripText>
          <div className={styles.stripLive} role="status" aria-live="polite" aria-atomic="true">
            <div className={styles.stripText}>
              <SectionLabel level="none">{title}</SectionLabel>
              {chips.length > 0 ? (
                <ul className={styles.chips}>
                  {chips.map((chip) => (
                    <li
                      key={chip.text}
                      className={cx(
                        styles.chip,
                        chip.tone === 'good' && styles.chipGood,
                        chip.tone === 'bad' && styles.chipBad,
                      )}
                    >
                      {chip.text}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={styles.stripSub}>{finalLine}</p>
              )}
            </div>
          </div>
        </StripText>
        {last.beats.length > 0 && <ReplayControl replay={replay} focus={focus} />}
      </div>
    );
  }

  if (idle === null) return null;
  return <IdleStrip text={idle} />;
}

/**
 * Text drawn by CSS from an attribute, so it takes room on screen without being in the document's text. A control
 * keeps the width of its widest form with it, and a search for the text on screen never matches it.
 */
function GhostText({ text }: { text: string }) {
  return <span className={styles.ghostText} data-text={text} />;
}

/**
 * The strip's text, which scrolls inside the strip when it runs longer than the board's fixed strip can show. While
 * it overflows, it takes keyboard focus, so a keyboard user can scroll it too. A screen reader reads the whole
 * line from the live region inside it either way.
 */
function StripText({ children }: { children: ReactNode }) {
  const node = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    const element = node.current;
    if (!element) return;
    if (typeof ResizeObserver === 'undefined') return;
    // The observer reports each element once as it starts to watch it, and again whenever its size changes.
    const observer = new ResizeObserver(() => setOverflows(element.scrollHeight > element.clientHeight + 1));
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
  });
  return (
    <div ref={node} className={styles.stripBody} tabIndex={overflows ? 0 : undefined}>
      {children}
    </div>
  );
}

/** A beat's lines: the first line, up to two more, a count of the rest, and the first line's dice. */
function BeatText({ beat, className }: { beat: Beat; className: string | undefined }) {
  const [first, ...rest] = beat.lines;
  return (
    <div className={className}>
      {first && (
        <p
          className={cx(
            styles.stripLine,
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
      {rest.slice(0, 2).map((line, i) => (
        <p key={i} className={styles.stripSub}>
          {line.text}
        </p>
      ))}
      {rest.length > 2 && <p className={styles.stripSub}>And {rest.length - 2} more.</p>}
      {first?.detail && <p className={styles.stripDetail}>{first.detail}</p>}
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
      <Button
        ref={button}
        size={phone ? 'md' : 'sm'}
        variant="ghost"
        icon="rotate"
        tooltip="Play the last round again from its first beat"
        onClick={replay}
      >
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
        disabledReason="This is the first beat, so there's nothing to step back to."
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
        tooltip="Skip to the end of the round"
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
          tooltip="Choose how fast rounds play back on your screen"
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

function IdleStrip({ text }: { text: string }) {
  return (
    <div className={cx(styles.strip, styles.stripIdle)}>
      <div className={styles.stripDie} aria-hidden="true">
        <Icon name="hourglass" size={18} />
      </div>
      <div className={styles.stripLive} role="status" aria-live="polite" aria-atomic="true">
        <p className={styles.stripSub}>{text}</p>
      </div>
    </div>
  );
}
