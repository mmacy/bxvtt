import type { PlayerView } from '../bxapi';
import { isKnownEventType } from '../text/events';
import { rulebookIntro } from '../text/intro';
import type { GameEvent } from './game';

/**
 * Whether an ID is a party member's. Everyone else in a fight, a monster or an NPC adventurer, is on the
 * monsters' side.
 */
export type IsMember = (id: string) => boolean;

/**
 * A test for party members from the IDs a reader knows, such as the party in the player view or the members a
 * feed entry names. A party member's ID always starts with `character-`, so an ID with that prefix counts too.
 *
 * @param ids - The members' IDs.
 */
export function memberTest(ids: Iterable<string>): IsMember {
  const members = new Set(ids);
  return (id) => members.has(id) || id.startsWith('character-');
}

/** The fields a player's copy of a monster's attack leaves out. */
const ATTACKER_FIELDS = ['roll', 'modifier', 'total', 'required', 'natural'] as const;
/**
 * The fields a player's copy of an attack on a monster leaves out. `natural` is set only when a 1 or a 20 changed
 * the outcome, so it would say whether the total reached the number needed.
 */
const DEFENDER_FIELDS = ['defender_ac', 'required', 'natural'] as const;
/** The fields a player's copy of a monster's saving throw leaves out. */
const SAVE_FIELDS = ['roll', 'modifier', 'required'] as const;
/** The fields a player's copy of a drained monster leaves out. */
const DRAIN_FIELDS = ['new_level', 'hp_lost'] as const;
/**
 * A player's copy of any drain leaves out `spawn_consequence`, the undead creature's rules text for what a slain
 * victim becomes, because it can name the true kind of a disguised undead.
 */
const SPAWN_FIELDS = ['spawn_consequence'] as const;
/**
 * The fields a player's copy of a monster's defeat leaves out: its experience value gives away its Hit Dice, and its
 * template is what it really was, which the player view hides behind a label when the creature is disguised.
 */
const DEFEAT_FIELDS = ['xp', 'template_id'] as const;

/**
 * A player's copy of a trap's event leaves out `trap_ref`, `<dungeon>:<level>:<area or feature id>`, because its
 * last part is an authored ID. The `area_handle` of a room trap and the `feature_id` of a treasure trap stand in for
 * it. The engine's copy blanks it too, since osrlib 2.16.0 (`player_copy`).
 */
const TRAP_FIELDS = ['trap_ref'] as const;

/**
 * A player's copy of a search leaves out `found`, whose entries (`room_trap:<area id>`, `construction:<feature id>`)
 * name an authored ID. `finds` stands in for it, with an opaque handle for each. The engine's copy blanks it too.
 */
const SEARCH_FIELDS = ['found'] as const;

/**
 * A player's copy of a turning attempt leaves out `template_id`, `column`, and `threshold` from each kind it lists.
 * The template is what the creature really was, which the player view hides behind a label when it is disguised. The
 * turning table's column is set by the kind's Hit Dice, and at a known cleric level the roll needed (`threshold`)
 * names the same Hit Dice band. `family_id` and `group_ids` stand in for the template, as the engine's copy has them.
 * The cleric's own roll and each kind's outcome stay.
 */
function withoutTurningNumbers(event: Extract<GameEvent, { event_type: 'undead_turned' }>): GameEvent {
  if (!event.types.some((entry) => 'template_id' in entry || 'column' in entry || 'threshold' in entry))
    return event;
  return {
    ...event,
    types: event.types.map(
      ({ template_id: _template, column: _column, threshold: _threshold, ...entry }) => entry,
    ),
  };
}

/**
 * A player's copy of an initiative roll leaves out `rolls`, `modifier`, and `total` from each monster's entry: the
 * monsters' side under side initiative (`key` `monsters`), and each monster or NPC adventurer under individual
 * initiative. `order` states the outcome, who acts first, and it stays.
 *
 * The party's entries keep their numbers, apart from the rolls that broke a tie with a monster, because a tie states
 * the monster's number:
 *
 * - Under side initiative, only the party and the monsters roll, so a party entry with more than one roll tied the
 *   monsters. It keeps its last roll, the one its total comes from.
 * - Under individual initiative, a member with more than one roll rolled off with everyone who had its total. It
 *   keeps its first roll, the one its total comes from, when a monster's entry has its total, or when no other
 *   member's entry does, which is how a copy stored without the monsters' totals shows a tie with a monster. A
 *   roll-off among members alone keeps its rolls.
 */
function withoutMonsterInitiative<
  E extends Extract<GameEvent, { event_type: 'initiative_rolled' | 'tactical_initiative_rolled' }>,
>(event: E, isMember: IsMember): E {
  type Entry = (typeof event.entries)[number];
  const monsters = (key: string) => key !== 'party' && !isMember(key);
  const tiedTotal = (entry: Entry, others: (key: string) => boolean) =>
    event.entries.some((other) => other !== entry && others(other.key) && other.total === entry.total);
  const tiedMonster = (entry: Entry): boolean => {
    if (monsters(entry.key) || (entry.rolls?.length ?? 0) < 2) return false;
    if (event.mode === 'side') return true;
    return tiedTotal(entry, monsters) || !tiedTotal(entry, (key) => !monsters(key));
  };
  const outcome = (entry: Entry): Entry => {
    const { rolls } = entry;
    if (rolls === undefined || !tiedMonster(entry)) return entry;
    return { ...entry, rolls: event.mode === 'side' ? rolls.slice(-1) : rolls.slice(0, 1) };
  };
  if (
    !event.entries.some(
      (entry) => (monsters(entry.key) && ('rolls' in entry || 'total' in entry)) || tiedMonster(entry),
    )
  )
    return event;
  return {
    ...event,
    entries: event.entries.map((entry) => {
      if (!monsters(entry.key)) return outcome(entry);
      const { rolls: _rolls, modifier: _modifier, total: _total, ...rest } = entry;
      return rest;
    }),
  };
}

/**
 * A player's copy of a tactical battle's initiative roll, as osrlib's `player_copy` makes it: the monsters the party
 * couldn't see when it was rolled (`unseen`) leave `entries`, `order`, and `fixed`, and `unseen` is empty, so the roll
 * never tells the players about a monster they can't see. Then the numbers behind the monsters' rolls leave as in
 * {@link withoutMonsterInitiative}, which the engine's copy keeps.
 */
function tacticalInitiative(
  event: Extract<GameEvent, { event_type: 'tactical_initiative_rolled' }>,
  isMember: IsMember,
): GameEvent {
  const listed = event.unseen ?? [];
  const unseen = new Set(listed);
  const trimmed =
    listed.length === 0
      ? event
      : {
          ...event,
          entries: event.entries.filter((entry) => !unseen.has(entry.key)),
          order: event.order.filter((key) => !unseen.has(key)),
          fixed: (event.fixed ?? []).filter((entry) => !unseen.has(entry.key)),
          unseen: [],
        };
  return withoutMonsterInitiative(trimmed, isMember);
}

/**
 * A player's copy of a move on the grid, as osrlib's `player_copy` makes it. A monster's `path` lists only the squares
 * where a member could see it, and the event records them in `player_path` and their cost in `player_cost`, so the copy
 * puts those in `path` and `cost` and sets both fields to `null`. Its `facing` is `null` when the monster ended its
 * move out of sight. A move that has no `player_path`, such as a member's, is unchanged.
 */
function withPlayerPath(event: Extract<GameEvent, { event_type: 'combatant_moved' }>): GameEvent {
  const { player_path: seen, player_cost: cost } = event;
  if (seen === null || seen === undefined) return event;
  const last = event.path[event.path.length - 1];
  const end = seen[seen.length - 1];
  const endsInSight = end !== undefined && last !== undefined && end[0] === last[0] && end[1] === last[1];
  return {
    ...event,
    path: seen,
    cost: cost ?? 0,
    player_path: null,
    player_cost: null,
    facing: endsInSight ? event.facing : null,
  };
}

/**
 * A copy of an event with some fields set to `null`, as osrlib's `player_copy` leaves out what the sheet of a companion
 * the referee controls would state, or the event itself when each is `null` or missing already.
 */
function blanked(event: GameEvent, fields: readonly string[]): GameEvent {
  const record = event as unknown as Record<string, unknown>;
  const held = fields.filter((field) => record[field] !== undefined && record[field] !== null);
  if (held.length === 0) return event;
  return { ...record, ...Object.fromEntries(held.map((field) => [field, null])) } as unknown as GameEvent;
}

/**
 * A player's copy of a companion joining, as osrlib's `player_copy` makes it: the class the players see
 * (`shown_class_id`) stands in for the true one, and the level is 0. `shown_class_id` stays, and says that the level
 * is withheld. It's `null` for every newcomer whose sheet the players see.
 */
function shownNewcomer(event: Extract<GameEvent, { event_type: 'member_added' }>): GameEvent {
  // An event stored before osrlib 2.35.0 has no `shown_class_id`.
  const shown: string | null | undefined = event.shown_class_id;
  if (shown === null || shown === undefined) return event;
  if (event.class_id === shown && event.level === 0) return event;
  return { ...event, class_id: shown, level: 0 };
}

/** A copy of an event without some fields, or the event itself when it has none of them. */
function without(event: GameEvent, fields: readonly string[]): GameEvent {
  const record = event as unknown as Record<string, unknown>;
  if (!fields.some((field) => field in record)) return event;
  const copy = { ...record };
  for (const field of fields) delete copy[field];
  return copy as unknown as GameEvent;
}

/**
 * bxapi's line for an event whose numbers a player's copy leaves out, in bxapi's words without the numbers, as
 * `monster-0001 hits character-0001 with Sword.` A member's own roll stays, as `rolled 14+1 = 15`.
 */
function outcomeMessage(event: GameEvent): string {
  switch (event.event_type) {
    case 'attack_rolled': {
      const verb = event.code === 'combat.attack.missed' ? 'misses' : event.back_stab ? 'back-stabs' : 'hits';
      const own =
        event.roll === undefined || event.roll === null || event.modifier === undefined
          ? ''
          : event.modifier === null
            ? `: rolled ${event.roll}`
            : `: rolled ${event.roll}${event.modifier >= 0 ? '+' : ''}${event.modifier} = ${event.total ?? event.roll + event.modifier}`;
      return `${event.attacker_id} ${verb} ${event.defender_id} with ${event.attack_name}${own}.`;
    }
    case 'saving_throw_rolled': {
      const outcome = event.code === 'combat.save.failed' ? 'fails' : 'passes';
      // The roll of a companion whose sheet is hidden stays, as bxapi's line has it. A monster's copy has no roll.
      const rolled = event.roll === undefined || event.roll === null ? '' : `: rolled ${event.roll}`;
      return `${event.target_id} ${outcome} a save versus ${event.category}${rolled}.`;
    }
    case 'provisions':
      // Only a meal from a hidden companion's pack changes, and bxapi's line for its copy leaves the giver out.
      return `${event.character_id} consumes the day's ${event.kind}.`;
    case 'member_added':
      // Only a companion the referee controls has a changed copy, whose class is the one the players see.
      return `${event.name}, a ${event.class_id}, joins the party as ${event.character_id}, a ${event.kind}.`;
    case 'damage_dealt':
      return `${event.target_id} takes ${event.amount} damage${event.attacker_id ? ` from ${event.attacker_id}` : ''}.`;
    case 'search_completed': {
      // bxapi's line for a copy lists each find's kind and direction, as `room_trap:north`, in place of `found`.
      if (event.code === 'exploration.search.nothing')
        return `${event.character_id} searches (${event.kind}) and finds nothing.`;
      const finds = (event.finds ?? []).map(
        (find) => find.kind + (find.direction ? `:${find.direction}` : ''),
      );
      return `${event.character_id} searches (${event.kind}) and finds${finds.length > 0 ? `: ${finds.join(', ')}.` : ' something.'}`;
    }
    case 'trap': {
      // bxapi's lines for a trap name `trap_ref` in parentheses, so a copy without it reads without them.
      const who = event.character_id ?? 'The party';
      switch (event.code) {
        case 'exploration.trap.sprung':
          return `A trap springs${event.character_id ? ` on ${event.character_id}` : ''}!`;
        case 'exploration.trap.safe':
          return 'The known trap does not go off.';
        case 'exploration.trap.found':
          return `${who} finds a trap${event.direction ? ` beyond the ${event.direction} door` : ''}.`;
        case 'exploration.trap.removed':
          return `${who} removes the trap.`;
        case 'exploration.trap.removal_failed':
          return `${who} fails to remove the trap.`;
        default:
          return '';
      }
    }
    case 'undead_turned': {
      const outcome =
        event.code === 'magic.turning.turned'
          ? 'the undead are turned'
          : event.code === 'magic.turning.destroyed'
            ? 'undead are destroyed'
            : 'the turning fails';
      const pool =
        event.hd_pool === null || event.hd_pool === undefined ? '' : `, ${event.hd_pool} HD affected`;
      return `${event.caster_id} presents the holy symbol (rolled ${event.roll}${pool}): ${outcome}.`;
    }
    case 'initiative_rolled':
    case 'tactical_initiative_rolled': {
      // bxapi's line lists each entry's total, so a copy lists only the entries that keep one.
      const rolled = event.entries
        .flatMap((entry) => (entry.total === undefined ? [] : [`${entry.key} ${entry.total}`]))
        .join(', ');
      return `Initiative (${event.mode})${rolled ? `: ${rolled}` : ''}. Order: ${event.order.join(', ')}.`;
    }
    case 'combatant_moved': {
      // bxapi's line for a move on the grid, which names the squares the copy keeps.
      const who = `${event.label ? `the ${event.label} ` : ''}${event.combatant_id}`;
      const verb =
        event.move === 'fighting_withdrawal' ? 'falls back' : event.move === 'retreat' ? 'retreats' : 'moves';
      const end = event.path[event.path.length - 1];
      const name = `${who.charAt(0).toUpperCase()}${who.slice(1)}`;
      if (end === undefined) return `${name} ${verb} out of sight.`;
      const square = `(${end[0]}, ${end[1]})`;
      return event.facing === null || event.facing === undefined
        ? `${name} ${verb} past ${square} and out of sight.`
        : `${name} ${verb} to ${square}, facing ${event.facing}.`;
    }
    case 'battlefield_set':
      return 'The fight spreads across the ground around the party.';
    case 'monster_defeated':
      // bxapi's line names the monster's true template, which would give away a disguise.
      return `${event.monster_id} is ${event.outcome}.`;
    case 'level_drained':
      return event.code === 'combat.drain.slain'
        ? `${event.target_id} is drained of all levels and dies.`
        : `${event.target_id} loses ${event.levels_lost} level(s).`;
    default:
      return '';
  }
}

/**
 * A player's copy of one event: the numbers behind a monster's roll are left out, so the player sees only its
 * outcome, as the maintainer decided for mmacy/bxvtt#90. A member's own roll, modifier, and total stay.
 *
 * - An attack by a monster has no `roll`, `modifier`, `total`, `required`, or `natural`.
 * - An attack on a monster has no `defender_ac`, `required`, or `natural`, which would state or bound the monster's
 *   armour class.
 * - A monster's saving throw has no `roll`, `modifier`, or `required`.
 * - A drained monster has no `new_level` or `hp_lost`, which would state its Hit Dice and hit points.
 * - Any drain has no `spawn_consequence`, the rules text for what a slain victim becomes, which can name the true
 *   kind of a disguised undead.
 * - A monster's damage has no `rolls`, the dice behind the amount. The amount stays.
 * - A turning attempt's kinds have no `template_id`, `column`, or `threshold`. The template names what a disguised
 *   creature really was, and the Hit Dice set the other two. `family_id` and `group_ids` say what the players saw.
 * - A trap's event has no `trap_ref`, the authored ID of the trap, and a search has no `found`, which lists
 *   authored IDs. The text reads `area_handle`, `feature_id`, and `finds` in their place.
 * - A monster's defeat has no `xp`, which would state its Hit Dice, and no `template_id`, which would name a
 *   disguised creature. The text reads the monster's name from the player's own names. The party's award, `xp_awarded`, keeps it.
 * - An initiative roll's entries for the monsters' side, or for each monster, have no `rolls`, `modifier`, or
 *   `total`. `order` says who acts first. A party entry that tied a monster keeps only the roll its total comes from.
 *
 * An automatic hit or save has no roll to hide, and the outcome code, the damage, and the hit or miss stay.
 *
 * A report of a creature's hit points (`hit_points_reported`) that isn't about a party member has no copy at all,
 * because it states a monster's hit points. osrlib gives players only the reports about members, so this guards a
 * player's copy if an engine ever marks another one for players.
 *
 * What bxapi's own player copy hides about a companion whom the referee controls is hidden here in the same form,
 * from the flags bxapi puts on the event, so no reader has to know who the companions were:
 *
 * - `attacker_sheet_hidden` empties an attack's `modifier`, `total`, and `required`, and `defender_sheet_hidden` its
 *   `defender_ac` and `required`. `target_sheet_hidden` empties a saving throw's `modifier` and `required`.
 * - `sheet_hidden` empties a move's `movement_left` and makes its `cost` 0. `source_hidden` empties `from_id` in a meal.
 * - A companion who joins has the class the players see, and a `level` of 0.
 *
 * bxapi keeps the companion's numbers in an individual initiative roll, whose `modifier` is on the sheet and has no
 * flag. `isHidden` names the companions, and their entries lose the numbers a monster's entry loses.
 *
 * An event type that bxvtt doesn't know, from an engine newer than this build, keeps only `event_type`, `code`, and
 * `visibility`, as the engine's own copy does for a type it can't read. bxvtt can't tell which of its fields name a
 * monster's number or an authored ID.
 *
 * @param event - The event, which isn't changed.
 * @param isMember - Whether an ID is a party member's.
 * @param isHidden - Whether an ID is a companion's whose sheet the players don't see. Without it, nobody's is.
 * @returns The event itself when nothing is left out, a copy, or `null` when a player gets no copy of it.
 */
export function redactEvent(
  event: GameEvent,
  isMember: IsMember,
  isHidden: IsMember = () => false,
): GameEvent | null {
  const rollsOpenly: IsMember = (id) => isMember(id) && !isHidden(id);
  if (!isKnownEventType(event.event_type)) {
    const { event_type, code, visibility } = event;
    return { event_type, code, visibility } as GameEvent;
  }
  switch (event.event_type) {
    case 'attack_rolled': {
      const fields = [
        ...(isMember(event.attacker_id) ? [] : ATTACKER_FIELDS),
        ...(isMember(event.defender_id) ? [] : DEFENDER_FIELDS),
      ];
      return blanked(without(event, fields), [
        ...(event.attacker_sheet_hidden === true ? ['modifier', 'total', 'required'] : []),
        ...(event.defender_sheet_hidden === true ? ['defender_ac', 'required'] : []),
      ]);
    }
    case 'saving_throw_rolled':
      if (!isMember(event.target_id)) return without(event, SAVE_FIELDS);
      return event.target_sheet_hidden === true ? blanked(event, ['modifier', 'required']) : event;
    case 'provisions':
      return event.source_hidden === true ? blanked(event, ['from_id']) : event;
    case 'member_added':
      return shownNewcomer(event);
    case 'level_drained':
      return without(event, isMember(event.target_id) ? SPAWN_FIELDS : [...DRAIN_FIELDS, ...SPAWN_FIELDS]);
    case 'damage_dealt':
      // An empty list is how an event states damage that wasn't rolled, so the text layer reads it as no dice.
      return event.attacker_id && !isMember(event.attacker_id) && event.rolls.length > 0
        ? { ...event, rolls: [] }
        : event;
    case 'trap':
      return without(event, TRAP_FIELDS);
    case 'search_completed':
      return without(event, SEARCH_FIELDS);
    case 'encounter_started': {
      // A group's intro is the template's, and an adventure's own template can say who a disguised creature is. The
      // player view gives players the rulebook's text alone (see withPlayerIntros), and no client reads it here. An
      // event stored before osrlib 2.29.0 has no intros.
      const intros: readonly string[] | undefined = event.group_intros;
      return intros === undefined || intros.every((intro) => intro === '')
        ? event
        : { ...event, group_intros: intros.map(() => '') };
    }
    case 'encounter_group_joined': {
      const intro: string | undefined = event.intro;
      return intro === undefined || intro === '' ? event : { ...event, intro: '' };
    }
    case 'feature_used':
      // The authored ID of the feature the party worked. `feature_handle` stands in for it, and the engine's copy
      // blanks it too (osrlib 2.29.0).
      return event.feature_id === '' ? event : { ...event, feature_id: '' };
    case 'undead_turned':
      return withoutTurningNumbers(event);
    case 'monster_defeated':
      return without(event, DEFEAT_FIELDS);
    case 'initiative_rolled':
      return withoutMonsterInitiative(event, rollsOpenly);
    case 'tactical_initiative_rolled':
      return tacticalInitiative(event, rollsOpenly);
    case 'combatant_moved': {
      const copy = withPlayerPath(event);
      if (event.sheet_hidden !== true) return copy;
      const spent = blanked(copy, ['movement_left']);
      return event.cost === 0 ? spent : ({ ...spent, cost: 0 } as GameEvent);
    }
    case 'hit_points_reported':
      return isMember(event.target_id) ? event : null;
    case 'battlefield_set':
      // The size of a field built from the map would tell the players how far the map runs past what they have seen.
      return event.code === 'tactical.field.derived' ? { ...event, width: null, height: null } : event;
    case 'condition_gained':
    case 'condition_removed':
      return withPlayerEffectIds(event, { effect_id: 'player_effect_id' });
    case 'magic_dispelled':
      return withPlayerEffectIds(event, {
        released_effect_ids: 'released_player_effect_ids',
        surviving_effect_ids: 'surviving_player_effect_ids',
      });
    default:
      return event;
  }
}

/**
 * The kinds (`family_id`) of the encounter groups whose intro {@link withPlayerIntros} keeps only when it matches
 * the built-in catalog's text, so a server can read that text first.
 *
 * @param view - The player view.
 */
export function introFamilies(view: PlayerView): string[] {
  const families = new Set<string>();
  for (const group of view.encounter?.groups ?? []) {
    if (group.family_id && rulebookIntro(group) !== null) families.add(group.family_id);
  }
  return [...families];
}

/**
 * The player view with each encounter group's `intro` left only where it is the rulebook's text for what the
 * players see ({@link rulebookIntro}) and matches the built-in catalog's intro for the group's kind word for word,
 * and emptied elsewhere. osrlib gives a group the intro of its template, and an adventure's own template can put
 * text for the referee there, such as who a disguised creature really is, under the rulebook's name. Every reader's
 * game state carries this copy, because the referee reads a template's intro in the adventure document.
 *
 * @param view - The player view, which isn't changed.
 * @param catalogIntro - The built-in catalog's intro for a kind, or `undefined` when the caller doesn't know it, which
 *   empties the group's intro.
 * @returns The view itself when no intro changes, or a copy.
 */
export function withPlayerIntros(
  view: PlayerView,
  catalogIntro: (familyId: string) => string | undefined,
): PlayerView {
  const encounter = view.encounter;
  if (encounter == null) return view;
  let changed = false;
  const groups = encounter.groups.map((group) => {
    const rulebook = rulebookIntro(group);
    const intro =
      rulebook !== null && group.family_id && catalogIntro(group.family_id) === group.intro
        ? group.intro
        : '';
    if (intro === group.intro) return group;
    changed = true;
    return { ...group, intro };
  });
  return changed ? { ...view, encounter: { ...encounter, groups } } : view;
}

/**
 * The event with the ids the players know its effects by, as osrlib's `player_copy` writes them (osrlib 2.19.0,
 * #612): each field the players read takes the value of its player id field, and the player id field is emptied.
 * The referee's `effect-NNNN` ids count every effect of the session, the hidden ones included, so a player never
 * receives them. An event that no session gave player ids, such as one stored before bxapi 0.11.0, is unchanged.
 *
 * @param event - The event.
 * @param fields - Each field the players read, mapped to the field that holds the players' ids for it.
 */
function withPlayerEffectIds<E extends GameEvent>(event: E, fields: Readonly<Record<string, string>>): E {
  const record: Readonly<Record<string, unknown>> = event;
  const sources = Object.entries(fields).map(([target, source]) => [target, source, record[source]] as const);
  const empty = (value: unknown) =>
    value === undefined || value === null || (Array.isArray(value) && value.length === 0);
  if (sources.every(([, , value]) => empty(value))) return event;
  const copy: Record<string, unknown> = { ...event };
  for (const [target, source, value] of sources) {
    copy[target] = value ?? (Array.isArray(record[target]) ? [] : null);
    copy[source] = Array.isArray(record[target]) ? [] : null;
  }
  return copy as E;
}

/**
 * A player's copy of a list of events and bxapi's line for each: each event as {@link redactEvent} leaves it,
 * and for an event it changed, a line without the numbers, because bxapi's line states them too. An event that
 * {@link redactEvent} leaves out goes with its line, so each line stays beside its own event. An event type that
 * bxvtt doesn't know gets an empty line, because bxapi's line can state what its copy leaves out.
 *
 * @param events - The player-visible events.
 * @param messages - bxapi's line for each event, in the same order.
 * @param isMember - Whether an ID is a party member's.
 * @param isHidden - Whether an ID is a companion's whose sheet the players don't see. Without it, nobody's is.
 */
export function redactForPlayers(
  events: readonly GameEvent[],
  messages: readonly string[],
  isMember: IsMember,
  isHidden: IsMember = () => false,
): { events: GameEvent[]; messages: string[] } {
  const kept: GameEvent[] = [];
  const lines: string[] = [];
  events.forEach((event, index) => {
    const copy = redactEvent(event, isMember, isHidden);
    if (copy === null) return;
    kept.push(copy);
    lines.push(copy === event ? (messages[index] ?? '') : outcomeMessage(copy));
  });
  return { events: kept, messages: lines };
}
