/**
 * Interface state of the battle on the grid that the stage, the Battle tab, and the action bar share: the selected
 * member, the refusal on screen, whether playback runs, and which declare rows are open. It lives apart from the
 * game state because it belongs to this browser.
 */
import { create } from 'zustand';
import type { Board, Square } from './board';

interface TacticalUiState {
  /** The member the person selected, who may be another person's. */
  selected: string | null;
  setSelected: (id: string | null) => void;
  /** The refusal of the last command, shown at the top of the turn panel until the next command or selection. */
  refusal: { text: string; id: number } | null;
  setRefusal: (text: string | null) => void;
  /** Set after a command is accepted, so the selection moves on once the new turn previews arrive. */
  reselect: boolean;
  setReselect: (reselect: boolean) => void;
  /** Whether playback shows a monster's turn now. */
  monstersActing: boolean;
  setMonstersActing: (acting: boolean) => void;
  /** The members whose "nothing this round" row is open to change again. */
  editing: readonly string[];
  setEditing: (id: string, editing: boolean) => void;
  /** The board on the stage, for the keys and the buttons that move its camera, or `null` while none is mounted. */
  board: Board | null;
  setBoard: (board: Board | null) => void;
  /** Whether the camera follows the fight, as the view controls show. */
  follow: boolean;
  setFollow: (follow: boolean) => void;
  /**
   * Where the end of the battle stands. The stage keeps the board once the last round has played (`waiting`, for
   * the shell to move on to the mode that follows), and under the summary (`summary`) until it closes, and then
   * the map returns.
   */
  ended: false | 'waiting' | 'summary';
  setEnded: (ended: false | 'waiting' | 'summary') => void;
  /** The square the board highlights for a control the person is on, such as an exit's button, or `null`. */
  previewSquare: Square | null;
  setPreviewSquare: (square: Square | null) => void;
  /** What a screen reader hears that the board itself doesn't say: the selection, a turn, or a refusal. */
  announcement: { text: string; assertive: boolean; id: number } | null;
  announce: (text: string, assertive?: boolean) => void;
}

let counter = 0;

export const useTacticalUi = create<TacticalUiState>()((set) => ({
  selected: null,
  setSelected: (selected) => set({ selected, refusal: null }),
  refusal: null,
  setRefusal: (text) => set({ refusal: text === null ? null : { text, id: ++counter } }),
  reselect: false,
  setReselect: (reselect) => set({ reselect }),
  monstersActing: false,
  setMonstersActing: (monstersActing) =>
    set((state) => (state.monstersActing === monstersActing ? state : { monstersActing })),
  editing: [],
  setEditing: (id, editing) =>
    set((state) => ({
      editing: editing ? [...new Set([...state.editing, id])] : state.editing.filter((entry) => entry !== id),
    })),
  board: null,
  setBoard: (board) => set({ board }),
  follow: false,
  setFollow: (follow) => set({ follow }),
  ended: false,
  setEnded: (ended) => set({ ended }),
  previewSquare: null,
  setPreviewSquare: (previewSquare) => set({ previewSquare }),
  announcement: null,
  announce: (text, assertive = false) => set({ announcement: { text, assertive, id: ++counter } }),
}));

/** Resets the shared state, when the battle ends and in tests. */
export function resetTacticalUi(): void {
  useTacticalUi.setState({
    selected: null,
    refusal: null,
    reselect: false,
    monstersActing: false,
    editing: [],
    follow: false,
    ended: false,
    previewSquare: null,
    announcement: null,
  });
}
