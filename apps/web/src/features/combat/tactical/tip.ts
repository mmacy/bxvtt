/**
 * The lines of the pointer tip (spec 4.4): the first line names what is under the pointer, and the others say what a
 * click does or why it does nothing. The lines come from the same choices that the click and the menu use, so the tip
 * never promises what a click won't do.
 */
import type { CompanionView, MemberView, TacticalMoveOption, TacticalTurnPreview } from '@bxvtt/shared/bxapi';
import { conditionLabel, type TextContext } from '@bxvtt/shared/text';
import { levelClassLine } from '@/app/display';
import { STATUS_LABELS } from './model';
import { choiceTipLine, menuChoices, noChoiceReason, type BodyAt, type Choice, type Place } from './choices';

/** The most lines a tip shows. */
export const TIP_LINES = 5;

/** What the tip may say about the figure under the pointer, from the board's own figures. */
export interface TipToken {
  name: string;
  side: 'party' | 'monsters';
  /** A monster's hit points, which the board gives only to a referee with the lens on. */
  hp?: { current: number; max: number } | null;
  unseen?: boolean;
  /** `false` for a figure that is asleep, paralysed, or turned to stone. The view doesn't say which. */
  able?: boolean;
  /** Whether the game plays the member's turn this round. */
  played?: boolean;
  /** Whether the referee's state lists the invisible condition on the monster, for an unseen one. */
  invisible?: boolean;
}

/** What the tip says about a person of the party. */
export type TipPerson = Pick<CompanionView, 'class_id' | 'class_name' | 'conditions'> &
  Partial<Pick<MemberView, 'level' | 'current_hp' | 'max_hp'>> & {
    /** Whose retainer they are, or that they're a companion, from `kindPhrase`, or `null` for a player character. */
    kind?: string | null;
  };

export interface TipInput {
  place: Place;
  /** Whether the last touch of the board, rather than the pointer, made it. */
  touch: boolean;
  /** Whether the keyboard cursor, rather than the pointer, is at the place. */
  keyboard?: boolean;
  ctx: TextContext;
  /** The selected member's name, or `null` when the person has no member's turn to act on. */
  selectedName: string | null;
  /** The selected member's turn preview, or `undefined` when it isn't theirs to act on now. */
  preview: TacticalTurnPreview | undefined;
  /** Every choice at the place. */
  choices: readonly Choice[];
  token: TipToken | undefined;
  /** The person of the party, when the figure is one. The players see no level and no hit points of a companion. */
  member: TipPerson | undefined;
  body: (BodyAt & { name: string }) | undefined;
  /** What the board says the terrain of the place is, such as `Floor`, `Door, closed`, or `Exit`. */
  terrain: readonly string[];
  /**
   * The area sentence while a pick aims an area, which replaces every other line. It's empty before the game answers, and
   * while the pick's panel shows the sentence.
   */
  aiming: string | null;
  /** Whom else a spell or an item can reach from the figure, while a pick waits for a target. */
  reach?: string | null;
}

const HAZARDS: Record<string, string> = {
  web: 'The way crosses a web.',
  burning_oil_pool: 'The way crosses burning oil.',
};

/** What a move to a square does, and what the way there crosses. */
function moveLines(option: TacticalMoveOption, touch: boolean): string[] {
  const lines = [touch ? 'Tap again to move here' : 'Move here'];
  if (option.ends_move) lines.push('The move ends here.');
  for (const hazard of option.hazards) {
    const text = HAZARDS[hazard];
    if (text) lines.push(text);
  }
  return lines;
}

/**
 * A line in parts, where each second part is a word with the number after it, such as "Goblin 3.". The tip never breaks a
 * line inside one of those.
 */
export function numberedParts(line: string): string[] {
  return line.split(/(\S+ \d+\S*)/);
}

/** The lines of the tip for a place, at most {@link TIP_LINES}. */
export function tipLines(input: TipInput): string[] {
  const { place, ctx, preview, choices, token, touch } = input;
  if (input.aiming !== null) return input.aiming === '' ? [] : [input.aiming];
  const lines: string[] = [];
  const more = touch
    ? 'Press and hold for more choices'
    : input.keyboard === true
      ? 'Shift+F10 for more choices'
      : 'Right-click for more choices';
  const name = input.selectedName ?? '';
  // A click on a figure leaves the body under it to the menu.
  const several =
    menuChoices(choices, ctx).length > 1 || choices.some((choice) => choice.kind === 'body' && choice.under);

  if (token) {
    lines.push(token.name);
    // A member's conditions have a line of their own.
    if (token.side === 'monsters' && token.able === false) lines.push('Helpless');
    if (input.reach) lines.push(input.reach);
    if (token.side === 'monsters') {
      const attack = choices.find((choice) => choice.kind === 'attack');
      if (attack) lines.push(choiceTipLine(attack, ctx));
      else if (preview && name) lines.push(`Out of ${name}'s reach.`);
      if (several) lines.push(more);
      if (token.hp) lines.push(`${Math.max(0, token.hp.current)} of ${token.hp.max} hit points`);
      if (token.unseen) lines.push(token.invisible ? 'Invisible to the party' : "The party can't see it.");
    } else if (input.member) {
      const { member } = input;
      lines.push([levelClassLine(member), member.kind].filter(Boolean).join(', '));
      if (member.current_hp !== undefined && member.max_hp !== undefined)
        lines.push(`${Math.max(0, member.current_hp)} of ${member.max_hp} hit points`);
      const conditions = member.conditions.map(conditionLabel);
      if (conditions.length > 0) lines.push(conditions.join(', '));
      if (token.played) lines.push(STATUS_LABELS.played);
    }
    return lines.slice(0, TIP_LINES);
  }

  if (input.body) {
    lines.push(`Body of ${input.body.name}`);
    if (input.reach) lines.push(input.reach);
    const [first] = choices;
    if (first?.kind === 'move') lines.push(...moveLines(first.option, touch));
    else if (first) lines.push(choiceTipLine(first, ctx));
    if (several) lines.splice(TIP_LINES - 1, Infinity, more);
    return lines.slice(0, TIP_LINES);
  }

  const move = choices.find((choice) => choice.kind === 'move');
  if (move && move.kind === 'move') return moveLines(move.option, touch).slice(0, TIP_LINES);
  if (choices.some((choice) => choice.kind === 'exit')) return ['Exit'];

  const terrain = input.terrain[0];
  if (terrain === 'Pillar') return ['Solid rock'];
  if (terrain && terrain !== 'Floor') return [terrain];
  if (preview && name) return [noChoiceReason(preview, place, name, ctx, ' this turn')];
  return [];
}
