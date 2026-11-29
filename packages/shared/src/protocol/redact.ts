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
        event.roll !== undefined && event.roll !== null && event.modifier !== undefined
          ? `: rolled ${event.roll}${event.modifier >= 0 ? '+' : ''}${event.modifier} = ${event.total ?? event.roll + event.modifier}`
          : '';
      return `${event.attacker_id} ${verb} ${event.defender_id} with ${event.attack_name}${own}.`;
    }
    case 'saving_throw_rolled': {
      const outcome = event.code === 'combat.save.failed' ? 'fails' : 'passes';
      return `${event.target_id} ${outcome} a save versus ${event.category}.`;
    }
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
 *
 * An automatic hit or save has no roll to hide, and the outcome code, the damage, and the hit or miss stay.
 *
 * @param event - The event, which isn't changed.
 * @param isMember - Whether an ID is a party member's.
 * @returns The event itself when nothing is left out, or a copy.
 */
export function redactEvent(event: GameEvent, isMember: IsMember): GameEvent {
  switch (event.event_type) {
    case 'attack_rolled': {
      const fields = [
        ...(isMember(event.attacker_id) ? [] : ATTACKER_FIELDS),
        ...(isMember(event.defender_id) ? [] : DEFENDER_FIELDS),
      ];
      return without(event, fields);
    }
    case 'saving_throw_rolled':
      return isMember(event.target_id) ? event : without(event, SAVE_FIELDS);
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
    case 'undead_turned':
      return withoutTurningNumbers(event);
    case 'monster_defeated':
      return without(event, DEFEAT_FIELDS);
    default:
      return event;
  }
}

/**
 * A player's copy of a list of events and bxapi's line for each: each event as {@link redactEvent} leaves it,
 * and for an event it changed, a line without the numbers, because bxapi's line states them too.
 *
 * @param events - The player-visible events.
 * @param messages - bxapi's line for each event, in the same order.
 * @param isMember - Whether an ID is a party member's.
 */
export function redactForPlayers(
  events: readonly GameEvent[],
  messages: readonly string[],
  isMember: IsMember,
): { events: GameEvent[]; messages: string[] } {
  const kept: GameEvent[] = [];
  const lines: string[] = [];
  events.forEach((event, index) => {
    const copy = redactEvent(event, isMember);
    kept.push(copy);
    lines.push(copy === event ? (messages[index] ?? '') : outcomeMessage(copy));
  });
  return { events: kept, messages: lines };
}
