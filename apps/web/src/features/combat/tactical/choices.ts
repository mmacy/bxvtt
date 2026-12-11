/**
 * The choices at a place on the board, read from the selected member's turn preview: a move, an attack, a blow at a
 * body, a gift, a wake, or an exit. The board's click, its menu of every choice (3.3), its cursor sentence (4.9), and
 * the pointer tip (4.4) all read the same list, so they never disagree. A choice exists only when the preview lists
 * it. Nothing here computes reach, range, or sight.
 */
import type {
  TacticalAttackOption,
  TacticalBodyAttackOption,
  TacticalExitOption,
  TacticalMagicOption,
  TacticalMoveOption,
  TacticalTurnPreview,
} from '@bxvtt/shared/bxapi';
import { itemName, itemNoun, memberName, type TextContext } from '@bxvtt/shared/text';
import { bodyAttackLabel, exitLabel, sideWord, why } from './actions';
import type { Square } from './board';
import { keyOfSquare } from './board/util';
import { rangeBandLabel } from './model';
import { beyond, exitEdge } from './tactics';

/** What the board reports for a place: a click, a hover, or the keyboard cursor. */
export interface Place {
  square: Square | null;
  cell: Square | null;
  exitEdge: string | null;
  tokenId: string | null;
}

export type Choice =
  | { kind: 'move'; option: TacticalMoveOption }
  | { kind: 'attack'; option: TacticalAttackOption }
  | { kind: 'body'; option: TacticalBodyAttackOption }
  | { kind: 'give'; option: TacticalMagicOption; target: string }
  | { kind: 'wake'; option: TacticalMagicOption; target: string }
  | { kind: 'exit'; option: TacticalExitOption };

/** A fallen creature's body on a square. */
export interface BodyAt {
  id: string;
  square: Square;
}

function same(a: Square | null, b: Square | null): boolean {
  return a !== null && b !== null && keyOfSquare(a) === keyOfSquare(b);
}

/** The body on a place's square, if the place is one. */
export function bodyAt(place: Place, bodies: readonly BodyAt[]): BodyAt | undefined {
  if (place.tokenId) return undefined;
  return bodies.find((body) => same(body.square, place.square));
}

/** The exit option that a place lies just past, the cheapest if several squares reach it. */
export function exitAtPlace(preview: TacticalTurnPreview, place: Place): TacticalExitOption | undefined {
  if (place.tokenId) return undefined;
  const found = preview.exits.filter((option) => {
    if (place.exitEdge !== null && option.exit === place.exitEdge) return true;
    const { square, side } = exitEdge(option.exit);
    return same(beyond(square, side), place.cell);
  });
  return found.reduce<TacticalExitOption | undefined>(
    (best, option) => (best === undefined || option.cost < best.cost ? option : best),
    undefined,
  );
}

/**
 * Every choice at a place, in the order a click takes the first. A figure of the party takes a gift or a wake,
 * a monster takes an attack, a body takes a blow, and an empty square takes a move or an exit.
 */
export function choicesAt(
  preview: TacticalTurnPreview,
  place: Place,
  bodies: readonly BodyAt[],
  partyIds: ReadonlySet<string>,
): Choice[] {
  const choices: Choice[] = [];
  const token = place.tokenId;
  if (token !== null) {
    for (const option of preview.attacks)
      if (option.target_id === token) choices.push({ kind: 'attack', option });
    if (partyIds.has(token)) {
      for (const option of preview.magic) {
        if (!option.targets.includes(token)) continue;
        if (option.action === 'give_item') choices.push({ kind: 'give', option, target: token });
        else if (option.action === 'wake') choices.push({ kind: 'wake', option, target: token });
      }
    }
    return choices;
  }
  const body = bodyAt(place, bodies);
  if (body) {
    for (const option of preview.body_attacks)
      if (option.target_id === body.id) choices.push({ kind: 'body', option });
    return choices;
  }
  const move = place.square ? preview.moves.find((entry) => same(entry.square, place.square)) : undefined;
  if (move) choices.push({ kind: 'move', option: move });
  const exit = move ? undefined : exitAtPlace(preview, place);
  if (exit) choices.push({ kind: 'exit', option: exit });
  return choices;
}

/** The weapon of an attack as a phrase: `the sword`. */
function theWeapon(weaponId: string | null | undefined, ctx: TextContext): string | null {
  return weaponId ? `the ${itemNoun(weaponId, ctx)}` : null;
}

/** The menu line and the tip line of an attack: "Attack with the sword", "Shoot with the sling, short range". */
export function attackText(option: TacticalAttackOption, ctx: TextContext, band = true): string {
  const weapon = theWeapon(option.weapon_id, ctx);
  if (option.back_stab != null) return weapon ? `Back-stab with ${weapon}` : 'Back-stab';
  if (option.kind === 'missile') {
    const base = weapon ? `Shoot with ${weapon}` : 'Shoot';
    return band && option.range_band ? `${base}, ${rangeBandLabel(option.range_band)}` : base;
  }
  return weapon ? `Attack with ${weapon}` : 'Attack unarmed';
}

/** The label of a choice in the menu of every choice at a place. */
export function choiceLabel(choice: Choice, ctx: TextContext): string {
  switch (choice.kind) {
    case 'move':
      return 'Move here';
    case 'attack':
      return attackText(choice.option, ctx, false);
    case 'body': {
      if (choice.option.kind === 'missile') return bodyAttackLabel(choice.option, ctx);
      const weapon = theWeapon(choice.option.weapon_id, ctx);
      return weapon ? `Strike the body with ${weapon}` : 'Strike the body';
    }
    case 'give':
      return `Give ${choice.option.item_id ? itemName(choice.option.item_id, ctx) : 'an item'} to ${memberName(choice.target, ctx)}`;
    case 'wake':
      return `Wake ${memberName(choice.target, ctx)}`;
    case 'exit':
      return exitLabel(exitEdge(choice.option.exit).side);
  }
}

/** The line a tip gives for a choice: what a click does. */
export function choiceTipLine(choice: Choice, ctx: TextContext): string {
  return choice.kind === 'attack' ? attackText(choice.option, ctx) : choiceLabel(choice, ctx);
}

/**
 * The sentence that says what Enter does at a place, or `null` where the spec words none (4.9 gives the sentences
 * for a move, an attack, and an area, and a screen reader hears what is on the square from the board itself).
 */
export function enterSentence(choice: Choice | undefined, name: string, ctx: TextContext): string | null {
  if (choice === undefined) return null;
  switch (choice.kind) {
    case 'move':
      return choice.option.ends_move
        ? `Enter moves ${name} here. The move ends next to an enemy.`
        : `Enter moves ${name} here.`;
    case 'attack': {
      const weapon = theWeapon(choice.option.weapon_id, ctx) ?? 'no weapon';
      if (choice.option.back_stab != null) return `Enter back-stabs with ${weapon}.`;
      if (choice.option.kind === 'missile') {
        const band = choice.option.range_band ? `, ${rangeBandLabel(choice.option.range_band)}` : '';
        return `Enter shoots with ${weapon}${band}.`;
      }
      return `Enter attacks with ${weapon}.`;
    }
    default:
      return null;
  }
}

/** The reason that nothing can be done at a place with no choice: why the member can't move, or that it is out of reach. */
export function noChoiceReason(
  preview: TacticalTurnPreview,
  place: Place,
  name: string,
  ctx: TextContext,
  suffix = '',
): string {
  if (!place.tokenId && preview.moves.length === 0 && preview.move_rejection)
    return why(preview.move_rejection, ctx);
  return `Out of ${name}'s reach${suffix}.`;
}

/** The side word of an exit's key, for a label. */
export function exitSideOf(option: TacticalExitOption): string {
  return sideWord(exitEdge(option.exit).side);
}
