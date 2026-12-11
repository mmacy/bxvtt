/**
 * A pick on the board (spec 3.6): choosing one target, several targets, or the square an area is aimed at for a
 * spell or an item. The pick, the menu of choices at a square, and the confirmation that waits for a yes live here,
 * apart from the battle's own interface state, because they belong to this browser and to this one member's turn.
 */
import type { TacticalMagicOption } from '@bxvtt/shared/bxapi';
import type { TacticalActionBody, TacticalAreaResult } from '@bxvtt/shared/protocol';
import { joinList, entityName, type TextContext } from '@bxvtt/shared/text';
import { create } from 'zustand';
import { why } from './actions';
import type { Square } from './board';
import { keyOfSquare } from './board/util';
import type { Confirmation } from './confirm';

export type PickKind = 'target' | 'multi' | 'aim';

export interface Pick {
  kind: PickKind;
  memberId: string;
  option: TacticalMagicOption;
  /** The spell or item the heading names, such as "Sleep" or "torch". */
  name: string;
  /** The action the pick builds on: the option's own fields, with no targets and no aim. */
  base: TacticalActionBody;
  /** The creatures a target or a multi-target pick may choose, from the option. Empty for an aim. */
  candidates: readonly string[];
  /** For several targets: how many, or `null` for as many as the spell takes. */
  want: number | null;
  /** Whether a creature may be chosen again, as a spell with one missile for each target allows. */
  repeat: boolean;
  /** The creatures chosen, in the order chosen. */
  picks: readonly string[];
  /** For an area that runs as a line: the square it starts on, once chosen. */
  start: Square | null;
  /** How an aim is placed, from the option. */
  aimKind: 'point' | 'line' | 'direction' | null;
}

/** The menu of every choice at a place, anchored at a point of the window. */
export interface SquareMenu {
  place: { square: Square | null; cell: Square | null; exitEdge: string | null; tokenId: string | null };
  at: readonly [number, number];
}

interface PickState {
  pick: Pick | null;
  startPick: (pick: Pick) => void;
  cancelPick: () => void;
  setPicks: (picks: readonly string[]) => void;
  setStart: (start: Square | null) => void;
  /** The square the aim is on: the pointer's last square on the board, or the keyboard cursor's. */
  aim: Square | null;
  setAim: (aim: Square | null) => void;
  menu: SquareMenu | null;
  openMenu: (menu: SquareMenu | null) => void;
  confirmation: Confirmation | null;
  ask: (confirmation: Confirmation | null) => void;
  /** The latest answer of the area preview, by the key of the action it was asked for. */
  area: { key: string; result: TacticalAreaResult | null; failed: boolean } | null;
  setArea: (area: PickState['area']) => void;
}

export const usePickState = create<PickState>()((set) => ({
  pick: null,
  startPick: (pick) => set({ pick, aim: null, area: null }),
  cancelPick: () => set({ pick: null, aim: null, area: null }),
  setPicks: (picks) => set((state) => (state.pick ? { pick: { ...state.pick, picks } } : state)),
  setStart: (start) => set((state) => (state.pick ? { pick: { ...state.pick, start } } : state)),
  aim: null,
  setAim: (aim) =>
    set((state) => {
      const was = state.aim;
      if (was === aim || (was !== null && aim !== null && keyOfSquare(was) === keyOfSquare(aim)))
        return state;
      return { aim };
    }),
  menu: null,
  openMenu: (menu) => set({ menu }),
  confirmation: null,
  ask: (confirmation) => set({ confirmation }),
  area: null,
  setArea: (area) => set({ area }),
}));

/** Clears the pick, the menu, and the confirmation, when the battle ends and in tests. */
export function resetPickState(): void {
  usePickState.setState({ pick: null, aim: null, menu: null, confirmation: null, area: null });
}

// The area preview's action ---------------------------------------------------------------------------------

/**
 * The action to ask the area preview about, or `null` while the pick lacks what the preview needs: an aim, the second
 * square of a line, or a first chosen target.
 */
export function areaAction(pick: Pick | null, aim: Square | null): TacticalActionBody | null {
  if (!pick) return null;
  if (pick.kind === 'multi') return pick.picks.length > 0 ? { ...pick.base, targets: [...pick.picks] } : null;
  if (pick.kind !== 'aim') return null;
  if (pick.aimKind === 'line') {
    if (!pick.start || !aim || keyOfSquare(aim) === keyOfSquare(pick.start)) return null;
    return { ...pick.base, aim: [pick.start[0], pick.start[1]], toward: [aim[0], aim[1]] };
  }
  return aim ? { ...pick.base, aim: [aim[0], aim[1]] } : null;
}

/** A stable key for an action, so the same question is asked once. */
export function actionKey(action: TacticalActionBody | null): string | null {
  return action === null ? null : JSON.stringify(action);
}

/** Adds a creature to a multi-target pick, or takes one out. Returns the new list. */
export function togglePick(pick: Pick, id: string): readonly string[] {
  if (!pick.candidates.includes(id)) return pick.picks;
  const at = pick.picks.lastIndexOf(id);
  const full = pick.want !== null && pick.picks.length >= pick.want;
  if (pick.repeat) {
    if (!full) return [...pick.picks, id];
    return at >= 0 ? pick.picks.filter((_, index) => index !== at) : pick.picks;
  }
  if (at >= 0) return pick.picks.filter((_, index) => index !== at);
  return full ? pick.picks : [...pick.picks, id];
}

/** Whether Space on a creature would add it to the pick or take it out, or `null` when it does nothing. */
export function spaceEffect(pick: Pick, id: string): 'adds' | 'removes' | null {
  const next = togglePick(pick, id);
  if (next.length === pick.picks.length && next.every((entry, index) => entry === pick.picks[index]))
    return null;
  return next.length > pick.picks.length ? 'adds' : 'removes';
}

// The area sentence -----------------------------------------------------------------------------------------

export interface AreaSentence {
  text: string;
  /** Whether the area catches a member of the party, which takes the warning tone. */
  warning: boolean;
  /** Whether the preview refuses the action, so Cast stays off. */
  refused: boolean;
}

/**
 * The area preview's answer as one sentence: "Catches {names}." with the party's members first, "Catches no one.", or
 * the refusal's own text.
 */
export function areaSentence(
  result: TacticalAreaResult,
  partyIds: ReadonlySet<string>,
  ctx: TextContext,
): AreaSentence {
  // A preview that failed says nothing, and the cast waits.
  if (result.unavailable) return { text: '', warning: false, refused: true };
  if (result.rejections.length > 0) {
    const texts = [...new Set(result.rejections.map((rejection) => why(rejection, ctx)))];
    return { text: texts.join(' '), warning: false, refused: true };
  }
  if (result.affected.length === 0) return { text: 'Catches no one.', warning: false, refused: false };
  const friends = result.affected.filter((id) => partyIds.has(id));
  const foes = result.affected.filter((id) => !partyIds.has(id));
  const names = [...friends, ...foes].map((id) => entityName(id, ctx));
  return { text: `Catches ${joinList(names)}.`, warning: friends.length > 0, refused: false };
}
