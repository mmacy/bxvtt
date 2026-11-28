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
/** The fields a player's copy of a monster's defeat leaves out: its experience value gives away its Hit Dice. */
const DEFEAT_FIELDS = ['xp'] as const;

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
 * - A monster's defeat has no `xp`, which would state its Hit Dice. The party's award, `xp_awarded`, keeps it.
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
      return isMember(event.target_id) ? event : without(event, DRAIN_FIELDS);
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
