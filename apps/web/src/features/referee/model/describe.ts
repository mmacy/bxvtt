/**
 * Sentences for the parts of an adventure document that the text layer doesn't describe: trigger patterns,
 * gate and trigger conditions, consequences and rewards, trap effects, and keyed encounters. Each names things
 * through the text context and the adventure, so the referee reads names instead of IDs. A flag is the exception:
 * its key and values read exactly as the adventure writes them, because the referee types them back.
 *
 * The sentences come in two forms. A `…Rich` function returns {@link Rich} parts, which `RichText` renders with
 * each flag key and value in a `Literal`. The matching `…Text` function returns the same sentence as plain text,
 * for a tooltip, an accessible name, a select option, or a search, with a string value in straight double quotes:
 * `Set priory.sluice to "open".`
 */
import type { components } from '@bxvtt/shared/bxapi';
import {
  areaName,
  capitalizeFirst,
  castName,
  coinName,
  refereeAreaInSentence,
  commandInfo,
  conditionLabel,
  count,
  directionLabel,
  dungeonName,
  formatCoins,
  formatDice,
  formatFeet,
  itemName,
  monsterTemplateLabels,
  prettifyId,
  saveVersus,
  signed,
  stanceLabel,
  timeUnitNoun,
  withArticle,
  type TextContext,
} from '@bxvtt/shared/text';
import {
  bundledMonsterLabel,
  type Adventure,
  type Condition,
  type Consequence,
  type KeyedEncounter,
  type TrapSpec,
  type TriggerClause,
  type TriggerPattern,
} from './adventure';

type Schemas = components['schemas'];

/** What to call a monster template, one or several: `goblin`, `goblins`. */
export function templateLabel(templateId: string, adventure: Adventure | null, amount = 1): string {
  const labels = bundledMonsterLabel(adventure, templateId) ?? monsterTemplateLabels(templateId);
  const one = labels?.label ?? prettifyId(templateId);
  const many = labels?.labelPlural ?? `${one}s`;
  return amount === 1 ? one : many;
}

/** What the players see in place of a bundled monster, when the author disguised it, such as `robed corpse`. */
export function templateDisguise(templateId: string, adventure: Adventure | null): string | null {
  return bundledMonsterLabel(adventure, templateId)?.disguise ?? null;
}

/** A number of monsters, given as dice or a fixed number: `2 goblins`, `1d3 giant toads`. */
export function monsterCount(
  templateId: string,
  countFixed: number | null | undefined,
  countDice: string | null | undefined,
  adventure: Adventure | null,
): string {
  if (countFixed === 1 && bundledMonsterLabel(adventure, templateId)?.proper) {
    return templateLabel(templateId, adventure);
  }
  if (countFixed !== null && countFixed !== undefined) {
    return `${countFixed} ${templateLabel(templateId, adventure, countFixed)}`;
  }
  if (countDice) return `${formatDice(countDice)} ${templateLabel(templateId, adventure, 2)}`;
  return templateLabel(templateId, adventure, 2);
}

/** A flag's value, as osrlib stores it: a string, an integer, or a boolean. */
export type FlagValue = string | number | boolean;

/**
 * One part of a referee sentence: plain text, a flag key, or a flag value. A value has a `note` such as `(text)`
 * when the same key uses the same text in two types, so the referee can tell `"3"` from `3`.
 */
export type Part = string | { flag: string } | { value: FlagValue; note?: string };

/** A referee sentence, in parts. */
export type Rich = readonly Part[];

export function isFlagValue(value: unknown): value is FlagValue {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

/** A flag value in plain text: a string in straight double quotes, a number in digits, `true` or `false`. */
export function plainFlagValue(value: FlagValue): string {
  return typeof value === 'string' ? `"${value}"` : String(value);
}

/** A sentence in plain text, with keys as written and string values in straight double quotes. */
export function plainText(rich: Rich): string {
  return rich
    .map((part) => {
      if (typeof part === 'string') return part;
      if ('flag' in part) return part.flag;
      return part.note ? `${plainFlagValue(part.value)} ${part.note}` : plainFlagValue(part.value);
    })
    .join('');
}

const VALUE_TYPE_NOTE: Record<string, string> = {
  string: '(text)',
  number: '(number)',
  boolean: '(true or false)',
};

/** What stands for a value of empty text, which has nothing to show. */
const EMPTY_TEXT_NOTE = '(empty text)';

const valueIndexes = new WeakMap<Adventure, Map<string, FlagValue[]>>();

/** Every value the adventure writes, checks, or watches for each flag key, by key, in document order. */
export function authoredFlagValues(adventure: Adventure): Map<string, FlagValue[]> {
  const cached = valueIndexes.get(adventure);
  if (cached) return cached;
  const index = new Map<string, FlagValue[]>();
  const add = (key: unknown, value: unknown) => {
    if (typeof key !== 'string' || !isFlagValue(value)) return;
    const list = index.get(key) ?? [];
    if (!list.some((v) => v === value)) list.push(value);
    index.set(key, list);
  };
  const visit = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (typeof node !== 'object' || node === null) return;
    const record = node as Record<string, unknown>;
    if (
      record.command_type === 'set_flag' ||
      record.condition_type === 'flag_equals' ||
      record.pattern_type === 'flag_set'
    ) {
      add(record.key, record.value);
    }
    Object.values(record).forEach(visit);
  };
  visit(adventure.triggers);
  visit(adventure.quests);
  for (const dungeon of adventure.dungeons) {
    for (const level of dungeon.levels) {
      visit(level.edges);
      visit(level.transitions);
    }
  }
  valueIndexes.set(adventure, index);
  return index;
}

/**
 * A value part, with a type note when the key uses the same text in another type. A value of empty text has no
 * text to show, so its note says what it is.
 */
export function valuePart(key: string, value: FlagValue, adventure: Adventure | null | undefined): Part {
  if (value === '') return { value, note: EMPTY_TEXT_NOTE };
  const others = adventure ? (authoredFlagValues(adventure).get(key) ?? []) : [];
  const clash = others.some((other) => typeof other !== typeof value && String(other) === String(value));
  return clash ? { value, note: VALUE_TYPE_NOTE[typeof value] } : { value };
}

/**
 * A sentence fragment that starts with a capital, made fit to follow another word: a leading `The`, `A`, or
 * `An` becomes lower case, and a name such as `Gashnak One-Ear` keeps its capitals.
 */
export function asClause(text: string): string {
  return /^(The|A|An)\s/.test(text) ? `${text[0]?.toLowerCase() ?? ''}${text.slice(1)}` : text;
}

/** {@link asClause} for a sentence in parts. */
export function asClauseRich(rich: Rich): Rich {
  const [first, ...rest] = rich;
  return typeof first === 'string' ? [asClause(first), ...rest] : rich;
}

/**
 * An area's name inside a sentence, with an article: `the gatehouse stair`, `the Drain Folk warren`, `the chapel of
 * Saint Corvane`. A key number moves to the end: `4. Old kitchen` gives `the old kitchen (4)`.
 */
export function areaInSentence(name: string): string {
  return refereeAreaInSentence(name);
}

/**
 * Where a trigger's spawn puts the creatures: up to its distance, which the game caps at the room or the party's line of
 * sight, or next to the party at 0.
 */
function spawnDistance(distanceFeet: unknown): string {
  const feet = Number(distanceFeet ?? 0);
  return feet === 0 ? 'next to the party' : `up to ${formatFeet(feet)} away`;
}

/**
 * An item inside a sentence. An item the adventure names after someone, such as Miller Aske's strongbox, keeps
 * its capitals and takes no article. Every other item reads as the text layer names it.
 */
function itemInSentence(itemId: string, ctx: TextContext, adventure: Adventure | null): string {
  const own = adventure?.items.find((item) => item.id === itemId);
  if (own && /^[A-Z][\w-]*(?:'s)?\s+[A-Z]/.test(own.name)) return own.name;
  return itemName(itemId, ctx);
}

/** A dungeon's name inside a sentence: a leading `The` becomes `the`. */
function dungeonInSentence(id: string, ctx: TextContext): string {
  return dungeonName(id, ctx).replace(/^The\s/, 'the ');
}

/** Who joins the party, for a trigger that watches for one kind of member and names nobody. */
const JOINERS: Record<Schemas['MemberKind'], string> = {
  player_character: 'A player character',
  retainer: 'A retainer',
  companion: 'A companion',
};

/** How a member leaves the party, for a trigger that watches for one reason. */
const LEAVES: Record<Schemas['MemberLeaveReason'], (who: string) => string> = {
  left: (who) => `${who} leaves the party when the adventure says so`,
  removed: (who) => `${who} is removed from the party`,
  deserted: (who) => `${who} deserts the party`,
  quit: (who) => `${who} quits`,
  dismissed: (who) => `The party dismisses ${who}`,
  left_behind: (who) => `The party leaves ${who} behind`,
  retired: (who) => `${who} retires`,
};

/** What makes a trigger, objective, or quest activation fire, as a sentence fragment starting with a capital. */
export function patternRich(pattern: TriggerPattern, ctx: TextContext, adventure?: Adventure | null): Rich {
  switch (pattern.pattern_type) {
    case 'area_entered':
      return [
        `The party enters ${areaInSentence(areaName(pattern.area_id, ctx, pattern.dungeon_id, pattern.level_number))}`,
      ];
    case 'level_entered':
      return [
        `The party reaches level ${pattern.level_number} of ${dungeonInSentence(pattern.dungeon_id, ctx)}`,
      ];
    case 'dungeon_entered':
      return [`The party enters ${dungeonInSentence(pattern.dungeon_id, ctx)}`];
    case 'town_entered':
      return [ctx.townName ? `The party returns to ${ctx.townName}` : 'The party returns to town'];
    case 'hex_entered':
      return [`The party enters hex ${pattern.at}`];
    case 'item_acquired':
      return [`A member gets ${itemInSentence(pattern.item_id, ctx, adventure ?? null)}`];
    case 'monster_defeated': {
      const bundled = bundledMonsterLabel(adventure ?? null, pattern.template_id);
      if (bundled?.proper) return [`${bundled.label} is slain or routed`];
      const label = bundled?.label ?? withArticleLabel(pattern.template_id);
      return [`${capitalizeFirst(bundled ? withArticle(label) : label)} is slain or routed`];
    }
    case 'flag_set':
      return isFlagValue(pattern.value)
        ? [{ flag: pattern.key }, ' is set to ', valuePart(pattern.key, pattern.value, adventure)]
        : [{ flag: pattern.key }, ' is set to any value'];
    case 'feature_used':
      return [featureUsedText(pattern, ctx, adventure ?? null)];
    case 'dawn_dusk':
      return [pattern.moment === 'dawn' ? 'At dawn' : 'At dusk'];
    case 'member_joined':
      if (pattern.character_ref != null)
        return [`${capitalizeFirst(castName(pattern.character_ref, ctx))} joins the party`];
      return [`${pattern.kind == null ? 'A member' : JOINERS[pattern.kind]} joins the party`];
    case 'member_left': {
      const who = pattern.character_ref == null ? 'a member' : castName(pattern.character_ref, ctx);
      return [
        capitalizeFirst(
          pattern.reason == null ? `${who} leaves the party for any reason` : LEAVES[pattern.reason](who),
        ),
      ];
    }
    case 'member_died':
      return [
        `${pattern.character_ref == null ? 'A member' : capitalizeFirst(castName(pattern.character_ref, ctx))} dies`,
      ];
    default:
      return ['Something happens in play'];
  }
}

/** The party doing something with a feature: `The party selects "Turn the winch" in the sluice room`. */
function featureUsedText(
  pattern: Extract<TriggerPattern, { pattern_type: 'feature_used' }>,
  ctx: TextContext,
  adventure: Adventure | null,
): string {
  const level = adventure?.dungeons
    .find((dungeon) => dungeon.id === pattern.dungeon_id)
    ?.levels.find((entry) => entry.number === pattern.level_number);
  const isIt = (feature: { id: string }) => feature.id === pattern.feature_id;
  const area = level?.areas.find((entry) => entry.features?.some(isIt));
  const inTown = pattern.dungeon_id == null;
  const features = inTown ? adventure?.town.features : (area?.features ?? level?.features);
  const feature = features?.find(isIt);
  const uses = [...(feature?.use ? [feature.use] : []), ...(feature?.uses ?? [])].filter(
    (use) => pattern.use_id == null || use.id === pattern.use_id,
  );
  // A pattern for every use of a feature with several has no one label.
  const what = uses.length === 1 ? `selects "${uses[0]?.label}"` : `uses ${prettifyId(pattern.feature_id)}`;
  if (inTown) return `The party ${what} in ${ctx.townName ?? 'town'}`;
  if (!area) return `The party ${what}`;
  return `The party ${what} in ${areaInSentence(areaName(area.id, ctx, pattern.dungeon_id, pattern.level_number))}`;
}

/** {@link patternRich} in plain text. */
export function patternText(pattern: TriggerPattern, ctx: TextContext, adventure?: Adventure | null): string {
  return plainText(patternRich(pattern, ctx, adventure));
}

function withArticleLabel(templateId: string): string {
  const label = monsterTemplateLabels(templateId)?.label ?? prettifyId(templateId);
  return /^[aeiou]/i.test(label) ? `an ${label}` : `a ${label}`;
}

/** A gate, trigger, or quest condition, as a sentence fragment: `a member carries holy water, which is used up`. */
export function conditionRich(condition: Condition, ctx: TextContext, adventure?: Adventure | null): Rich {
  switch (condition.condition_type) {
    case 'has_item':
      return [
        `a member carries ${itemInSentence(condition.item_id, ctx, adventure ?? null)}${condition.consumes ? ', which is used up' : ''}`,
      ];
    case 'flag_equals':
      return [
        { flag: condition.key },
        condition.negate ? " isn't " : ' is ',
        valuePart(condition.key, condition.value, adventure),
      ];
    case 'effect_active':
      return [`a member is under the effect ${prettifyId(condition.kind)}`];
    case 'time_of_day': {
      const day = (condition.period === 'day') !== (condition.negate ?? false);
      return [day ? 'by day' : 'by night'];
    }
    case 'keyed_group': {
      const name = areaName(condition.area_id, ctx, condition.dungeon_id, condition.level_number);
      const are = condition.negate ? "aren't" : 'are';
      const state = { calm: 'calm', present: 'there', gone: 'gone' }[condition.state];
      return [`the monsters of ${areaInSentence(name)} ${are} ${state}`];
    }
    default:
      return ['a condition holds'];
  }
}

/** {@link conditionRich} in plain text. */
export function conditionText(condition: Condition, ctx: TextContext, adventure?: Adventure | null): string {
  return plainText(conditionRich(condition, ctx, adventure));
}

/** Conditions joined into one clause: `a member carries holy water and \`priory.sluice\` is \`open\``. */
export function conditionsRich(
  conditions: readonly Condition[],
  ctx: TextContext,
  adventure?: Adventure | null,
): Rich {
  return conditions.flatMap((c, index) => [
    ...(index > 0 ? [' and '] : []),
    ...conditionRich(c, ctx, adventure),
  ]);
}

/** A trigger clause: its pattern, with its conditions when it has any, ending with a period. */
export function clauseRich(clause: TriggerClause, ctx: TextContext, adventure?: Adventure | null): Rich {
  const base = patternRich(clause.pattern, ctx, adventure);
  const conditions = clause.conditions ?? [];
  if (conditions.length === 0) return [...base, '.'];
  return [...base, ', while ', ...conditionsRich(conditions, ctx, adventure), '.'];
}

/** {@link clauseRich} in plain text. */
export function clauseText(clause: TriggerClause, ctx: TextContext, adventure?: Adventure | null): string {
  return plainText(clauseRich(clause, ctx, adventure));
}

/** Puts a grant with no recipient on the ground, where the engine leaves it. */
function grantText(what: string, c: Record<string, unknown>, ctx: TextContext): string {
  return c.character_id == null
    ? `Put ${what} on the ground.`
    : `Give ${what} to ${selectorText(c.character_id, ctx)}.`;
}

function selectorText(selector: unknown, ctx: TextContext): string {
  if (selector === '@party') return 'each living member';
  if (selector === '@first') return 'the first living member';
  if (selector === '@carrier') return 'whoever carries it';
  if (selector === '@retainers') return 'each retainer';
  if (typeof selector === 'string') return ctx.members[selector]?.name ?? 'a member';
  return 'a member';
}

function doorChanges(c: Record<string, unknown>): string {
  const parts: string[] = [];
  if (c.unstuck === true) parts.push('unstick');
  if (c.unstuck === false) parts.push('jam');
  if (c.open === true) parts.push('open');
  if (c.open === false) parts.push('close');
  if (c.unlocked === true) parts.push('unlock');
  if (c.unlocked === false) parts.push('lock');
  if (c.discovered === true) parts.push('reveal');
  if (c.discovered === false) parts.push('hide');
  if (c.wedged === true) parts.push('wedge');
  if (c.wedged === false) parts.push('free');
  return parts.length === 0 ? 'Change' : capitalizeFirst(parts.join(' and '));
}

/** What one consequence or reward does, as a sentence in parts. Only `set_flag` names a flag. */
export function consequenceRich(
  consequence: Consequence,
  ctx: TextContext,
  adventure: Adventure | null,
): Rich {
  const c = consequence as unknown as Record<string, unknown>;
  if (c.command_type === 'set_flag' && typeof c.key === 'string' && isFlagValue(c.value)) {
    return ['Set ', { flag: c.key }, ' to ', valuePart(c.key, c.value, adventure), '.'];
  }
  return [consequenceText(consequence, ctx, adventure)];
}

/** What one consequence or reward does, as a sentence. */
export function consequenceText(
  consequence: Consequence,
  ctx: TextContext,
  adventure: Adventure | null,
): string {
  const c = consequence as unknown as Record<string, unknown> & { command_type: string };
  switch (c.command_type) {
    case 'set_flag':
      // A well-formed `set_flag` reads from its parts, which never come back here.
      return typeof c.key === 'string' && isFlagValue(c.value)
        ? plainText(consequenceRich(consequence, ctx, adventure))
        : `Set ${String(c.key)}.`;
    case 'grant_coins':
      // Since osrlib 2.19.0 a grant can roll its coins, such as 3d6 gold pieces, in place of stating them.
      return typeof c.coins_dice === 'string'
        ? grantText(`${formatDice(c.coins_dice)} ${coinName(String(c.denomination ?? 'gp'))}`, c, ctx)
        : grantText(formatCoins((c.coins ?? {}) as Record<string, number>, 'long'), c, ctx);
    case 'remove_coins':
      return `Take ${formatCoins((c.coins ?? {}) as Record<string, number>, 'long')} from ${selectorText(c.character_id, ctx)}.`;
    case 'grant_item':
      return grantText(itemInSentence(String(c.item_id), ctx, adventure), c, ctx);
    case 'remove_item':
      return `Take ${itemInSentence(String(c.item_id), ctx, adventure)} from ${selectorText(c.character_id, ctx)}.`;
    case 'award_xp':
      return `Award ${count(Number(c.amount ?? 0), 'experience point')} to ${selectorText(c.character_id, ctx)}.`;
    case 'spawn_monsters':
      return `Spawn ${monsterCount(String(c.template_id), c.count_fixed as number | null, c.count_dice as string | null, adventure)} ${spawnDistance(c.distance_feet)}.`;
    case 'spawn_npc_party':
      return `Spawn a party of NPC adventurers ${spawnDistance(c.distance_feet)}.`;
    case 'set_door_state':
      return `${doorChanges(c)} the door on the ${directionLabel(String(c.direction)).toLowerCase()} side of cell ${String(c.x)}, ${String(c.y)} on level ${String(c.level_number)}.`;
    case 'place_party': {
      const location = (c.location ?? {}) as Record<string, unknown>;
      if (location.kind === 'town')
        return c.ends_expedition === true
          ? 'Move the party to town and end the expedition.'
          : 'Move the party to town.';
      if (location.kind === 'wilderness') return `Move the party to hex ${String(c.hex)}.`;
      return `Move the party to level ${String(location.level_number)} of ${dungeonInSentence(String(location.dungeon_id), ctx)}.`;
    }
    case 'advance_time': {
      const unit = String(c.unit ?? 'turn');
      if (typeof c.n_dice === 'string')
        return `Advance the clock ${formatDice(c.n_dice)} ${timeUnitNoun(unit, 2)}.`;
      const n = Number(c.n ?? 0);
      return `Advance the clock ${n} ${timeUnitNoun(unit, n)}.`;
    }
    case 'resolve_area': {
      const name = areaName(String(c.area_id), ctx, String(c.dungeon_id), Number(c.level_number));
      return `Clear ${areaInSentence(name)} of monsters.`;
    }
    case 'end_encounter':
      return 'End the encounter.';
    case 'join_party':
      return `Add ${castName(String(c.character_ref), ctx)} to the party.`;
    case 'leave_party':
      return `Remove ${castName(String(c.character_ref), ctx)} from the party.`;
    case 'check_loyalty': {
      const modifier = Number(c.modifier ?? 0);
      const how = modifier === 0 ? '' : `, with a ${signed(modifier)} modifier`;
      return `Check the loyalty of ${selectorText(c.member_id, ctx)}${how}.`;
    }
    default:
      return `${commandInfo(c.command_type).label}.`;
  }
}

/** What a trap does when it springs, as one or two sentences. */
export function trapText(trap: TrapSpec): string {
  const effect = trap.effect;
  const parts: string[] = [];
  if (effect.manual) parts.push(effect.manual);
  if (effect.kills) parts.push('It kills.');
  if (effect.damage_dice) parts.push(`It deals ${formatDice(effect.damage_dice)} damage.`);
  if (effect.volley_dice) parts.push(`It fires ${formatDice(effect.volley_dice)} times.`);
  if (effect.fall_feet) parts.push(`It drops its victim ${formatFeet(effect.fall_feet)}.`);
  if (effect.condition) {
    const unit = effect.condition_duration_unit ?? 'round';
    const duration = effect.condition_duration_dice
      ? ` for ${formatDice(effect.condition_duration_dice)} ${timeUnitNoun(unit, 2)}`
      : effect.condition_duration_amount
        ? ` for ${effect.condition_duration_amount} ${timeUnitNoun(unit, effect.condition_duration_amount)}`
        : '';
    parts.push(`It leaves its victim ${conditionLabel(effect.condition).toLowerCase()}${duration}.`);
  }
  if (effect.transition) parts.push(`It drops the party to level ${effect.transition.to_level_number}.`);
  if (effect.save) {
    const outcome = effect.save.on_save === 'half' ? 'halves the damage' : 'avoids it';
    const modifier = effect.save.modifier
      ? ` at ${effect.save.modifier > 0 ? '+' : ''}${effect.save.modifier}`
      : '';
    parts.push(`A save versus ${saveVersus(effect.save.category)}${modifier} ${outcome}.`);
  }
  if (parts.length === 0) parts.push('It has no automatic effect. Describe what happens.');
  return parts.join(' ');
}

/** When a trap springs and whom it hits: `Springs on entering. Hits whoever sets it off.` */
export function trapTriggerText(trap: TrapSpec): string {
  const when =
    trap.trigger === 'enter'
      ? trap.kind === 'room'
        ? 'Springs when someone enters.'
        : 'Springs when someone reaches it.'
      : 'Springs when someone opens it.';
  const who = trap.affects === 'party' ? 'It hits the whole party.' : 'It hits whoever sets it off.';
  return `${when} ${who}`;
}

/** A keyed encounter's monsters: `2 goblins and 1 hobgoblin`. */
export function encounterText(encounter: KeyedEncounter, adventure: Adventure | null): string {
  const parts = encounter.monsters.map((m) => {
    const text = monsterCount(m.template_id, m.count_fixed, m.count_dice, adventure);
    const disguise = templateDisguise(m.template_id, adventure);
    return disguise ? `${text} (seen as ${withArticle(disguise)})` : text;
  });
  if (parts.length <= 1) return parts[0] ?? 'No monsters';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** The facts of a keyed encounter that aren't its monsters, as short labels. */
export function encounterTags(encounter: KeyedEncounter): string[] {
  const tags: string[] = [];
  if (encounter.aware) tags.push('Aware of the party');
  if (encounter.stance) tags.push(stanceLabel(encounter.stance));
  if (encounter.hoard) tags.push('Lair hoard');
  return tags;
}
