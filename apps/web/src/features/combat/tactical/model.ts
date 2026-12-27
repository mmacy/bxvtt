/**
 * What the battle screen derives from bxapi's tactical view and the previews, as pure functions. Nothing here
 * decides what a member may do: a move, an attack, or a declaration exists only when a preview lists it, and a path
 * is built by following each move's `via`.
 */
import type {
  TacticalAttackOption,
  TacticalBodyAttackOption,
  TacticalDeclaration,
  TacticalDeclarationOption,
  TacticalMoveOption,
  TacticalTurnPreview,
  TacticalView,
} from '@bxvtt/shared/bxapi';
import {
  battleMoveLabel,
  describeRejection,
  itemNoun,
  spellFormName,
  type TextContext,
} from '@bxvtt/shared/text';
import type { BoardHighlights, Square } from './board';
import { keyOfSquare } from './board/util';
import { toParamMap } from '@/app/params';
import { readInventory } from '@/features/sheet/model';
import { attackPhase, type Phase } from './tactics';

// Members ---------------------------------------------------------------------------------------------------

/** Where a member stands in the round, for a badge. A member shows one status at a time. */
export type MemberStatus =
  | 'acting'
  | 'done'
  | 'waiting'
  | 'delayed'
  | 'entering'
  | 'left'
  | 'disrupted'
  | 'confused'
  | 'played'
  | null;

/** The badge text of each status. */
export const STATUS_LABELS: Record<Exclude<MemberStatus, null>, string> = {
  acting: 'Acting',
  done: 'Done',
  waiting: 'Waiting',
  delayed: 'Delayed',
  entering: 'Waiting to enter',
  left: 'Left the battle',
  disrupted: 'Spell disrupted',
  confused: 'Confused',
  played: 'Takes no orders',
};

/**
 * A member's status. A member off the field or gone from it is that and nothing else. A member who acts shows that,
 * also when their spell was disrupted or their turn was delayed. A member whose turn the session plays (`session_played`) takes no
 * orders until that turn is over. Between rounds, a member who is on the field has no status here, and the declare step
 * gives a confused one theirs.
 *
 * @param view - The tactical view.
 * @param id - The member.
 */
export function memberStatus(view: TacticalView, id: string): MemberStatus {
  if (view.left.includes(id)) return 'left';
  if (view.waiting.includes(id)) return 'entering';
  if (!view.round_open) return null;
  const combatant = view.combatants.find((entry) => entry.id === id);
  // A member who can't act, such as one asleep, has no turn for the session to play either.
  if (view.session_played.includes(id) && combatant?.able && !combatant.turn_over) return 'played';
  if (view.acting.includes(id)) return 'acting';
  if (view.disrupted.includes(id)) return 'disrupted';
  if (combatant?.turn_over) return 'done';
  // The view lists a member who delayed until the round ends, also once their turn has come back and is over.
  if (view.delayed.includes(id)) return 'delayed';
  return combatant ? 'waiting' : null;
}

/**
 * The status a members list shows. While the party takes its turn in phases, every member who can act reads Acting
 * or Waiting alike, so the list shows only Done and the statuses that single a member out. Under individual
 * initiative, or when the party's members take turns one at a time, Acting singles one member out and stays.
 *
 * @param view - The tactical view.
 * @param id - The member.
 * @param inPhases - Whether the party's members act together, in the phases of the party's turn.
 */
export function listedStatus(view: TacticalView, id: string, inPhases: boolean): MemberStatus {
  const status = memberStatus(view, id);
  if (!inPhases || (status !== 'acting' && status !== 'waiting')) return status;
  return view.disrupted.includes(id) ? 'disrupted' : null;
}

/** The party members on the field, in the order the view lists the combatants. */
export function partyOnField(view: TacticalView): string[] {
  return view.combatants.filter((combatant) => combatant.side === 'party').map((combatant) => combatant.id);
}

// Declarations ----------------------------------------------------------------------------------------------

/** What a member's stored declaration says about their decision. */
export type DeclarationState = 'undecided' | 'nothing' | 'declared';

/** Whether a declaration declares anything: any field set. */
export function isDeclared(declaration: Partial<TacticalDeclaration> | undefined): boolean {
  if (!declaration) return false;
  return Boolean(
    declaration.move ??
    declaration.weapon_id ??
    declaration.spell_id ??
    declaration.item_id ??
    declaration.gaze_defense,
  );
}

/**
 * Undecided is nothing stored, declared nothing is a stored declaration with no field, and declared is at least
 * one field.
 */
export function declarationState(declaration: TacticalDeclaration | undefined): DeclarationState {
  if (declaration === undefined) return 'undecided';
  return isDeclared(declaration) ? 'declared' : 'nothing';
}

/**
 * Whether the declaration preview lists a spell, a scroll, a slow weapon, or a move out of melee for the member. A
 * guard against a gaze doesn't count, because the preview offers it to almost everyone.
 */
export function hasSomethingToDeclare(option: TacticalDeclarationOption | undefined): boolean {
  if (!option) return false;
  return (
    option.spells.length > 0 ||
    option.scrolls.length > 0 ||
    option.slow_weapons.length > 0 ||
    option.moves.length > 0
  );
}

/** The weapon a declaration names, as a noun. */
function weaponName(id: string, ctx: TextContext): string {
  return itemNoun(id, ctx);
}

const GAZE_LABELS: Record<string, string> = { avert_eyes: 'Averting eyes', mirror: 'Using a mirror' };

/** The label of a gaze guard as a declared badge: "Averting eyes" or "Using a mirror". */
export function gazeLabel(guard: string): string {
  return GAZE_LABELS[guard] ?? guard;
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The parts of a declaration as short phrases, in the order the summary joins them: the spell or the scroll, the
 * slow weapon, the melee movement, and the gaze guard. These are also the badges on the member card.
 */
export function declarationParts(declaration: TacticalDeclaration | undefined, ctx: TextContext): string[] {
  if (!declaration) return [];
  const parts: string[] = [];
  if (declaration.item_id) {
    parts.push(`Read ${itemNoun(declaration.item_id, ctx)}`);
  } else if (declaration.spell_id) {
    parts.push(spellFormName(declaration.spell_id, declaration.reversed, ctx));
  }
  if (declaration.weapon_id) parts.push(capital(weaponName(declaration.weapon_id, ctx)));
  if (declaration.move) parts.push(battleMoveLabel(declaration.move));
  if (declaration.gaze_defense) parts.push(gazeLabel(declaration.gaze_defense));
  return parts;
}

/** The words of a gaze guard in a declared summary, the same as the choice: "Avert eyes" or "Use a mirror". */
const GAZE_CHOICES: Record<string, string> = { avert_eyes: 'Avert eyes', mirror: 'Use a mirror' };

/** "Declared: Sleep", "Declared: Two-handed sword, fighting withdrawal", "Declared: Avert eyes". */
export function declarationSummary(declaration: TacticalDeclaration | undefined, ctx: TextContext): string {
  const gaze = declaration?.gaze_defense;
  const parts = declarationParts(declaration && { ...declaration, gaze_defense: null }, ctx);
  if (gaze) parts.push(GAZE_CHOICES[gaze] ?? gazeLabel(gaze));
  const text = parts.map((part, index) =>
    index === 0 ? part : `${part.charAt(0).toLowerCase()}${part.slice(1)}`,
  );
  return `Declared: ${text.join(', ')}`;
}

/**
 * The badges the member card shows during a round for what the member declared: the spell name, "Fighting
 * withdrawal", "Retreat", the slow weapon, "Averting eyes", or "Using a mirror". A scroll shows its spell.
 */
export function declaredBadges(declaration: TacticalDeclaration | undefined, ctx: TextContext): string[] {
  if (!declaration) return [];
  const badges: string[] = [];
  if (declaration.spell_id) badges.push(spellFormName(declaration.spell_id, declaration.reversed, ctx));
  else if (declaration.item_id) badges.push(`Read ${itemNoun(declaration.item_id, ctx)}`);
  if (declaration.weapon_id) badges.push(capital(weaponName(declaration.weapon_id, ctx)));
  if (declaration.move) badges.push(battleMoveLabel(declaration.move));
  if (declaration.gaze_defense) badges.push(gazeLabel(declaration.gaze_defense));
  return badges;
}

// Moves -----------------------------------------------------------------------------------------------------

/** Builds a path by following each move's `via` back to the member's square, as the preview states them. */
export function pathTo(preview: TacticalTurnPreview, square: Square): Square[] {
  const vias = new Map<string, Square>();
  for (const move of preview.moves) vias.set(keyOfSquare(move.square), move.via);
  for (const [passed, via] of preview.pass_through) vias.set(keyOfSquare(passed), via);
  const path: Square[] = [square];
  let guard = 0;
  for (;;) {
    const last = path[path.length - 1];
    const via = last === undefined ? undefined : vias.get(keyOfSquare(last));
    if (via === undefined || guard++ > 600) break;
    path.push(via);
  }
  return path.reverse();
}

/** The move option that ends on a square, or `undefined`. */
export function moveTo(preview: TacticalTurnPreview, square: Square): TacticalMoveOption | undefined {
  const key = keyOfSquare(square);
  return preview.moves.find((move) => keyOfSquare(move.square) === key);
}

/** The squares a member can move to, with whether arriving there ends the move. */
export function moveHighlights(preview: TacticalTurnPreview): NonNullable<BoardHighlights['moves']> {
  return new Map(preview.moves.map((move) => [keyOfSquare(move.square), { endsMove: move.ends_move }]));
}

/**
 * Whether an enemy ends a move to any square the member can reach. A web ends a move too, and bxapi lists it among the
 * hazards on the way.
 */
export function anyMoveEnds(preview: TacticalTurnPreview): boolean {
  return preview.moves.some((move) => move.ends_move && !move.hazards.includes('web'));
}

/**
 * The codes of a `move_rejection` whose refusal answers an action the person tried, such as "The party's turn has
 * moved past that." The move hint shows before the person has tried anything, so that text refers to nothing there.
 */
const ANSWERS_AN_ACTION: ReadonlySet<string> = new Set(['tactical.phase.passed']);

/**
 * The standing line under a member's card: how to move, why the member can't move, or `null` for no line. The turn
 * panel and the phone's battle sheet show the same line. A reason whose refusal answers an action the person tried
 * gives no line, and the choices that remain on screen show what the member can still do.
 */
export function moveHint(preview: TacticalTurnPreview, ctx: TextContext): string | null {
  if (preview.moves.length > 0) {
    return anyMoveEnds(preview)
      ? 'Select a highlighted square to move. A move ends next to an enemy.'
      : 'Select a highlighted square to move.';
  }
  const why = preview.move_rejection;
  if (!why || ANSWERS_AN_ACTION.has(why.code)) return null;
  return describeRejection({ code: why.code, params: toParamMap(why.params) }, ctx);
}

/**
 * The line under a deserter's card, which takes the place of {@link moveHint}: that they only flee, that they can't move
 * at all, or why they can't move now, such as from melee without a declared retreat. It's `null` once their move is
 * over, when what remains is the end of their turn.
 */
export function deserterHint(preview: TacticalTurnPreview, name: string, ctx: TextContext): string | null {
  if (preview.moves.length > 0 || preview.exits.length > 0)
    return `${name} won't do anything but flee. Move them toward an exit.`;
  const why = preview.move_rejection;
  if (why?.code === 'tactical.move.cannot_move') return `${name} wants to flee but can't move.`;
  return moveHint(preview, ctx);
}

// Attacks ---------------------------------------------------------------------------------------------------

/** A target and the ways the member can attack it. */
export interface AttackGroup {
  targetId: string;
  options: TacticalAttackOption[];
}

/** Groups a preview's attacks by target, in the order bxapi lists them. */
export function groupAttacks(preview: TacticalTurnPreview): AttackGroup[] {
  const groups: AttackGroup[] = [];
  for (const option of preview.attacks) {
    const group = groups.find((entry) => entry.targetId === option.target_id);
    if (group) group.options.push(option);
    else groups.push({ targetId: option.target_id, options: [option] });
  }
  return groups;
}

/** The words of a missile's range band: "short range". */
export function rangeBandLabel(band: string | null | undefined): string {
  return band ? `${band} range` : '';
}

/** The phase of an attack, for the confirmation under phases. */
export function phaseOfAttack(option: TacticalAttackOption): Phase {
  return attackPhase(option);
}

/** How a menu tells an option's weapon and ammunition from the others it lists. */
export interface Naming {
  /** Whether to name the ammunition, for a weapon that fires more than one kind. */
  ammunition?: boolean;
  /** The ordinal that tells the weapon from another named alike, such as "first". */
  weaponNth?: string | null;
  /** The ordinal that tells the ammunition from another stack named alike. */
  ammunitionNth?: string | null;
}

/**
 * The name of the stack a missile option fires, in the plural: "silver-tipped arrows", or "second stack of
 * arrows". It's `null` when the menu doesn't name it.
 */
export function ammunitionName(
  option: Pick<TacticalAttackOption, 'ammunition_id'>,
  ctx: TextContext,
  { ammunition = false, ammunitionNth = null }: Naming,
): string | null {
  if (!ammunition || !option.ammunition_id) return null;
  const noun = itemNoun(option.ammunition_id, ctx, 2);
  return ammunitionNth ? `${ammunitionNth} stack of ${noun}` : noun;
}

const STAB_REASONS: Record<NonNullable<TacticalAttackOption['back_stab']>, string> = {
  surprise: 'by surprise',
  // The game rolls hide in shadows in secret, so the thief may not be hidden.
  hiding: 'if hidden',
  engaged: 'from behind',
};

/**
 * What makes a back-stab legal, or the condition for it, after its weapon: "from behind" or "if hidden". It's `null` for
 * any other attack.
 */
export function backStabReason(option: TacticalAttackOption): string | null {
  return option.back_stab == null ? null : STAB_REASONS[option.back_stab];
}

/**
 * The word for a weapon option in a menu: a melee weapon alone, a missile with its range band, and a missile from a
 * weapon that fires more than one kind of ammunition with the ammunition between: "Short bow, silver-tipped arrows,
 * long range". A back-stab says what makes it legal: "Dagger, from behind". Two weapons that read alike are told apart
 * by an ordinal: "First dagger".
 *
 * @param naming - How the menu tells the option from the others.
 */
export function weaponLabel(option: TacticalAttackOption, ctx: TextContext, naming: Naming = {}): string {
  const nth = naming.weaponNth;
  const noun = option.weapon_id ? itemNoun(option.weapon_id, ctx) : null;
  const weapon = noun === null ? 'Unarmed' : capital(nth ? `${nth} ${noun}` : noun);
  const parts = [weapon];
  const stack = ammunitionName(option, ctx, naming);
  if (stack) parts.push(stack);
  if (option.kind === 'missile' && option.range_band) parts.push(rangeBandLabel(option.range_band));
  const stab = backStabReason(option);
  if (stab) parts.push(stab);
  return parts.join(', ');
}

/**
 * Whether the options include the same weapon firing more than one kind of ammunition, which is when a menu names the
 * ammunition.
 */
export function firesSeveralKinds(
  option: TacticalAttackOption | TacticalBodyAttackOption,
  options: readonly (TacticalAttackOption | TacticalBodyAttackOption)[],
): boolean {
  return options.some(
    (other) =>
      other.weapon_id === option.weapon_id &&
      (other.ammunition_id ?? null) !== (option.ammunition_id ?? null),
  );
}

const ORDINALS = [
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
];

/** The word for the nth thing of a kind, counting from one: "first", "second", ... "11th". */
export function ordinalWord(n: number): string {
  return ORDINALS[n - 1] ?? `${n}th`;
}

/**
 * The key of an attack as a command: the weapon, the ammunition, and whether it is a back-stab or a blow or a shot.
 * Two options with the same key send the same command, so they are one choice. Two weapons of one kind that have
 * different instances, such as a magic dagger and a plain one, have different keys.
 */
export function attackKey(option: TacticalAttackOption | TacticalBodyAttackOption): string {
  return [
    option.target_id,
    option.weapon_id ?? '',
    option.ammunition_id ?? '',
    option.kind,
    'back_stab' in option && option.back_stab != null ? 'back-stab' : '',
  ].join('|');
}

/** The IDs of a character's weapons and gear in the order the character sheet lists them: wielded first, then the pack. */
export function sheetItemOrder(inventory: unknown): string[] {
  const model = readInventory(inventory);
  return [...model.wielded, ...model.pack].map((entry) => entry.commandId);
}

/**
 * The options a menu lists, each with its label. Two options that send the same command are one choice, and the menu
 * lists the first. A missile from a weapon that fires several kinds of ammunition names the ammunition. When two
 * different choices would read the same, each item that differs takes an ordinal in the order the character sheet lists
 * the items: "First dagger" and "Second dagger" for two daggers that aren't the same item, or "first stack
 * of arrows" and "second stack of arrows" for two stacks that one bow fires.
 *
 * @param text - The label of an option, given how it's told from the others.
 * @param order - The IDs of the character's items in the order the sheet lists them.
 */
export function attackEntries<T extends TacticalAttackOption | TacticalBodyAttackOption>(
  options: readonly T[],
  text: (option: T, naming: Naming) => string,
  order: readonly string[] = [],
): { option: T; label: string }[] {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const option of options) {
    const key = attackKey(option);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(option);
  }
  const plain = unique.map((option) => text(option, { ammunition: firesSeveralKinds(option, options) }));
  const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  /** The ordinal of an item among those of options that read alike, or `null` when they all have the same one. */
  const nthOf = (id: string | null | undefined, alike: readonly (string | null | undefined)[]) => {
    const items = [...new Set(alike.map((one) => one ?? ''))].sort((a, b) => rank(a) - rank(b));
    return items.length < 2 ? null : ordinalWord(items.indexOf(id ?? '') + 1);
  };
  return unique.map((option, index) => {
    const same = unique.filter((_, other) => plain[other] === plain[index]);
    if (same.length < 2) return { option, label: plain[index] ?? '' };
    const naming: Naming = {
      ammunition: firesSeveralKinds(option, options),
      weaponNth: nthOf(
        option.weapon_id,
        same.map((one) => one.weapon_id),
      ),
      ammunitionNth: nthOf(
        option.ammunition_id,
        same.map((one) => one.ammunition_id),
      ),
    };
    return { option, label: text(option, naming) };
  });
}

/** The creatures the member can attack or choose, in the order the preview lists them, each once. */
export function attackTargetIds(preview: TacticalTurnPreview | undefined): string[] {
  if (!preview || preview.rejection) return [];
  return [...new Set(preview.attacks.map((attack) => attack.target_id))];
}

// The round -------------------------------------------------------------------------------------------------

/** The round to name in a heading: the open round, or the next one between rounds. */
export function roundToShow(view: TacticalView): number {
  return view.round_open ? view.round : view.round + 1;
}
