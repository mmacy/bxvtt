/**
 * A pick on the board (spec 3.6): choosing one target, several targets, or the square an area is aimed at for a
 * spell or an item. The pick, the menu of choices at a square, and the confirmation that waits for a yes live here,
 * apart from the battle's own interface state, because they belong to this browser and to this one member's turn.
 */
import type {
  PlayerView,
  SpellModeView,
  TacticalMagicOption,
  TacticalTurnPreview,
} from '@bxvtt/shared/bxapi';
import {
  spellSide,
  type CatalogUsage,
  type SpellSide,
  type TacticalActionBody,
  type TacticalAreaResult,
} from '@bxvtt/shared/protocol';
import { joinList, entityName, type TextContext } from '@bxvtt/shared/text';
import { create } from 'zustand';
import type { PointerPress } from '@/ui';
import { why } from './actions';
import type { Square } from './board';
import { keyOfSquare } from './board/util';
import type { Confirmation } from './confirm';
import { usable } from './tactics';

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
  /** Who stood on the field when the pick began. One of them who dies leaves the pick, although a spell can take a body. */
  standing: readonly string[];
  /** For several targets: how many, or `null` for as many as the spell takes. */
  want: number | null;
  /** Whether a creature may be chosen again, as a spell with one missile for each target allows. */
  repeat: boolean;
  /** The creatures chosen, in the order chosen. For one target, the creature under the pointer or the cursor. */
  picks: readonly string[];
  /** For an area that runs as a line: the square it starts on, once chosen. */
  start: Square | null;
  /** How an aim is placed, from the option. */
  aimKind: 'point' | 'line' | 'direction' | null;
  /** The side that an item with no spell is meant for, when it isn't the monsters: the party for a staff of healing. */
  itemSide?: SpellSide;
}

/** The menu of every choice at a place, anchored at a point of the window. */
export interface SquareMenu {
  place: { square: Square | null; cell: Square | null; exitEdge: string | null; tokenId: string | null };
  at: readonly [number, number];
  /** The press on the board that opened it, or `null` when a key did. */
  press: PointerPress | null;
}

interface PickState {
  pick: Pick | null;
  startPick: (pick: Pick) => void;
  /** Puts a newer form of the pick in its place, from {@link refreshPick}, and keeps the aim and the cursor. */
  updatePick: (pick: Pick) => void;
  cancelPick: () => void;
  setPicks: (picks: readonly string[]) => void;
  setStart: (start: Square | null) => void;
  /** The square the aim is on: the pointer's last square on the board, or the keyboard cursor's. */
  aim: Square | null;
  /** Moves the aim, which the cursor then appears on, unless it moves too. */
  setAim: (aim: Square | null) => void;
  /** The square the keyboard cursor was on last in this pick, where it appears when the board takes focus again. */
  at: Square | null;
  setAt: (at: Square | null) => void;
  menu: SquareMenu | null;
  openMenu: (menu: SquareMenu | null) => void;
  confirmation: Confirmation | null;
  ask: (confirmation: Confirmation | null) => void;
  /** The latest answer of the area preview, by the key of the action it was asked for. */
  area: { key: string; result: TacticalAreaResult | null; failed: boolean } | null;
  setArea: (area: PickState['area']) => void;
  /** Whether the pick's panel has all of the area sentence in view, so the tip on the board leaves it out. */
  sentenceShown: boolean;
  setSentenceShown: (shown: boolean) => void;
}

export const usePickState = create<PickState>()((set) => ({
  pick: null,
  startPick: (pick) => set({ pick, aim: null, at: null, area: null }),
  updatePick: (pick) => set({ pick }),
  cancelPick: () => set({ pick: null, aim: null, at: null, area: null }),
  setPicks: (picks) => set((state) => (state.pick ? { pick: { ...state.pick, picks } } : state)),
  setStart: (start) => set((state) => (state.pick ? { pick: { ...state.pick, start } } : state)),
  aim: null,
  setAim: (aim) =>
    set((state) => {
      const was = state.aim;
      if (was === aim || (was !== null && aim !== null && keyOfSquare(was) === keyOfSquare(aim)))
        return state;
      return { aim, at: null };
    }),
  at: null,
  setAt: (at) => set({ at }),
  menu: null,
  openMenu: (menu) => set({ menu }),
  confirmation: null,
  ask: (confirmation) => set({ confirmation }),
  area: null,
  setArea: (area) => set({ area }),
  sentenceShown: false,
  setSentenceShown: (sentenceShown) => set({ sentenceShown }),
}));

/**
 * The action bar's button for the turn: **End**, **Give orders**, or **Take over**. A question gives focus to it when the
 * button that opened the question has left the bar.
 */
export const turnButton: { current: HTMLButtonElement | null } = { current: null };

/** Clears the pick, the menu, and the confirmation, when the battle ends and in tests. */
export function resetPickState(): void {
  usePickState.setState({ pick: null, aim: null, at: null, menu: null, confirmation: null, area: null });
}

// The area preview's action ---------------------------------------------------------------------------------

/**
 * The action to ask the area preview about, or `null` while the pick lacks what the preview needs: an aim, the second
 * square of a line, or a target, chosen or under the pointer.
 */
export function areaAction(pick: Pick | null, aim: Square | null): TacticalActionBody | null {
  if (!pick) return null;
  if (pick.kind !== 'aim') return pick.picks.length > 0 ? { ...pick.base, targets: [...pick.picks] } : null;
  if (pick.aimKind === 'line') {
    if (!pick.start || !aim || keyOfSquare(aim) === keyOfSquare(pick.start)) return null;
    return { ...pick.base, aim: [pick.start[0], pick.start[1]], toward: [aim[0], aim[1]] };
  }
  return aim ? { ...pick.base, aim: [aim[0], aim[1]] } : null;
}

/**
 * A stable key for an action at a revision of the battle, so the same question is asked once, and an answer from an
 * earlier revision is never taken for the current one.
 */
export function actionKey(action: TacticalActionBody | null, revision: number | null): string | null {
  return action === null ? null : `${revision ?? ''}|${JSON.stringify(action)}`;
}

/** What the area preview has said about the pick's current action. */
export interface AreaAnswer {
  result: TacticalAreaResult | null;
  /** Whether the preview failed or said it couldn't tell, so the pick waits and the question is asked again. */
  failed: boolean;
  /** Whether the pick has an action to ask about. */
  asked: boolean;
}

/** The answer for the action the pick and the aim give at the revision, or an empty answer while it isn't in. */
export function areaAnswer(
  pick: Pick | null,
  aim: Square | null,
  area: PickState['area'],
  revision: number | null,
): AreaAnswer {
  const key = actionKey(areaAction(pick, aim), revision);
  if (key === null) return { result: null, failed: false, asked: false };
  if (area?.key !== key) return { result: null, failed: false, asked: true };
  if (area.failed || area.result?.unavailable === true) return { result: null, failed: true, asked: true };
  return { result: area.result, failed: false, asked: true };
}

/** The sentence a pick shows while the area preview hasn't loaded. */
export const CHOICES_DIDNT_LOAD = "This turn's choices didn't load. Trying again.";

/**
 * What a pick sends with Cast, Enter, or a second tap, and whether it may go now: it has what it needs, and the area
 * preview has answered for this action at this revision and doesn't refuse it.
 */
export function pickCommit(
  pick: Pick,
  aim: Square | null,
  answer: AreaAnswer,
  partyIds: ReadonlySet<string>,
  ctx: TextContext,
): { action: TacticalActionBody | null; ready: boolean; sentence: AreaSentence | null } {
  const action = pick.kind === 'target' ? null : areaAction(pick, aim);
  const sentence = answer.result ? areaSentence(answer.result, partyIds, ctx) : null;
  const counted = pick.kind !== 'multi' || pick.want === null || pick.picks.length === pick.want;
  return {
    action,
    sentence,
    ready: action !== null && counted && sentence !== null && !sentence.refused,
  };
}

/** The IDs of the party's dead, the companions whom the referee controls included. They have no figure on the board. */
export function deadOf(view: PlayerView | null | undefined): ReadonlySet<string> {
  const people = [...(view?.party ?? []), ...(view?.companions ?? [])];
  return new Set(people.filter((one) => one.conditions.includes('dead')).map((one) => one.id));
}

/**
 * The creatures that a pick on the board offers for an option: its targets, without the party's dead, whom a menu
 * offers by name.
 *
 * bxapi lists targets only for creatures that an option accepts alone. A spell that takes several has none listed, so the
 * pick offers every monster in the battle, and the area preview refuses a wrong choice.
 */
export function pickCandidates(
  option: TacticalMagicOption,
  combatants: readonly { id: string; side: string }[],
  dead: ReadonlySet<string>,
): readonly string[] {
  if (option.targets.length > 0) return option.targets.filter((id) => !dead.has(id));
  return combatants.filter((one) => one.side === 'monsters').map((one) => one.id);
}

/**
 * The pick as the member's latest turn offers it. A creature that the turn no longer offers, such as one that died,
 * leaves the pick. It is the same object when nothing changed, and `null` when the option is gone or has nobody left.
 */
export function refreshPick(
  pick: Pick,
  preview: TacticalTurnPreview | undefined,
  combatants: readonly { id: string; side: string }[],
  dead: ReadonlySet<string>,
): Pick | null {
  const option = findMagic(preview, pick.option);
  if (option === undefined) return null;
  if (pick.kind === 'aim') return pick;
  const now = new Set(combatants.map((one) => one.id));
  const candidates = pickCandidates(option, combatants, dead).filter(
    (id) => !pick.standing.includes(id) || now.has(id),
  );
  if (
    candidates.length === pick.candidates.length &&
    candidates.every((id, at) => id === pick.candidates[at])
  )
    return pick;
  if (candidates.length === 0) return null;
  return { ...pick, candidates, picks: pick.picks.filter((id) => candidates.includes(id)) };
}

/** The usable option of a turn that is the wanted one, which can come from an older turn. */
function findMagic(
  preview: TacticalTurnPreview | undefined,
  wanted: TacticalMagicOption,
): TacticalMagicOption | undefined {
  return preview?.magic.find(
    (option) =>
      option.action === wanted.action &&
      (option.spell_id ?? null) === (wanted.spell_id ?? null) &&
      (option.spell_mode ?? null) === (wanted.spell_mode ?? null) &&
      Boolean(option.reversed) === Boolean(wanted.reversed) &&
      (option.item_id ?? null) === (wanted.item_id ?? null) &&
      usable(option),
  );
}

/**
 * Whether a member's turn offers a magic option, and on a creature when one is named.
 *
 * @param preview - The member's turn.
 * @param wanted - The option, which can come from an older turn.
 * @param target - The creature.
 */
export function offersMagic(
  preview: TacticalTurnPreview | undefined,
  wanted: TacticalMagicOption,
  target?: string,
): boolean {
  const option = findMagic(preview, wanted);
  return option !== undefined && (target === undefined || option.targets.includes(target));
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

/**
 * The creatures that a single-target pick can reach when the area preview lists more than the one under the pointer, as
 * for *sleep*: "Can reach Goblin 1 and Goblin 2." The party's members come first. It is `null` when the preview lists
 * nobody else. The preview doesn't say how many of them the spell takes, so neither does the sentence.
 */
export function reachSentence(
  pick: Pick,
  creatureId: string,
  result: TacticalAreaResult | null,
  partyIds: ReadonlySet<string>,
  ctx: TextContext,
): string | null {
  if (pick.kind !== 'target' || result === null || result.unavailable || result.rejections.length > 0)
    return null;
  if (result.affected.every((id) => id === creatureId)) return null;
  return `Can reach ${joinList(namesOf(result.affected, partyIds, ctx))}.`;
}

/**
 * The sentence that says what Enter does at a creature while a single-target pick waits: "Enter casts Sleep on
 * Goblin 1." for a spell or a scroll, or "Enter uses the wand of sleep on Goblin 1." for an item. With the creatures it
 * can reach, from {@link reachSentence}, they stand in place of the one: "Enter casts Sleep. Can reach Goblin 1 and
 * Goblin 2." It is `null` for a creature the pick doesn't offer.
 */
export function targetEnterSentence(
  pick: Pick,
  creatureId: string,
  ctx: TextContext,
  reach: string | null = null,
): string | null {
  if (pick.kind !== 'target' || !pick.candidates.includes(creatureId)) return null;
  if (reach !== null)
    return `${pick.option.spell_id ? `Enter casts ${pick.name}.` : `Enter uses the ${pick.name}.`} ${reach}`;
  const who = entityName(creatureId, ctx);
  return pick.option.spell_id
    ? `Enter casts ${pick.name} on ${who}.`
    : `Enter uses the ${pick.name} on ${who}.`;
}

/**
 * The side a pick starts on: the side its spell is meant for. When the catalog doesn't tell or hasn't loaded, an area
 * that the player view says covers allies only starts on the party, and any other pick on the monsters, because one
 * press of Enter casts. An item with no spell starts on its
 * {@link Pick.itemSide}, and on the monsters when it has none.
 *
 * @param pick - The pick.
 * @param stated - The usage in the player view.
 * @param usage - The usage in the rules catalog.
 */
export function pickSide(
  pick: Pick,
  stated: SpellModeView | undefined,
  usage: CatalogUsage | undefined,
): SpellSide {
  const alliesOnly = pick.kind === 'aim' && stated?.targeting === 'area' && stated.target_group === 'none';
  return spellSide(usage) ?? pick.itemSide ?? (alliesOnly ? 'party' : 'monsters');
}

/**
 * The square the keyboard cursor starts on when a pick begins: the first creature the pick offers on the side it
 * starts on. For an aim, or when the pick offers nobody on that side, it is the nearest creature of the side. That
 * monster may not be one the pick offers, and Enter then does nothing there, which is better than a harmful spell that
 * starts on a friend. A pick for the party with nobody else in it starts on the member's own square, and one for
 * monsters with none in sight has no start.
 */
export function pickStartSquare(
  pick: Pick,
  combatants: readonly { id: string; side: string; square: Square }[],
  side: SpellSide,
): Square | null {
  const there = combatants.filter((entry) => entry.side === side);
  const offered = pick.kind === 'aim' ? [] : pick.candidates;
  const first = offered.map((id) => there.find((entry) => entry.id === id)).find(Boolean);
  if (first) return first.square;
  const own = combatants.find((entry) => entry.id === pick.memberId)?.square ?? null;
  if (!own) return null;
  const distance = (square: Square) => Math.max(Math.abs(square[0] - own[0]), Math.abs(square[1] - own[1]));
  const [nearest] = there
    .filter((entry) => entry.id !== pick.memberId)
    .sort((a, b) => distance(a.square) - distance(b.square));
  return nearest?.square ?? (side === 'party' ? own : null);
}

/**
 * Where the keyboard cursor appears when the board takes focus while a pick waits: on the square that it was on last, or
 * on the aim when the pointer has moved that since. With neither it is `null`, so no cursor shows and Enter casts nothing by
 * surprise. It is `undefined` with no pick, when the board starts the cursor on the selected member.
 */
export function pickCursor(
  pick: Pick | null,
  aim: Square | null,
  at: Square | null,
): Square | null | undefined {
  if (!pick) return undefined;
  return at ?? (pick.kind === 'aim' ? aim : null);
}

/** What Enter does at the aimed square: "Enter casts here." for a spell, and "Enter uses the wand here." for an item. */
export function aimEnter(pick: Pick): string {
  return pick.option.spell_id ? 'Enter casts here.' : `Enter uses the ${pick.name} here.`;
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
  return {
    text: `Catches ${joinList(namesOf(result.affected, partyIds, ctx))}.`,
    warning: result.affected.some((id) => partyIds.has(id)),
    refused: false,
  };
}

/** The names of creatures, the party's members first. */
function namesOf(ids: readonly string[], partyIds: ReadonlySet<string>, ctx: TextContext): string[] {
  const friends = ids.filter((id) => partyIds.has(id));
  const foes = ids.filter((id) => !partyIds.has(id));
  return [...friends, ...foes].map((id) => entityName(id, ctx));
}
