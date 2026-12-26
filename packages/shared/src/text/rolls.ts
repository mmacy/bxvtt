/**
 * The engine's dice rolls in a game entry, one row each, for the feed's Rolls view: what was rolled for whom,
 * how it came out, and the dice behind it. A player's copy of a monster's roll has no numbers, so its row states
 * only the outcome.
 */

import { capitalizeFirst, classInSentence, possessive, withArticle } from './format';
import {
  applicantName,
  encounterAudience,
  entityName,
  groupName,
  idKind,
  initiativeWinner,
  winnerActsFirst,
  isPluralGroup,
  memberName,
  type TextContext,
} from './context';
import { describeEvent, sideActsFirst, sideWinner } from './events';
import { classLabel, saveVersus } from './labels';
import type { GameEvent, LooseEvent } from './types';

/** Whose roll an engine roll is, for the "Yours" filter. */
export type RollOwner =
  /** A roll for one creature: a party member's ID, or a monster's or an NPC's. */
  | { kind: 'creature'; id: string }
  /** The battle's initiative, which every side rolls. */
  | { kind: 'initiative' }
  /** A roll only the referee sees, such as a morale check. */
  | { kind: 'referee' };

/** One engine roll as a row of the Rolls view. */
export interface RollRow {
  /** What was rolled, such as "Mazpar's attack on Goblin 2". */
  label: string;
  /** How it came out, such as "Hit" or "4 damage", or `undefined` when the row has no badge. */
  badge?: string;
  /** The dice behind it, the event's detail line, or `undefined` when the reader has no numbers. */
  detail?: string;
  /** The d20's face, for an attack or a saving throw with a roll the reader can see. */
  d20?: number;
  owner: RollOwner;
  /** Whether only the referee sees the roll. */
  refereeOnly: boolean;
  /** The event's type. */
  eventType: string;
}

/** A creature's name at the start of a label: "Goblin 2", "A goblin", or "Mazpar". */
function lead(id: string | null | undefined, ctx: TextContext): string {
  return capitalizeFirst(entityName(id, ctx));
}

/** What each check of a `detection_rolled` event is, in the words of its game line. */
const DETECTION_SKILLS: Record<string, string> = {
  listening: 'listen at the door',
  hide_in_shadows: 'hide in shadows',
  move_silently: 'move silently',
  secret_doors: 'search for secret doors',
  room_traps: 'search for room traps',
  construction: 'search for construction tricks',
  open_locks: 'pick the lock',
  treasure_traps: 'check the treasure for traps',
};

/** How a person for hire takes an offer, by the `result` of the roll. */
const HIRING_ANSWERS: Readonly<Record<string, string>> = {
  accepted: 'Accepts',
  refused: 'Refuses',
  ill_will: 'Offended',
};

function str(event: GameEvent | LooseEvent, field: string): string | undefined {
  const value = (event as Record<string, unknown>)[field];
  return typeof value === 'string' ? value : undefined;
}

function num(event: GameEvent | LooseEvent, field: string): number | undefined {
  const value = (event as Record<string, unknown>)[field];
  return typeof value === 'number' ? value : undefined;
}

/**
 * The row for one event that is an engine roll, or `null` for any other event.
 *
 * @param event - The event, as the reader received it.
 * @param ctx - The text context, with the entry's names.
 */
export function describeRoll(event: GameEvent | LooseEvent, ctx: TextContext): RollRow | null {
  const detail = describeEvent(event, ctx).detail;
  const refereeOnly = (event as { visibility?: string }).visibility === 'referee';
  const row = (fields: Omit<RollRow, 'refereeOnly' | 'eventType' | 'detail'>): RollRow => ({
    ...fields,
    ...(detail === undefined ? {} : { detail }),
    refereeOnly,
    eventType: event.event_type,
  });
  const referee = { kind: 'referee' } as const;
  switch (event.event_type) {
    case 'attack_rolled': {
      const attacker = str(event, 'attacker_id') ?? '';
      const roll = num(event, 'roll');
      return row({
        label: `${possessive(lead(attacker, ctx))} attack on ${entityName(str(event, 'defender_id'), ctx)}`,
        badge: event.code === 'combat.attack.missed' ? 'Miss' : 'Hit',
        ...(roll === undefined ? {} : { d20: roll }),
        owner: { kind: 'creature', id: attacker },
      });
    }
    case 'damage_dealt': {
      const rolls = (event as { rolls?: unknown }).rolls;
      if (!Array.isArray(rolls) || rolls.length === 0) return null;
      const attacker = str(event, 'attacker_id');
      const target = entityName(str(event, 'target_id'), ctx);
      return row({
        label: attacker ? `${possessive(lead(attacker, ctx))} damage to ${target}` : `Damage to ${target}`,
        badge: `${num(event, 'amount') ?? 0} damage`,
        owner: attacker ? { kind: 'creature', id: attacker } : referee,
      });
    }
    case 'saving_throw_rolled': {
      const target = str(event, 'target_id') ?? '';
      const roll = num(event, 'roll');
      return row({
        label: `${possessive(lead(target, ctx))} save against ${saveVersus(str(event, 'category') ?? '')}`,
        badge: event.code === 'combat.save.failed' ? 'Failed' : 'Saved',
        ...(roll === undefined ? {} : { d20: roll }),
        owner: { kind: 'creature', id: target },
      });
    }
    case 'initiative_rolled': {
      // Without a map each side acts as one block, under individual initiative too.
      const first = initiativeWinner(event);
      const partyFirst =
        first !== undefined && (first === 'party' || first in ctx.members || idKind(first) === 'character');
      return row({
        label: 'Initiative',
        ...(first !== undefined
          ? {
              badge: winnerActsFirst(event)
                ? partyFirst
                  ? 'Party first'
                  : 'Enemy first'
                : partyFirst
                  ? 'Party won'
                  : 'Enemy won',
            }
          : {}),
        owner: { kind: 'initiative' },
      });
    }
    case 'tactical_initiative_rolled': {
      // On a grid with individual initiative, the combatants act one by one, so no side goes first.
      const roll = event as Extract<GameEvent, { event_type: 'tactical_initiative_rolled' }>;
      const winner = roll.mode === 'side' ? sideWinner(roll, ctx) : null;
      const side = winner === 'party' ? 'Party' : 'Enemy';
      return row({
        label: 'Initiative',
        ...(winner === null
          ? {}
          : { badge: `${side} ${sideActsFirst(roll, winner, ctx) ? 'first' : 'won'}` }),
        owner: { kind: 'initiative' },
      });
    }
    case 'undead_turned': {
      const caster = str(event, 'caster_id') ?? '';
      return row({
        label: `${possessive(lead(caster, ctx))} roll to turn undead`,
        owner: { kind: 'creature', id: caster },
      });
    }
    case 'leveled_up': {
      if (num(event, 'hp_roll') === undefined) return null;
      const who = str(event, 'character_id') ?? '';
      return row({
        label: `${possessive(memberName(who, ctx))} hit points for level ${num(event, 'level_after') ?? ''}`,
        owner: { kind: 'creature', id: who },
      });
    }
    case 'morale_checked': {
      const subject = str(event, 'subject');
      const name = subject === 'party' ? 'The party' : capitalizeFirst(groupName(subject, ctx));
      return row({ label: `${possessive(name, isPluralGroup(subject, ctx))} morale`, owner: referee });
    }
    case 'hiring_reaction_rolled': {
      const badge = HIRING_ANSWERS[str(event, 'result') ?? ''];
      return row({
        label: `Hiring roll for ${applicantName(str(event, 'applicant_id') ?? '', ctx)}`,
        ...(badge === undefined ? {} : { badge }),
        owner: referee,
      });
    }
    case 'loyalty_checked':
      return row({
        label: `${possessive(memberName(str(event, 'retainer_id'), ctx))} loyalty check`,
        badge: event.code === 'retainer.loyalty.failed' ? 'Failed' : 'Passed',
        owner: referee,
      });
    case 'class_chosen': {
      const who = str(event, 'character_id') ?? '';
      const className = classInSentence(classLabel(str(event, 'class_id') ?? ''));
      return row({
        label: `${possessive(memberName(who, ctx))} hit points as ${withArticle(className)}`,
        // The referee's alone, for a companion whose sheet the players don't see.
        owner: refereeOnly ? referee : { kind: 'creature', id: who },
      });
    }
    case 'reaction_rolled':
      return row({ label: 'Reaction roll', owner: referee });
    case 'surprise_rolled':
      return row({
        label:
          str(event, 'side') === 'party'
            ? 'Surprise for the party'
            : `Surprise for ${encounterAudience(ctx).text}`,
        owner: referee,
      });
    case 'wandering_check':
      return row({ label: 'Wandering monster check', owner: referee });
    case 'detection_rolled': {
      const kind = str(event, 'kind');
      const skill = DETECTION_SKILLS[kind ?? ''];
      const who = str(event, 'character_id');
      // A kind this layer doesn't know, such as one a later osrlib adds, reads as a plain hidden roll.
      const label =
        kind === 'trap_spring'
          ? "The trap's chance to spring"
          : skill !== undefined && who !== undefined
            ? `${possessive(memberName(who, ctx))} roll to ${skill}`
            : 'Hidden roll';
      return row({ label, owner: referee });
    }
    case 'dice_rolled':
      return row({ label: `Roll of ${str(event, 'expression') ?? 'dice'}`, owner: referee });
    default:
      return null;
  }
}
