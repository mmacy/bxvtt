/**
 * The mode the play screen shows, which can lag the game's mode while the last round of a fight plays back: when a
 * battle ends, however it ends, the shell keeps the battle on screen while this browser plays the last round, and
 * only then shows what follows, such as exploring with the fight's summary, a pursuit, or the end screen. It keeps an
 * encounter the same way while the rounds of a chase that ended it play. The hold
 * is this browser's alone: nothing about it reaches the server or another browser. A feature that lays itself out
 * by mode, such as the map chrome or the action bar, reads `useShownMode()` so it matches what the shell shows.
 *
 * ```tsx
 * const mode = useShownMode();
 * const combat = mode === 'encounter' || mode === 'battle' || mode === 'tactical';
 * ```
 */
import { createContext, createElement, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { isChaseEntry } from './chase';
import { useCombatStage } from './combatStage';
import { moveHold } from './fightMove';
import { useReduceMotion } from './preferences';
import { useTableStore } from './table/context';
import { useGameMode, useRevision } from './table/hooks';
import type { TableState } from './table/store';

/** How long the shell waits for playback to start after the game ends, in milliseconds. */
export const END_GRACE_MS = 1500;
/**
 * The longest the shell holds the battle on screen while playback runs without moving on to another beat, in
 * milliseconds. The longest beat lasts about 9.4 seconds (3.5 seconds of reading and a 1.2-second hold, at the
 * very slow speed), so a playback that goes this long without a new beat has stopped reporting.
 */
export const END_STALL_MS = 15_000;

/** Whether a mode is the end of a game: the party has fallen, has won, or has left the adventure. */
export function isEndedMode(mode: string | null): boolean {
  return mode === 'game_over' || mode === 'victory' || mode === 'left';
}

/** Whether the mode is a battle, on the grid or not. */
function isBattle(mode: string | null): boolean {
  return mode === 'battle' || mode === 'tactical';
}

function isFight(mode: string | null): boolean {
  return mode === 'encounter' || isBattle(mode);
}

/**
 * Whether a change of mode holds the old one on screen: a battle that ends, whatever follows it, and an encounter
 * that ends the game.
 *
 * @param previous - The mode before the change.
 * @param mode - The mode after it.
 */
export function holdsMode(previous: string | null, mode: string | null): boolean {
  // A game that goes away, as when the table returns to its lobby, leaves nothing to hold.
  if (previous === mode || mode === null) return false;
  return isBattle(previous) || (isEndedMode(mode) && isFight(previous));
}

/**
 * Whether the game's entry at `revision` ended a battle in a round: `true` when it has a `battle_ended` event,
 * `false` when it has none, as when the referee ends the encounter, and `null` while the entry hasn't arrived.
 *
 * @param state - The table store's state.
 * @param revision - The revision the battle left `battle` at.
 * @param session - The game's session, since a restored save starts another one with its own revisions.
 */
export function roundEndedBattle(
  state: Pick<TableState, 'feed'>,
  revision: number,
  session: string | null,
): boolean | null {
  const entry = state.feed.findLast(
    (e) => e.kind === 'game' && e.revision === revision && e.session_id === session,
  );
  if (entry === undefined || entry.kind !== 'game') return null;
  return entry.events.some((e) => e.event_type === 'battle_ended');
}

/**
 * Whether the game's entry at `revision` has rounds of a chase for the encounter's panel to play, or `null` while the
 * entry hasn't arrived.
 */
export function entryPlaysChase(
  state: Pick<TableState, 'feed'>,
  revision: number | null,
  session: string | null,
): boolean | null {
  const entry = state.feed.findLast(
    (e) => e.kind === 'game' && e.revision === revision && e.session_id === session,
  );
  return entry?.kind === 'game' ? isChaseEntry(entry) : null;
}

/**
 * The mode to show: the game's mode, or the fight's mode while the round that ended the fight plays back. The
 * hold ends when playback stops (it finished, or the viewer skipped it), when playback hasn't started within
 * {@link END_GRACE_MS}, when a running playback goes {@link END_STALL_MS} without a new beat, or when the game's
 * revision moves past the one that ended the fight, because someone has acted since. A battle that ends without a
 * round, such as when the referee ends the encounter or restores a save, has no last round to play, so it holds
 * nothing. While the viewer has paused, the hold lasts until they resume or skip.
 *
 * An encounter that ends in a chase, or turns into a battle in one, is held the same way until its rounds have played.
 * With reduced motion they don't play by themselves, so nothing is held.
 *
 * A battle by range that moves to the grid is held while its last round plays, and `moveHold` says when there is one.
 */
export function useHeldMode(): string | null {
  const mode = useGameMode();
  const revision = useRevision();
  const playing = useCombatStage((s) => s.playing);
  const paused = useCombatStage((s) => s.paused);
  const beat = useCombatStage((s) => s.beat);
  const session = useTableStore((s) => s.game?.session_id ?? null);
  const feed = useTableStore((s) => s.feed);
  const chased = useTableStore((s) => s.game?.view.encounter?.pursuit_gap_feet != null);
  const fleeing = useTableStore((s) => s.pendingCommand === 'evade');
  const reduce = useReduceMotion();
  const [previous, setPrevious] = useState({ mode, session, chased });
  const [held, setHeld] = useState<{ mode: string | null; revision: number | null } | null>(null);
  const heldRevision = isBattle(held?.mode ?? null) ? (held?.revision ?? null) : null;
  const byRound = useTableStore((s) =>
    heldRevision === null ? null : roundEndedBattle(s, heldRevision, session),
  );
  // Whether the entry that ended the encounter plays a chase, or `null` before it arrives.
  const chase = useTableStore((s) => entryPlaysChase(s, held?.revision ?? revision, session));
  const heldEncounter = held?.mode === 'encounter';
  // What the range board has to play of a fight that is on the grid.
  const move = useTableStore((s) => (reduce ? 'none' : moveHold(s)));
  const toGrid = mode === 'tactical';
  const started = useRef(0);
  const sawPlayback = useRef(false);

  // A battle that ends, or a fight that ends the game, holds the fight on screen. Any other change of mode ends a
  // hold, and so does any command after the one that ended the fight.
  // A restored save is another game, so nothing of the old one stays on screen.
  if (mode !== previous.mode || session !== previous.session) {
    setPrevious({ mode, session, chased });
    // The game can arrive before its entry. Then what the party was doing says whether a chase is on its way.
    const plays =
      previous.mode === 'encounter' &&
      mode !== null &&
      !reduce &&
      (entryPlaysChase({ feed }, revision, session) ?? (previous.chased || fleeing));
    setHeld(
      session === previous.session &&
        (plays || (toGrid && previous.mode === 'battle' ? move !== 'none' : holdsMode(previous.mode, mode)))
        ? { mode: previous.mode, revision }
        : null,
    );
  } else if (held !== null && revision !== null && held.revision !== null && revision > held.revision) {
    setHeld(null);
  } else if (held?.mode === 'battle' && toGrid) {
    if (move === 'none') setHeld(null);
  } else if (byRound === false || (heldEncounter && !isEndedMode(mode) && chase === false)) {
    setHeld(null);
  } else if (chased !== previous.chased) {
    setPrevious({ mode, session, chased });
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
    // The flight that began a chase can end its playback before the entry with the rest of the chase arrives.
    const over = sawPlayback.current && !(heldEncounter && chase === null);
    const wait = playing ? END_STALL_MS : over ? 0 : END_GRACE_MS - elapsed;
    const timer = setTimeout(() => setHeld(null), Math.max(0, wait));
    return () => clearTimeout(timer);
  }, [held, heldEncounter, chase, playing, paused, beat]);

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

/** Whether the screen still shows an encounter that the game has left, while the chase that ended it plays. */
export function useEncounterHeld(): boolean {
  const shown = useShownMode();
  const mode = useGameMode();
  return shown === 'encounter' && mode !== 'encounter';
}
