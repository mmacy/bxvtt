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
  /** The member whose card is open under their row, while the panel shows the selected member's turn, or `null`. */
  card: string | null;
  /** Opens a member's card under their row in place of any other, or closes it when it's open. */
  toggleCard: (id: string) => void;
  closeCard: () => void;
  /** The refusal of the last command, shown at the top of the turn panel until the next command or selection. */
  refusal: { text: string; id: number } | null;
  /** Shows a refusal, or clears it as a command goes out. Either way the last command's result is over. */
  setRefusal: (text: string | null) => void;
  /**
   * What **Act last** did, for the folded battle sheet, or `null`. The sheet says it only once `said` is set,
   * because the order strip doesn't show the member's new place (see {@link useDelayResult}).
   */
  result: { memberId: string; text: string; said: boolean } | null;
  setResult: (result: { memberId: string; text: string } | null) => void;
  sayResult: () => void;
  /** Set after a command is accepted, so the selection moves on once the new turn previews arrive. */
  reselect: boolean;
  setReselect: (reselect: boolean) => void;
  /** Whether playback shows a monster's turn now. */
  monstersActing: boolean;
  setMonstersActing: (acting: boolean) => void;
  /** The members whose "declared nothing" row is open to change again. */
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
  /** Whether the board shows the whole battlefield, as the view controls show. */
  whole: boolean;
  setWhole: (whole: boolean) => void;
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
  /**
   * Announces a text. Give the revision of the game that it's about when the text can follow a command's result in the
   * same moment, so {@link TacticalUiState.announceResult} joins the two.
   */
  announce: (text: string, assertive?: boolean, revision?: number | null) => void;
  /**
   * Announces a turn that the game plays for a confused member. With reduced motion or after a skip, the next
   * announcement can follow in the same moment, and a screen reader would never hear this one. That announcement
   * then begins with this text.
   */
  announceTurn: (text: string) => void;
  /**
   * Announces what an accepted command did. The game's answer can start another turn in the same moment, and one text
   * would replace the other. So the texts about one revision join, with this one first.
   */
  announceResult: (text: string, revision: number) => void;
}

interface Announcement {
  text: string;
  assertive: boolean;
  id: number;
  /** When it was announced, in `performance.now()` milliseconds. */
  at: number;
  /** Whether the next announcement in the same moment joins this one and doesn't replace it. */
  stays: boolean;
  /** The revision of the game that it's about, when only an announcement about the same one may join it. */
  revision: number | null;
}

let counter = 0;

/** Announcements this many milliseconds apart are in the same moment. */
const SAME_MOMENT_MS = 250;

const sameMoment = (before: Announcement | null): before is Announcement =>
  before !== null && performance.now() - before.at < SAME_MOMENT_MS;

/** The announcement that a text makes after another one: joined to it when that one has to stay, and alone otherwise. */
function following(
  before: Announcement | null,
  next: { text: string; assertive: boolean; stays: boolean; revision: number | null },
): Announcement {
  const joins =
    sameMoment(before) && before.stays && (before.revision === null || before.revision === next.revision);
  return {
    ...next,
    text: joins ? `${before.text} ${next.text}` : next.text,
    stays: joins || next.stays,
    id: ++counter,
    at: performance.now(),
  };
}

export const useTacticalUi = create<TacticalUiState>()((set) => ({
  selected: null,
  setSelected: (selected) =>
    set((state) => ({ selected, refusal: null, card: state.selected === selected ? state.card : null })),
  card: null,
  toggleCard: (id) => set((state) => ({ card: state.card === id ? null : id })),
  closeCard: () => set({ card: null }),
  refusal: null,
  setRefusal: (text) => set({ refusal: text === null ? null : { text, id: ++counter }, result: null }),
  result: null,
  setResult: (result) => set({ result: result === null ? null : { ...result, said: false } }),
  sayResult: () => set(({ result }) => ({ result: result && { ...result, said: true } })),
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
  // Each battle has a board of its own, which decides what its switch shows.
  setBoard: (board) => set({ board, whole: board?.whole ?? true }),
  whole: true,
  setWhole: (whole) => set({ whole }),
  ended: false,
  setEnded: (ended) => set({ ended }),
  previewSquare: null,
  setPreviewSquare: (previewSquare) => set({ previewSquare }),
  announcement: null,
  announce: (text, assertive = false, revision = null) =>
    set(({ announcement }) => ({
      announcement: following(announcement, { text, assertive, stays: false, revision }),
    })),
  announceTurn: (text) =>
    set(({ announcement }) => ({
      announcement: following(announcement, { text, assertive: false, stays: true, revision: null }),
    })),
  announceResult: (text, revision) =>
    set(({ announcement: before }) => {
      const next = { text, assertive: false, stays: true, revision };
      return {
        announcement:
          sameMoment(before) && before.revision === revision
            ? { ...before, ...next, text: `${text} ${before.text}`, id: ++counter, at: performance.now() }
            : following(before, next),
      };
    }),
}));

/** Resets the shared state, when the battle ends and in tests. */
export function resetTacticalUi(): void {
  useTacticalUi.setState({
    selected: null,
    card: null,
    refusal: null,
    result: null,
    reselect: false,
    monstersActing: false,
    editing: [],
    guards: {},
    guardChoices: {},
    whole: true,
    ended: false,
    previewSquare: null,
    announcement: null,
  });
}
