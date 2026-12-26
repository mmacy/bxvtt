/**
 * The monsters' account: what the monsters did to the party in one command, as a few sentences. Ported from
 * bxarena's `recap`, with the battle screen's wording. A player's account comes from the player's copy of the
 * events, so it never says what the party didn't see.
 */
import type { GameEvent, HitPointsBefore } from '@bxvtt/shared/protocol';
import {
  capitalizeFirst,
  conditionGained,
  entityName,
  escapesAtOnce,
  groupInfoName,
  groupsAudience,
  memberName,
  possessive,
  splitSubject,
  type TextContext,
} from '@bxvtt/shared/text';

/** Anyone who isn't a party member fights for the monsters, as an NPC adventurer does. */
const isMonster = (id: string | null | undefined): boolean => !!id && !id.startsWith('character-');
const isMember = (id: string | null | undefined): boolean => id?.startsWith('character-') === true;

/** "once", "twice", then numerals from 3: "3 times". */
export function times(count: number): string {
  return count === 1 ? 'once' : count === 2 ? 'twice' : `${count} times`;
}

/**
 * The line for a group that means to flee. It hasn't moved when the event comes, and one with no way out never does.
 *
 * - A group whose morale breaks reads by its name, or by the monster's own when it's the last of its group. The check
 *   comes as that monster's turn starts, so `turn` names it.
 * - Monsters who are turned or afraid leave their group as a new one, and their morale never broke.
 *
 * @param event - The event.
 * @param turn - The last turn that started before the event, if any.
 */
function fleeingLine(
  event: Extract<GameEvent, { event_type: 'monster_fled' }>,
  turn: Extract<GameEvent, { event_type: 'tactical_turn' }> | null,
  ctx: TextContext,
): string {
  const count = event.count ?? 1;
  if (event.source_group_id) return `${splitSubject(event.label, event.label_plural, count)} had to flee.`;
  const sole = count === 1 && turn?.group_id === event.group_id ? turn.combatant_id : null;
  const name = sole === null ? leavingGroup(event) : capitalizeFirst(entityName(sole, ctx));
  return `${possessive(name, count !== 1)} morale broke.`;
}

/** A group that left the battle, by the labels and count its event states: "The goblins", "Mag Corrie". */
function leavingGroup(event: { label: string; label_plural: string; count?: number | null }): string {
  const count = event.count ?? 1;
  return capitalizeFirst(groupInfoName({ label: event.label, labelPlural: event.label_plural, count }));
}

function hitPoints(amount: number): string {
  return `${amount} ${amount === 1 ? 'hit point' : 'hit points'}`;
}

/** The events of a turn in which a monster neither moves, attacks, nor casts. */
const STANDING: ReadonlySet<string> = new Set([
  'tactical_turn',
  'tactical_round',
  'encounter_started',
  'hit_points_reported',
]);

/** The monster that an event shows taking its turn, by starting it, moving, or attacking, or `null`. */
function actingMonster(event: GameEvent): string | null {
  const id =
    event.event_type === 'tactical_turn' || event.event_type === 'combatant_moved'
      ? event.combatant_id
      : event.event_type === 'attack_rolled'
        ? event.attacker_id
        : null;
  return id && isMonster(id) ? id : null;
}

/** Whether an event shows a monster taking its turn: it starts one, moves, or attacks. */
export function monsterActed(event: GameEvent): boolean {
  return actingMonster(event) !== null;
}

/**
 * The monsters who did something, as the heading and the report both name them: a single one by its own name, and
 * several by their groups. Two or more of a group are plural, although some may have fallen since.
 */
function actorsName(ids: readonly string[], ctx: TextContext): string {
  const actors = new Set(ids);
  const [only] = actors;
  if (only !== undefined && actors.size === 1) return entityName(only, ctx);
  const acted = new Map<string, number>();
  for (const id of actors) {
    const groupId = ctx.monsters[id]?.groupId;
    if (groupId) acted.set(groupId, (acted.get(groupId) ?? 0) + 1);
  }
  const groups = { ...ctx.groups };
  for (const [groupId, count] of acted) {
    const group = groups[groupId];
    if (group?.count !== undefined) groups[groupId] = { ...group, count: Math.max(group.count, count) };
  }
  return groupsAudience(acted.keys(), { ...ctx, groups }).text;
}

/** The monsters' account: its heading, and its lines. */
export interface Account {
  title: string;
  lines: string[];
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
 * The events of one feed entry in an account, with the party's hit points from before the entry when the entry
 * recorded them (`GameEntry.hit_points_before`).
 */
export interface AccountPart {
  events: readonly GameEvent[];
  hitPointsBefore?: Readonly<Record<string, HitPointsBefore>> | undefined;
}

/**
 * The hit points each member lost to the monsters, by member ID, leaving out a member who lost none. Each
 * `hit_points_reported` event about a member states the hit points after a change, so a member loses what a report
 * shows is gone since the one before, starting from the hit points before the entry. The loss counts no more than
 * the monsters' damage since the last report: hit points stop at 0, a level drain lowers them with no damage, and
 * damage from a party member isn't the monsters'. Without the hit points before the entry, a member's first loss in
 * it is the damage dealt, and so is damage that no report follows, as in an entry from before the reports.
 *
 * @param parts - The entries of the account, in order.
 */
export function hitPointsLost(parts: readonly AccountPart[]): Map<string, number> {
  const lost = new Map<string, number>();
  const add = (id: string, amount: number) => {
    if (amount > 0) lost.set(id, (lost.get(id) ?? 0) + amount);
  };
  for (const { events, hitPointsBefore } of parts) {
    // Each member's hit points at the member's last report, or before the entry.
    const hp = new Map(Object.entries(hitPointsBefore ?? {}).map(([id, value]) => [id, value.current_hp]));
    // The monsters' damage to each member since the member's last report.
    const damage = new Map<string, number>();
    for (const event of events) {
      if (event.event_type === 'damage_dealt') {
        if (isMember(event.target_id) && !isMember(event.attacker_id))
          damage.set(event.target_id, (damage.get(event.target_id) ?? 0) + event.amount);
      } else if (event.event_type === 'hit_points_reported' && isMember(event.target_id)) {
        const dealt = damage.get(event.target_id) ?? 0;
        const before = hp.get(event.target_id);
        add(
          event.target_id,
          before === undefined ? dealt : Math.min(dealt, Math.max(0, before - event.current_hp)),
        );
        hp.set(event.target_id, event.current_hp);
        damage.delete(event.target_id);
      }
    }
    for (const [id, amount] of damage) add(id, amount);
  }
  return lost;
}

/**
 * The account for the events of one or more commands, with its lines in the order the spec gives, leaving out a line
 * with nothing to say. It is `null` when no monster acted in the events. It says "No one in the party was hurt." when
 * they acted and nothing happened to the party, or that they did nothing when they only stood there. The events that
 * open a battle with the monsters' free round, after they surprised the party, start with a line that says so.
 *
 * What a confused member did to a fellow member isn't the monsters' doing, so the account leaves it out: the damage, a
 * death from it, and a spell it disrupted.
 *
 * @param parts - The events of each feed entry, in the copy the person may see, with the hit points it recorded.
 * @param ctx - Names for the party's members, the creatures, and their groups.
 */
export function monstersAccount(parts: readonly AccountPart[], ctx: TextContext): Account | null {
  const events = parts.flatMap((part) => part.events);
  const actors = events.flatMap((event) => actingMonster(event) ?? []);
  if (actors.length === 0) return null;
  return { title: `What ${actorsName(actors, ctx)} did`, lines: accountLines(parts, events, actors, ctx) };
}

/** The lines of the account. */
function accountLines(
  parts: readonly AccountPart[],
  events: readonly GameEvent[],
  actors: readonly string[],
  ctx: TextContext,
): string[] {
  let attacks = 0;
  let hits = 0;
  let absorbed = 0;
  const attackers: string[] = [];
  const lost = hitPointsLost(parts);
  const died: string[] = [];
  const disrupted: string[] = [];
  const afflicted: string[] = [];
  const left: string[] = [];
  // The members whose last wound came from a fellow member.
  const struckByFellow = new Set<string>();
  let fellowHurt = false;
  let turn: Extract<GameEvent, { event_type: 'tactical_turn' }> | null = null;
  for (const [index, event] of events.entries()) {
    switch (event.event_type) {
      case 'damage_dealt':
        if (isMember(event.target_id) && isMember(event.attacker_id)) {
          struckByFellow.add(event.target_id);
          fellowHurt = true;
        } else struckByFellow.delete(event.target_id);
        break;
      case 'attack_rolled':
        if (isMonster(event.attacker_id) && isMember(event.defender_id)) {
          attacks += 1;
          attackers.push(event.attacker_id);
          // A blow on a helpless member is `combat.attack.auto_hit`, so every code but a miss is a hit.
          if (event.code !== 'combat.attack.missed') hits += 1;
        }
        break;
      case 'damage_absorbed':
        if (isMonster(event.attacker_id) && isMember(event.target_id)) absorbed += 1;
        break;
      case 'death':
        if (
          isMember(event.target_id) &&
          !struckByFellow.has(event.target_id) &&
          !died.includes(event.target_id)
        )
          died.push(event.target_id);
        break;
      case 'spell_disrupted':
        if (isMember(event.caster_id) && !struckByFellow.has(event.caster_id))
          disrupted.push(event.caster_id);
        break;
      case 'condition_gained':
        if (isMember(event.target_id) && !event.target_dead)
          afflicted.push(`${memberName(event.target_id, ctx)} ${conditionGained(event.condition)}.`);
        break;
      case 'tactical_turn':
        if (event.code === 'tactical.turn.started') turn = event;
        break;
      case 'monster_fled':
        // When a group gets away with nothing seen between, the line for its escape says it all.
        if (!escapesAtOnce(event, events[index + 1])) left.push(fleeingLine(event, turn, ctx));
        break;
      case 'monster_escaped':
        left.push(`${leavingGroup(event)} got away.`);
        break;
      default:
        break;
    }
  }
  const surprised = partySurprised(events);
  const lines: string[] = [];
  if (surprised) lines.push("The party was surprised and couldn't act in the first round.");
  const [attacker] = attackers;
  // Every blow that landed did nothing, because nothing the monsters have can harm whom they struck.
  const vain = hits > 0 && absorbed >= hits;
  if (attacks === 1 && attacker !== undefined) {
    lines.push(
      `${capitalizeFirst(entityName(attacker, ctx))} attacked and ${vain ? 'had no effect' : hits === 1 ? 'hit' : 'missed'}.`,
    );
  } else if (attacks > 1) {
    const landed = vain
      ? 'had no effect'
      : hits === 0
        ? 'missed every time'
        : hits === attacks
          ? 'hit every time'
          : `hit ${times(hits)}`;
    lines.push(`${capitalizeFirst(actorsName(attackers, ctx))} attacked ${times(attacks)} and ${landed}.`);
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
  if (harmed || fellowHurt) return lines;
  if (events.every((event) => STANDING.has(event.event_type)))
    return [...lines, `${capitalizeFirst(actorsName(actors, ctx))} did nothing.`];
  return [...lines, 'No one in the party was hurt.'];
}
