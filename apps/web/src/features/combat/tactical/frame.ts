/**
 * Interface state of the frame around a battle on the grid: the monsters' account, the combatant whose turn is
 * playing, whether the phone's battle sheet is expanded, and the game from before the turns that the board plays. It lives apart from `state.ts` because it belongs to the order strip, the account, and
 * the sheet.
 */
import type { GameEvent, GameState, TacticalState } from '@bxvtt/shared/protocol';
import type { ConfusedTurn } from '@bxvtt/shared/text';
import { create } from 'zustand';
import type { HeldParty } from '../people';
import { playedTurn, type PlayedTurns } from './order';

/** The game at one revision, with the tactical state that belongs to it. */
export interface GameMoment {
  game: GameState;
  tactical: TacticalState | null;
  /** The same game's party, as the people hooks read it. */
  party: HeldParty;
}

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
  /**
   * The game from before a command that passed the turn, until the board has played it, or `null` when no such command is
   * left. The panel, the strip, and the action bar show it, as {@link heldGame} says.
   */
  before: GameMoment | null;
  setBefore: (before: GameMoment | null) => void;
  /** The turns of the entry on the board that have played so far, which the strip adds to the game from before it. */
  played: PlayedTurns | null;
  setPlayed: (played: PlayedTurns | null) => void;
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
  before: null,
  setBefore: (before) => set((state) => (state.before === before ? state : { before })),
  played: null,
  setPlayed: (played) => set((state) => (state.played === played ? state : { played })),
}));

/**
 * The game that the panel, the strip, and the action bar hold until the board has played a turn that passed, or `null` when
 * they show the table's own. A game from another session, or from after a save that was restored, holds nothing.
 */
export function heldGame(before: GameMoment | null, live: GameState | null): GameMoment | null {
  if (before === null || live === null) return null;
  return before.game.session_id === live.session_id && before.game.revision <= live.revision ? before : null;
}

/** Resets the frame's state, when the stage mounts or unmounts, when the table or its session changes, and in tests. */
export function resetFrame(): void {
  useFrame.setState({
    account: null,
    playingTurn: null,
    confusedTurn: null,
    sheetExpanded: false,
    before: null,
    played: null,
  });
}

/**
 * Tracks the turns that play, and whose turn it is: a monster's turn starting names it, and a member's turn starting or ending clears it. Playback
 * calls it for each event as it starts, and then names a confused member whose turn the game plays itself.
 */
export function trackTurn(event: GameEvent): void {
  const { played, setPlayed } = useFrame.getState();
  setPlayed(playedTurn(played, event));
  if (event.event_type !== 'tactical_turn') return;
  const member = event.combatant_id.startsWith('character-');
  if (event.code === 'tactical.turn.started')
    useFrame.getState().setPlayingTurn(member ? null : event.combatant_id);
  else if (event.code === 'tactical.turn.ended' && member) useFrame.getState().setPlayingTurn(null);
}
