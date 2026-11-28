/**
 * The mode the play screen shows, which can lag the game's mode while the last round of a fight plays back: when a
 * battle ends, however it ends, the shell keeps the battle on screen while this browser plays the last round, and
 * only then shows what follows, such as exploring with the fight's summary, a pursuit, or the end screen. The hold
 * is this browser's alone: nothing about it reaches the server or another browser. A feature that lays itself out
 * by mode, such as the map chrome or the action bar, reads `useShownMode()` so it matches what the shell shows.
 *
 * ```tsx
 * const mode = useShownMode();
 * const combat = mode === 'encounter' || mode === 'battle';
 * ```
 */
import { createContext, createElement, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useCombatStage } from './combatStage';
import { useGameMode, useRevision } from './table/hooks';

/** How long the shell waits for playback to start after the game ends, in milliseconds. */
export const END_GRACE_MS = 1500;
/**
 * The longest the shell holds the battle on screen while playback runs without moving on to another beat, in
 * milliseconds. The longest beat lasts about 9.4 seconds (3.5 seconds of reading and a 1.2-second hold, at the
 * very slow speed), so a playback that goes this long without a new beat has stopped reporting.
 */
export const END_STALL_MS = 15_000;

function isEnded(mode: string | null): boolean {
  return mode === 'game_over' || mode === 'victory';
}

function isFight(mode: string | null): boolean {
  return mode === 'encounter' || mode === 'battle';
}

/**
 * Whether a change of mode holds the old one on screen: a battle that ends, whatever follows it, and an encounter
 * that ends the game.
 *
 * @param previous - The mode before the change.
 * @param mode - The mode after it.
 */
export function holdsMode(previous: string | null, mode: string | null): boolean {
  if (previous === mode) return false;
  return previous === 'battle' || (isEnded(mode) && isFight(previous));
}

/**
 * The mode to show: the game's mode, or the fight's mode while the round that ended the fight plays back. The
 * hold ends when playback stops (it finished, or the viewer skipped it), when playback hasn't started within
 * {@link END_GRACE_MS}, when a running playback goes {@link END_STALL_MS} without a new beat, or when the game's
 * revision moves past the one that ended the fight, because someone has acted since. While the viewer has paused,
 * the hold lasts until they resume or skip.
 */
export function useHeldMode(): string | null {
  const mode = useGameMode();
  const revision = useRevision();
  const playing = useCombatStage((s) => s.playing);
  const paused = useCombatStage((s) => s.paused);
  const beat = useCombatStage((s) => s.beat);
  const [previous, setPrevious] = useState(mode);
  const [held, setHeld] = useState<{ mode: string | null; revision: number | null } | null>(null);
  const started = useRef(0);
  const sawPlayback = useRef(false);

  // A battle that ends, or a fight that ends the game, holds the fight on screen. Any other change of mode ends a
  // hold, and so does any command after the one that ended the fight.
  if (mode !== previous) {
    setPrevious(mode);
    setHeld(holdsMode(previous, mode) ? { mode: previous, revision } : null);
  } else if (held !== null && revision !== null && held.revision !== null && revision > held.revision) {
    setHeld(null);
  }

  useEffect(() => {
    if (held === null) return;
    if (started.current === 0) {
      started.current = performance.now();
      sawPlayback.current = false;
    }
    const elapsed = performance.now() - started.current;
    if (playing) sawPlayback.current = true;
    // A viewer who paused on the last round reads it at their own pace.
    if (playing && paused) return;
    // Each new beat restarts the wait, so the hold lasts as long as the playback keeps moving.
    const wait = playing ? END_STALL_MS : sawPlayback.current ? 0 : END_GRACE_MS - elapsed;
    const timer = setTimeout(() => setHeld(null), Math.max(0, wait));
    return () => clearTimeout(timer);
  }, [held, playing, paused, beat]);

  useEffect(() => {
    if (held === null) started.current = 0;
  }, [held]);

  return held === null ? mode : held.mode;
}

const ShownModeContext = createContext<string | null | undefined>(undefined);

/** Shares the shown mode with the parts of the shell, so the top bar and the stage agree. */
export function ShownModeProvider({ mode, children }: { mode: string | null; children: ReactNode }) {
  return createElement(ShownModeContext.Provider, { value: mode }, children);
}

/**
 * The mode the play screen shows: the game's mode, or the fight's mode while the shell holds the end screen back
 * for the last round's playback. Outside the play screen, it is the game's mode.
 */
export function useShownMode(): string | null {
  const shown = useContext(ShownModeContext);
  const mode = useGameMode();
  return shown === undefined ? mode : shown;
}
