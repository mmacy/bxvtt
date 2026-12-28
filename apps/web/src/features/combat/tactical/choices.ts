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
import { exitLabel, possessiveBody, why } from './actions';
import type { Square } from './board';
import { keyOfSquare } from './board/util';
import { ammunitionName, attackEntries, backStabReason, rangeBandLabel, type Naming } from './model';
import { attackVerb, beyond, exitSide, type DoorwayEnd, type ExitEnds } from './tactics';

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
  /** `under` is set when a figure stands over the body. A click and Enter then go to the figure, and the menu lists the blow. */
  | { kind: 'body'; option: TacticalBodyAttackOption; under?: boolean }
  | { kind: 'give'; option: TacticalMagicOption; target: string }
  | { kind: 'wake'; option: TacticalMagicOption; target: string }
  | { kind: 'exit'; option: TacticalExitOption; end: DoorwayEnd | null };

/** A fallen creature's body on a square. */
export interface BodyAt {
  id: string;
  square: Square;
}

function same(a: Square | null, b: Square | null): boolean {
  return a !== null && b !== null && keyOfSquare(a) === keyOfSquare(b);
}

/** The bodies on a place's square, under a figure too. Several creatures can fall on the same square. */
export function bodiesAt(place: Place, bodies: readonly BodyAt[]): BodyAt[] {
  return bodies.filter((body) => same(body.square, place.square));
}

/** The exit option that a place lies just past, the cheapest if several squares reach it. */
export function exitAtPlace(preview: TacticalTurnPreview, place: Place): TacticalExitOption | undefined {
  if (place.tokenId) return undefined;
  const found = preview.exits.filter((option) => {
    if (place.exitEdge !== null && option.exit === place.exitEdge) return true;
    return same(beyond(option.square, exitSide(option)), place.cell);
  });
  return found.reduce<TacticalExitOption | undefined>(
    (best, option) => (best === undefined || option.cost < best.cost ? option : best),
    undefined,
  );
}

/**
 * Every choice at a place, in the order a click takes the first. A figure of the party takes a gift or a wake, a monster
 * takes an attack, and the menu of either adds a blow at each body under it. A square takes a move, then a blow at each
 * body on it, then each exit on that square. The move comes before the blow, because a person who points at a
 * highlighted square wants to walk there.
 */
export function choicesAt(
  preview: TacticalTurnPreview,
  place: Place,
  bodies: readonly BodyAt[],
  partyIds: ReadonlySet<string>,
  ends?: ExitEnds,
  fieldMenu = false,
): Choice[] {
  const choices: Choice[] = [];
  const token = place.tokenId;
  const fallen = bodiesAt(place, bodies);
  const blows = fallen.flatMap((body) =>
    preview.body_attacks.filter((option) => option.target_id === body.id),
  );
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
    for (const option of blows) choices.push({ kind: 'body', option, under: true });
  } else {
    const move = preview.moves.find((entry) => same(entry.square, place.square));
    if (move) choices.push({ kind: 'move', option: move });
    for (const option of blows) choices.push({ kind: 'body', option });
  }
  // An exit on the square itself belongs only in the outdoor menu. The board takes a direct
  // exit only when the player points beyond the edge.
  if (!fieldMenu && (token !== null || fallen.length || choices.length)) return choices;
  const exits = fieldMenu ? preview.exits.filter((option) => same(option.square, place.square)) : [];
  if (!exits.length && !choices.length) {
    const beyond = exitAtPlace(preview, place);
    if (beyond) exits.push(beyond);
  }
  for (const option of exits) choices.push({ kind: 'exit', option, end: ends?.get(option.exit) ?? null });
  return choices;
}

/** The weapon of an attack as a phrase: `the sword`. */
function theWeapon(
  weaponId: string | null | undefined,
  ctx: TextContext,
  nth: string | null = null,
): string | null {
  if (!weaponId) return null;
  const noun = itemNoun(weaponId, ctx);
  return `the ${nth ? `${nth} ${noun}` : noun}`;
}

/**
 * The menu line and the tip line of an attack: "Attack with the sword", "Shoot with the sling, short range", "Throw
 * the dagger, short range", "Back-stab with the dagger, from behind", "Back-stab with the dagger if hidden". The verb
 * comes from the option: a shot names ammunition, a missile without any is thrown.
 *
 * @param band - Whether to name the range band.
 * @param naming - How the menu tells the option from the others.
 */
export function attackText(
  option: TacticalAttackOption,
  ctx: TextContext,
  band = true,
  naming: Naming = {},
): string {
  const weapon = theWeapon(option.weapon_id, ctx, naming.weaponNth);
  const reason = backStabReason(option);
  if (reason !== null) {
    // A condition belongs to the act, and any other reason stands beside it.
    const join = option.back_stab === 'hiding' ? ' ' : ', ';
    return `${weapon ? `Back-stab with ${weapon}` : 'Back-stab'}${join}${reason}`;
  }
  if (option.kind === 'missile') {
    const verb = attackVerb(option);
    const base =
      verb === 'Shoot' ? (weapon ? `Shoot with ${weapon}` : 'Shoot') : weapon ? `Throw ${weapon}` : 'Throw';
    const stack = ammunitionName(option, ctx, naming);
    const named = stack ? `${base}, ${stack}` : base;
    return band && option.range_band ? `${named}, ${rangeBandLabel(option.range_band)}` : named;
  }
  return weapon ? `Attack with ${weapon}` : 'Attack unarmed';
}

/**
 * What a blow at a body does: "Strike Goblin 1's body with the sword", "Throw the dagger at Goblin 1's body", or "Shoot
 * Goblin 1's body with the sling". The verb comes from the option, as {@link attackText} says.
 *
 * @param body - The body as a phrase, such as "Goblin 1's body", or "the body" where the text around it names it.
 * @param naming - How the menu tells the blow from the others.
 */
function bodyText(
  option: TacticalBodyAttackOption,
  body: string,
  ctx: TextContext,
  naming: Naming = {},
): string {
  const weapon = theWeapon(option.weapon_id, ctx, naming.weaponNth);
  const verb = attackVerb(option);
  if (verb === 'Throw' && weapon) return `Throw ${weapon} at ${body}`;
  const base = `${verb === 'Shoot' ? 'Shoot' : 'Strike'} ${body}${weapon ? ` with ${weapon}` : ''}`;
  const stack = ammunitionName(option, ctx, naming);
  return stack ? `${base}, ${stack}` : base;
}

/** The label of a choice in the menu of every choice at a place. */
export function choiceLabel(choice: Choice, ctx: TextContext): string {
  switch (choice.kind) {
    case 'move':
      return 'Move here';
    case 'attack':
      return attackText(choice.option, ctx, false);
    case 'body':
      return bodyText(choice.option, possessiveBody(choice.option.target_id, ctx), ctx);
    case 'give':
      return `Give ${choice.option.item_id ? itemName(choice.option.item_id, ctx) : 'an item'} to ${memberName(choice.target, ctx)}`;
    case 'wake':
      return `Wake ${memberName(choice.target, ctx)}`;
    case 'exit':
      return exitLabel(exitSide(choice.option), choice.end);
  }
}

/**
 * The entries of the menu of every choice at a place. Attacks that send the same command are one choice, on a creature or
 * on a body. A shot from a weapon that fires several kinds of ammunition names the ammunition, and two different items
 * that read the same take an ordinal in the order the character sheet lists them, such as "Throw the first dagger".
 *
 * @param order - The IDs of the selected member's items in the order the sheet lists them.
 */
export function menuChoices(
  choices: readonly Choice[],
  ctx: TextContext,
  order: readonly string[] = [],
): { choice: Choice; label: string }[] {
  const attacks = choices.flatMap((choice) => (choice.kind === 'attack' ? [choice.option] : []));
  const blows = choices.flatMap((choice) => (choice.kind === 'body' ? [choice.option] : []));
  const named = new Map<TacticalAttackOption | TacticalBodyAttackOption, string>(
    [
      ...attackEntries(attacks, (option, naming) => attackText(option, ctx, false, naming), order),
      ...attackEntries(
        blows,
        (option, naming) => bodyText(option, possessiveBody(option.target_id, ctx), ctx, naming),
        order,
      ),
    ].map((entry) => [entry.option, entry.label]),
  );
  const seen = new Set<string>();
  const entries: { choice: Choice; label: string }[] = [];
  for (const choice of choices) {
    const label =
      choice.kind === 'attack' || choice.kind === 'body'
        ? named.get(choice.option)
        : choiceLabel(choice, ctx);
    if (label === undefined || seen.has(label)) continue;
    seen.add(label);
    entries.push({ choice, label });
  }
  return entries;
}

/** The line a tip gives for a choice: what a click does. */
export function choiceTipLine(choice: Choice, ctx: TextContext): string {
  if (choice.kind === 'attack') return attackText(choice.option, ctx);
  // The tip's first line names the body.
  return choice.kind === 'body' ? bodyText(choice.option, 'the body', ctx) : choiceLabel(choice, ctx);
}

/**
 * The choice that a click takes at a place: the first, but for handing an item over, waking, and a blow at a body under
 * a figure, which go through the menu.
 */
export function clickChoice(choices: readonly Choice[]): Choice | undefined {
  return choices.find(
    (choice) => choice.kind !== 'give' && choice.kind !== 'wake' && !(choice.kind === 'body' && choice.under),
  );
}

/**
 * The choice that Enter takes at a place, for the board's cursor. It is the first of a move, an attack, a blow at a
 * body, or an exit. At a member of the party it is waking, or handing over the one item that can be given. With
 * several items to give, Enter selects the member and the menu lists what can be given.
 */
export function enterChoice(choices: readonly Choice[]): Choice | undefined {
  const first = clickChoice(choices);
  if (first) return first;
  const wake = choices.find((choice) => choice.kind === 'wake');
  if (wake) return wake;
  const gifts = choices.filter((choice) => choice.kind === 'give');
  return gifts.length === 1 ? gifts[0] : undefined;
}

/**
 * The sentence that says what Enter does at a place, or `null` where the spec words none (4.9 gives the sentences
 * for a move, an attack, a body, an exit, a gift, a wake, and an area, and a screen reader hears what is on the
 * square from the board itself).
 *
 * @param choices - Every choice at the place, which says whether several items can be given.
 */
export function enterSentence(
  choice: Choice | undefined,
  name: string,
  ctx: TextContext,
  choices: readonly Choice[] = [],
): string | null {
  if (choice === undefined) return null;
  switch (choice.kind) {
    case 'move':
      return choice.option.ends_move ? `Enter ends ${name}'s move here.` : `Enter moves ${name} here.`;
    case 'attack': {
      const weapon = theWeapon(choice.option.weapon_id, ctx) ?? 'no weapon';
      if (choice.option.back_stab != null) {
        const condition = choice.option.back_stab === 'hiding' ? ` ${backStabReason(choice.option)}` : '';
        return `Enter back-stabs with ${weapon}${condition}.`;
      }
      if (choice.option.kind === 'missile') {
        const band = choice.option.range_band ? `, ${rangeBandLabel(choice.option.range_band)}` : '';
        return attackVerb(choice.option) === 'Shoot'
          ? `Enter shoots with ${weapon}${band}.`
          : `Enter throws ${weapon}${band}.`;
      }
      return `Enter attacks with ${weapon}.`;
    }
    case 'exit':
      return 'Press Enter to try this exit.';
    case 'body': {
      const weapon = theWeapon(choice.option.weapon_id, ctx);
      const verb = attackVerb(choice.option);
      if (verb === 'Throw' && weapon) return `Enter throws ${weapon} at the body.`;
      const strikes = verb === 'Shoot' ? 'shoots' : 'strikes';
      return weapon ? `Enter ${strikes} the body with ${weapon}.` : `Enter ${strikes} the body.`;
    }
    case 'wake':
      return `Enter wakes ${memberName(choice.target, ctx)}.`;
    case 'give': {
      const gifts = choices.filter((entry) => entry.kind === 'give');
      if (gifts.length > 1) return `Shift+F10 lists what ${name} can give.`;
      const item = choice.option.item_id ? itemNoun(choice.option.item_id, ctx) : 'item';
      return `Enter gives the ${item} to ${memberName(choice.target, ctx)}.`;
    }
  }
}

/**
 * The reason that nothing can be done at a place with no choice: why the member can't move, or that it is out of reach.
 * Once the party's turn has passed movement, the reason names moving, because the person pointed at a square. The
 * refusal's own text answers an action the person tried.
 */
export function noChoiceReason(
  preview: TacticalTurnPreview,
  place: Place,
  name: string,
  ctx: TextContext,
  suffix = '',
): string {
  const stuck = preview.move_rejection;
  if (!place.tokenId && preview.moves.length === 0 && stuck) {
    if (stuck.code === 'tactical.phase.passed')
      return `It's too late in the party's turn for ${name} to move.`;
    return why(stuck, ctx);
  }
  return `Out of ${name}'s reach${suffix}.`;
}
