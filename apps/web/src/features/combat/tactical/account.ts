/**
 * The monsters' account: what the monsters did to the party in one command, as a few sentences. Ported from
 * bxarena's `recap`, with the battle screen's wording. A player's account comes from the player's copy of the
 * events, so it never says what the party didn't see.
 */
import type { GameEvent } from '@bxvtt/shared/protocol';
import { conditionGained, memberName, type TextContext } from '@bxvtt/shared/text';

/** Anyone who isn't a party member fights for the monsters, as an NPC adventurer does. */
const isMonster = (id: string | null | undefined): boolean => !!id && !id.startsWith('character-');
const isMember = (id: string | null | undefined): boolean => id?.startsWith('character-') === true;

/** "once", "twice", then numerals from 3: "3 times". */
export function times(count: number): string {
  return count === 1 ? 'once' : count === 2 ? 'twice' : `${count} times`;
}

function hitPoints(amount: number): string {
  return `${amount} ${amount === 1 ? 'hit point' : 'hit points'}`;
}

/** Whether an event shows a monster taking its turn: it starts one, moves, or attacks. */
export function monsterActed(event: GameEvent): boolean {
  if (event.event_type === 'tactical_turn' || event.event_type === 'combatant_moved')
    return isMonster(event.combatant_id);
  if (event.event_type === 'attack_rolled') return isMonster(event.attacker_id);
  return false;
}

/**
 * Whether the events start an encounter in which the monsters surprised the party: the party is surprised and the
 * monsters aren't, so the monsters' free round is in the same events. When both sides are surprised, nobody has one.
 */
export function partySurprised(events: readonly GameEvent[]): boolean {
  return events.some(
    (event) =>
      event.event_type === 'encounter_started' &&
      event.party_surprised === true &&
      event.monsters_surprised !== true,
  );
}

/**
 * The lines of the account for one command's events, in the order the spec gives, leaving out a line with nothing to
 * say. It is empty when no monster acted in the events, and says "The monsters didn't harm anyone." when they acted
 * and nothing happened to the party. The events that open a battle with the monsters' free round, after they
 * surprised the party, start with a line that says so.
 *
 * @param events - The events of one feed entry, in the copy the person may see.
 * @param ctx - Names for the party's members.
 */
export function monstersAccount(events: readonly GameEvent[], ctx: TextContext): string[] {
  if (!events.some(monsterActed)) return [];
  let attacks = 0;
  let hits = 0;
  const lost = new Map<string, number>();
  const died: string[] = [];
  const disrupted: string[] = [];
  const afflicted: string[] = [];
  const left: string[] = [];
  for (const event of events) {
    switch (event.event_type) {
      case 'attack_rolled':
        if (isMonster(event.attacker_id) && isMember(event.defender_id)) {
          attacks += 1;
          // A blow on a helpless member is `combat.attack.auto_hit`, so every code but a miss is a hit.
          if (event.code !== 'combat.attack.missed') hits += 1;
        }
        break;
      case 'damage_dealt':
        if (isMember(event.target_id) && !isMember(event.attacker_id))
          lost.set(event.target_id, (lost.get(event.target_id) ?? 0) + event.amount);
        break;
      case 'death':
        if (isMember(event.target_id) && !died.includes(event.target_id)) died.push(event.target_id);
        break;
      case 'spell_disrupted':
        if (isMember(event.caster_id)) disrupted.push(event.caster_id);
        break;
      case 'condition_gained':
        if (isMember(event.target_id) && !event.target_dead)
          afflicted.push(`${memberName(event.target_id, ctx)} ${conditionGained(event.condition)}.`);
        break;
      case 'monster_fled': {
        const group = (event.count ?? 1) === 1 ? event.label : event.label_plural;
        left.push(`The ${group} ran.`);
        break;
      }
      case 'monster_escaped': {
        const group = (event.count ?? 1) === 1 ? event.label : event.label_plural;
        left.push(`The ${group} got away.`);
        break;
      }
      default:
        break;
    }
  }
  const surprised = partySurprised(events);
  const lines: string[] = [];
  if (surprised) lines.push("The party was surprised and couldn't act in the first round.");
  if (attacks === 1) {
    lines.push(hits === 1 ? 'A monster attacked once and hit.' : 'A monster attacked once and missed.');
  } else if (attacks > 1) {
    const landed =
      hits === 0 ? 'missed every time' : hits === attacks ? 'hit every time' : `hit ${times(hits)}`;
    lines.push(`The monsters attacked ${times(attacks)} and ${landed}.`);
  }
  if (lost.size > 0) {
    lines.push(
      [...lost]
        .map(([id, amount]) =>
          died.includes(id)
            ? `${memberName(id, ctx)} lost ${hitPoints(amount)} and died.`
            : `${memberName(id, ctx)} lost ${hitPoints(amount)}.`,
        )
        .join(' '),
    );
  }
  for (const id of died) if (!lost.has(id)) lines.push(`${memberName(id, ctx)} died.`);
  for (const id of disrupted) lines.push(`${memberName(id, ctx)}'s spell was disrupted.`);
  lines.push(...afflicted, ...left);
  const harmed = lines.length > (surprised ? 1 : 0);
  return harmed ? lines : [...lines, "The monsters didn't harm anyone."];
}
