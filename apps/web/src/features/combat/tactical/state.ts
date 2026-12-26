/**
 * Interface state of the battle on the grid that the stage, the Battle tab, and the action bar share: the selected
 * member, the refusal on screen, whether playback runs, and which declare rows are open. It lives apart from the
 * game state because it belongs to this browser.
 */
import type { TacticalDeclarationBody } from '@bxvtt/shared/protocol';
import { create } from 'zustand';
import type { Board, Square } from './board';

/** A guard against a gaze, as a declaration names it. */
export type GazeGuard = NonNullable<TacticalDeclarationBody['gaze_defense']>;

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
  /**
   * The guard against a gaze that this person chose in each member's turn panel, in a game with no referee. A member who
   * isn't here keeps the guard of the last round.
   */
  guards: Readonly<Record<string, GazeGuard | null>>;
  setGuard: (id: string, guard: GazeGuard | null) => void;
  /** The guards each member could use at the last declare step, because the game lists them only between rounds. */
  guardChoices: Readonly<Record<string, readonly GazeGuard[]>>;
  setGuardChoices: (choices: Readonly<Record<string, readonly GazeGuard[]>>) => void;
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
  announcement: Announcement | null;
  announce: (text: string, assertive?: boolean) => void;
  /**
   * Announces a turn that the game plays for a confused member. With reduced motion or after a skip, the next
   * announcement can follow in the same moment, and a screen reader would never hear this one. That announcement
   * then begins with this text.
   */
  announceTurn: (text: string) => void;
  /**
   * Announces what an act of the player's did when the game's answer also starts another turn in the same moment. The
   * text comes before what was announced in that moment, and before the next announcement.
   */
  announceResult: (text: string) => void;
}

interface Announcement {
  text: string;
  assertive: boolean;
  id: number;
  /** When it was announced, in `performance.now()` milliseconds. */
  at: number;
  /** When a text that the next announcement mustn't replace was announced, or `null` for anything else. */
  turnAt: number | null;
}

/** Announcements this many milliseconds apart are in the same moment, when one mustn't replace the other. */
const SAME_MOMENT_MS = 250;

/** Whether an announcement follows such a text in the same moment, so it has to include that text. */
function followsTurn(before: Announcement | null): before is Announcement {
  return before !== null && before.turnAt !== null && performance.now() - before.turnAt < SAME_MOMENT_MS;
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
  guards: {},
  setGuard: (id, guard) => set((state) => ({ guards: { ...state.guards, [id]: guard } })),
  guardChoices: {},
  setGuardChoices: (guardChoices) => set({ guardChoices }),
  board: null,
  setBoard: (board) => set({ board }),
  follow: false,
  setFollow: (follow) => set({ follow }),
  ended: false,
  setEnded: (ended) => set({ ended }),
  previewSquare: null,
  setPreviewSquare: (previewSquare) => set({ previewSquare }),
  announcement: null,
  announce: (text, assertive = false) =>
    set(({ announcement: before }) => ({
      announcement: followsTurn(before)
        ? {
            text: `${before.text} ${text}`,
            assertive,
            id: ++counter,
            at: performance.now(),
            turnAt: before.turnAt,
          }
        : { text, assertive, id: ++counter, at: performance.now(), turnAt: null },
    })),
  announceTurn: (text) =>
    set(({ announcement: before }) => ({
      announcement: {
        text: followsTurn(before) ? `${before.text} ${text}` : text,
        assertive: false,
        id: ++counter,
        at: performance.now(),
        turnAt: performance.now(),
      },
    })),
  announceResult: (text) =>
    set(({ announcement: before }) => ({
      announcement: {
        text:
          before !== null && performance.now() - before.at < SAME_MOMENT_MS ? `${text} ${before.text}` : text,
        assertive: false,
        id: ++counter,
        at: performance.now(),
        turnAt: performance.now(),
      },
    })),
}));

/** Resets the shared state, when the battle ends and in tests. */
export function resetTacticalUi(): void {
  useTacticalUi.setState({
    selected: null,
    refusal: null,
    reselect: false,
    monstersActing: false,
    editing: [],
    guards: {},
    guardChoices: {},
    follow: false,
    ended: false,
    previewSquare: null,
    announcement: null,
  });
}
