/**
 * Interface state of the frame around a battle on the grid: the monsters' account, the combatant whose turn is
 * playing, whether the phone's battle sheet is expanded, and the last round's order for the strip. It lives apart
 * from `state.ts` because it belongs to the order strip, the account, and the sheet.
 */
import type { GameEvent } from '@bxvtt/shared/protocol';
import type { ConfusedTurn } from '@bxvtt/shared/text';
import { create } from 'zustand';
import type { Strip } from './order';

interface FrameState {
  /** What the monsters did in the last command that ran their turns, until it is closed or the round moves on. */
  account: { lines: string[]; id: number } | null;
  showAccount: (lines: string[]) => void;
  closeAccount: () => void;
  /** The monster, or the confused member, whose turn the game plays on the board now, or `null`. */
  playingTurn: string | null;
  setPlayingTurn: (id: string | null) => void;
  /** The turn that the game plays for a confused member on the board now, or `null`. Nobody gives an order in it. */
  confusedTurn: ConfusedTurn | null;
  startConfusedTurn: (turn: ConfusedTurn) => void;
  /** Whether the battle sheet is open to its expanded height, on a screen narrower than the dock. */
  sheetExpanded: boolean;
  setSheetExpanded: (expanded: boolean) => void;
  /** The last round's order, which the strip greys between rounds. */
  lastStrip: Strip | null;
  setLastStrip: (strip: Strip | null) => void;
}

let counter = 0;

export const useFrame = create<FrameState>()((set) => ({
  account: null,
  showAccount: (lines) => set({ account: lines.length === 0 ? null : { lines, id: ++counter } }),
  closeAccount: () => set({ account: null }),
  playingTurn: null,
  setPlayingTurn: (playingTurn) =>
    set((state) =>
      state.playingTurn === playingTurn && state.confusedTurn === null
        ? state
        : { playingTurn, confusedTurn: null },
    ),
  confusedTurn: null,
  startConfusedTurn: (confusedTurn) => set({ confusedTurn, playingTurn: confusedTurn.id }),
  sheetExpanded: false,
  setSheetExpanded: (sheetExpanded) => set({ sheetExpanded }),
  lastStrip: null,
  setLastStrip: (lastStrip) => set({ lastStrip }),
}));

/** Resets the frame's state, when the stage mounts or unmounts, when the table or its session changes, and in tests. */
export function resetFrame(): void {
  useFrame.setState({
    account: null,
    playingTurn: null,
    confusedTurn: null,
    sheetExpanded: false,
    lastStrip: null,
  });
}

/**
 * Tracks whose turn plays: a monster's turn starting names it, and a member's turn starting or ending clears it. Playback
 * calls it for each event as it starts, and then names a confused member whose turn the game plays itself.
 */
export function trackTurn(event: GameEvent): void {
  if (event.event_type !== 'tactical_turn') return;
  const member = event.combatant_id.startsWith('character-');
  if (event.code === 'tactical.turn.started')
    useFrame.getState().setPlayingTurn(member ? null : event.combatant_id);
  else if (event.code === 'tactical.turn.ended' && member) useFrame.getState().setPlayingTurn(null);
}
