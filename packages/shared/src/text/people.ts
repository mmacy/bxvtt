/**
 * Wording for the events of retainers, companions, and normal humans (osrlib 2.35.0): hiring, wages, joining, leaving,
 * deserting, and choosing a class.
 *
 * Several of these events come in a group that says one thing: a hire is an answered offer, a new member, and a hired
 * retainer. So each line reads the other events of its entry, and `saidElsewhere` names the events whose line would
 * repeat another's.
 */

import { classCatalogName } from './catalog';
import {
  applicantName,
  castName,
  definiteItemList,
  memberClass,
  memberName,
  spellFormName,
  type TextContext,
} from './context';
import {
  capitalizeFirst,
  classAndLevel,
  classInSentence,
  count,
  formatCopper,
  formatInteger,
  joinList,
  pluralize,
  possessive,
  sharePhrase,
  signed,
  termsPhrase,
  withArticle,
} from './format';
import { classLabel } from './labels';
import type { Parts } from './parts';
import type { EventLine, GameEvent, LooseEvent } from './types';

type Entry = ReadonlyArray<GameEvent | LooseEvent>;
type EventOf<T extends GameEvent['event_type']> = Extract<GameEvent, { event_type: T }>;

/** An event that `describePeople` words. */
export type PeopleEvent = EventOf<
  | 'applicants_found'
  | 'class_chosen'
  | 'command_held'
  | 'control_changed'
  | 'declaration_dropped'
  | 'hiring_reaction_rolled'
  | 'ill_will_changed'
  | 'loyalty_changed'
  | 'loyalty_checked'
  | 'member_added'
  | 'member_kind_changed'
  | 'member_removed'
  | 'offer_answered'
  | 'reputation_changed'
  | 'retainer_hired'
  | 'retainer_paid'
  | 'retainer_set'
  | 'retainers_settled'
  | 'treasure_share_due'
  | 'wage_paid'
>;

/** The first event of a type in an entry that is about a member, when the entry has one. */
function eventAbout<
  T extends 'control_changed' | 'member_added' | 'member_kind_changed' | 'member_removed' | 'retainer_set',
>(entry: Entry, type: T, memberId: string): EventOf<T> | undefined {
  return entry.find(
    (event): event is EventOf<T> =>
      event.event_type === type && 'character_id' in event && event.character_id === memberId,
  );
}

/** A class inside a sentence, from its ID: `fighter`, `normal human`. */
function classWords(classId: string): string {
  return classInSentence(classCatalogName(classId) ?? classLabel(classId));
}

/**
 * Whose purses paid, or `undefined` when nobody paid: `From Hild's purse.` for one, and for several a sentence each,
 * `Hild's purse: 9 gp and 1 sp. Odo's purse: 4 sp.`, because an amount can have commas and an "and" of its own.
 */
function whoPaid(payments: ReadonlyMap<string, number>, ctx: TextContext): string | undefined {
  const purses = [...payments];
  const only = purses[0];
  if (only === undefined) return undefined;
  if (purses.length === 1) return `From ${possessive(memberName(only[0], ctx))} purse.`;
  return purses
    .map(([id, cp]) => `${capitalizeFirst(possessive(memberName(id, ctx)))} purse: ${formatCopper(cp)}.`)
    .join(' ');
}

/** The payments of one event or several, added up for each purse in the order the purses first paid. */
function purses(
  events: ReadonlyArray<{ payers: readonly string[]; payments_cp: readonly number[] }>,
): Map<string, number> {
  const paid = new Map<string, number>();
  for (const event of events) {
    event.payers.forEach((id, index) => {
      paid.set(id, (paid.get(id) ?? 0) + (event.payments_cp[index] ?? 0));
    });
  }
  return paid;
}

/** Sentences as one string, without the missing ones, or `undefined` when all are missing. */
function sentences(...parts: ReadonlyArray<string | false | undefined>): string | undefined {
  return parts.filter((part) => typeof part === 'string').join(' ') || undefined;
}

/** Why a retainer deserts, before what they do about it, from the check they failed. */
function desertionCause(event: EventOf<'control_changed'>, entry: Entry, ctx: TextContext): string | null {
  const name = memberName(event.character_id, ctx);
  if (event.cause === 'employer_fell') {
    const employerId =
      eventAbout(entry, 'retainer_set', event.character_id)?.employer_id ?? event.previous_controller_id;
    return `${name} has lost their employer, ${memberName(employerId, ctx)}, and`;
  }
  return event.cause === 'half_fallen' ? `At least half the party is out of the fight, and ${name}` : null;
}

const KEEPS_GEAR = 'Their gear goes with them.';

function memberRemoved(event: EventOf<'member_removed'>, entry: Entry, ctx: TextContext): Parts {
  const { name } = event;
  const base = { category: 'system', tone: 'info', icon: 'party', ids: [event.character_id] } as const;
  if (event.removed_with)
    return {
      ...base,
      text: `${name} leaves with ${memberName(event.removed_with, ctx)}.`,
      ids: [event.character_id, event.removed_with],
    };
  // An event stored before osrlib 2.35.0 has no reason, and reads as one with the reason `removed`.
  switch (event.reason) {
    case 'quit':
      return { ...base, text: `${name} quits and leaves the party.`, tone: 'bad', importance: 'major' };
    case 'dismissed':
      return {
        ...base,
        text: ctx.petrified?.includes(event.character_id)
          ? `The party leaves ${name} behind.`
          : `The party dismisses ${name}.`,
      };
    // **Leave in town** gives both reasons. Its entry says whether the character can come back, unless it was written
    // before the server recorded that.
    case 'left_behind':
      return {
        ...base,
        text:
          ctx.waitsInTown === true
            ? `The party leaves ${name} in ${ctx.townName ?? 'town'}.`
            : `The party leaves ${name} behind.`,
      };
    case 'retired':
      return {
        ...base,
        text:
          ctx.waitsInTown === undefined
            ? `${name} leaves the party.`
            : ctx.waitsInTown
              ? `${name} waits in ${ctx.townName ?? 'town'}.`
              : `${name} leaves the party for good.`,
      };
    case 'deserted': {
      const deserting = eventAbout(entry, 'control_changed', event.character_id);
      const cause = deserting === undefined ? null : desertionCause(deserting, entry, ctx);
      const how =
        cause === null
          ? `${name} deserts the party.`
          : `${cause} deserts${deserting?.cause === 'employer_fell' ? ' the party' : ''}.`;
      const owed = eventAbout(entry, 'retainer_set', event.character_id)?.owed_cp ?? 0;
      return {
        ...base,
        text: `${how} ${KEEPS_GEAR}`,
        detail: owed > 0 ? `The party owed ${name} ${formatCopper(owed)}.` : undefined,
        tone: 'bad',
        icon: 'run',
        importance: 'major',
      };
    }
    default:
      return { ...base, text: `${name} leaves the party.` };
  }
}

function memberAdded(event: EventOf<'member_added'>, ctx: TextContext): Parts {
  const { name, level } = event;
  const base = { category: 'system', tone: 'good', icon: 'party', ids: [event.character_id] } as const;
  // Someone who waited in town is nobody new.
  if (event.returned === true) {
    // bxapi makes a retainer a player character when the employer is gone for good.
    const promoted = ctx.returnedFromKind === 'retainer' && event.kind === 'player_character';
    return { ...base, text: `${name} returns to the party${promoted ? ' as a player character' : ''}.` };
  }
  if (event.kind !== 'companion') {
    const className = memberClass(event.character_id, ctx) ?? classWords(event.class_id);
    return {
      ...base,
      text: `${name}, ${withArticle(classAndLevel(level, className))}, joins the party.`,
    };
  }
  // The class the players see comes first for both roles. The players' copy has a level of 0 in place of the level.
  const shown = event.shown_class_id ?? null;
  const className = shown === null ? classWords(event.class_id) : classWords(shown);
  const who = withArticle(shown === null ? classAndLevel(level, className) : className);
  const truly =
    shown === null
      ? undefined
      : event.class_id !== shown
        ? `${name} is really ${withArticle(classAndLevel(level, classWords(event.class_id)))}.`
        : level > 0
          ? `${name} is level ${level}.`
          : undefined;
  return {
    ...base,
    text: `${name}, ${who}, joins the party as a companion.`,
    detail: event.controller_id
      ? `${name} takes orders from ${memberName(event.controller_id, ctx)}.`
      : ctx.noReferee === true
        ? undefined
        : `The referee controls ${name}.`,
    refereeDetail: truly,
    importance: 'major',
  };
}

function classChosen(event: EventOf<'class_chosen'>, ctx: TextContext): Parts {
  const name = memberName(event.character_id, ctx);
  const className = classWords(event.class_id);
  const items = definiteItemList(event.unequipped_item_ids, ctx);
  const gains = event.hp_gained > 0 ? ` and gains ${count(event.hp_gained, 'hit point')}` : '';
  return {
    text:
      sentences(
        `${name} becomes ${withArticle(className)}${gains}.`,
        items.length > 0 && `${name} puts away ${joinList(items)}, which ${pluralize(className)} can't use.`,
      ) ?? '',
    detail: sentences(
      event.hp_gained > 0
        ? `The new hit die gave ${event.hp_rolled}.`
        : `The new hit die gave ${event.hp_rolled}, no more than ${name} already had.`,
      event.xp_after < event.xp_before &&
        `${name} keeps ${formatInteger(event.xp_after)} of their ${formatInteger(event.xp_before)} experience points.`,
    ),
    category: 'xp',
    tone: 'good',
    icon: 'level',
    importance: 'milestone',
    ids: [event.character_id],
  };
}

function applicantsFound(event: EventOf<'applicants_found'>, ctx: TextContext): Parts {
  const isNew = new Set(event.new_applicant_ids);
  const found = event.applicants.filter((person) => isNew.has(person.applicant_id));
  const others = event.applicants.filter((person) => !isNew.has(person.applicant_id));
  const people = found.map(
    (person) => `${person.name} (${classAndLevel(person.level, classWords(person.class_id))})`,
  );
  const payers = event.payers.map((id) => possessive(memberName(id, ctx)));
  const shares =
    event.payers.length > 1 && event.payments_cp?.length === event.payers.length
      ? whoPaid(purses([event]), ctx)
      : undefined;
  const from =
    shares !== undefined || payers.length === 0
      ? ''
      : `, from ${joinList(payers)} ${payers.length === 1 ? 'purse' : 'purses'}`;
  const finds = people.length > 0 ? joinList(people) : others.length > 0 ? 'no one new' : 'no one';
  return {
    text: `The party spends a day looking for retainers and finds ${finds}.`,
    detail: sentences(
      others.length > 0 &&
        `${joinList(others.map((person) => person.name))} ${others.length === 1 ? 'is' : 'are'} still for hire.`,
      event.fee_gp > 0 && `The search cost ${formatInteger(event.fee_gp)} gp${from}.`,
      shares,
    ),
    category: 'town',
    tone: found.length > 0 ? 'good' : 'neutral',
    icon: 'town',
    ids: event.payers,
  };
}

/** The dice and the modifiers of a hiring roll: "Rolled 9, then 11 on 2d6, -2 = 9. Offer +1, ill will -3." */
function hiringDetail(event: EventOf<'hiring_reaction_rolled'>, who: string): string | undefined {
  const modifiers = (
    [
      ['offer', event.offer_modifier],
      ['Charisma', event.charisma_modifier],
      ['reputation', event.reputation_modifier],
      ['ill will', event.ill_will_modifier],
    ] as const
  ).flatMap(([label, value]) => (value === 0 ? [] : [`${label} ${signed(value)}`]));
  return sentences(
    `Rolled ${event.rolls.join(', then ')} on 2d6, ${signed(event.modifier)} = ${event.total}.`,
    modifiers.length > 0 && `${capitalizeFirst(modifiers.join(', '))}.`,
    event.loyalty_modifier !== 0 && `${who} starts with ${signed(event.loyalty_modifier)} loyalty.`,
  );
}

const LOYALTY_CAUSES: Readonly<Record<string, string>> = {
  employer_fell: 'Their employer was killed or turned to stone.',
  half_fallen: 'At least half the party was out of the fight.',
  after_adventure: 'Retainers check loyalty after an adventure.',
};

function keepsShare(name: string, percent: number): string | false {
  return percent < 100 && `${name} keeps ${percent}% of the experience they earn.`;
}

function retainerHired(event: EventOf<'retainer_hired'>, entry: Entry, ctx: TextContext): Parts {
  const joined = eventAbout(entry, 'member_added', event.character_id);
  const name = joined?.name ?? memberName(event.character_id, ctx);
  const className = joined === undefined ? memberClass(event.character_id, ctx) : classWords(joined.class_id);
  const level = joined?.level ?? ctx.members[event.character_id]?.level ?? 0;
  const who = className === undefined ? '' : ` ${withArticle(classAndLevel(level, className))},`;
  return {
    text: `${memberName(event.employer_id, ctx)} hires ${name}${who === '' ? '' : `,${who}`} for ${termsPhrase(event.wage_cp_per_day, event.treasure_share_pct)}.`,
    detail: keepsShare(name, event.xp_share_pct) || undefined,
    category: 'town',
    tone: 'good',
    icon: 'party',
    importance: 'major',
    ids: [event.employer_id, event.character_id],
  };
}

function retainerPaid(event: EventOf<'retainer_paid'>, ctx: TextContext): Parts {
  const name = memberName(event.character_id, ctx);
  const [paid, bonus, owed] = [event.paid_cp, event.bonus_cp, event.owed_cp].map(formatCopper);
  const text =
    event.owed_cp > 0
      ? event.paid_cp > 0
        ? `The party pays ${name} ${paid} and still owes them ${owed}.`
        : `The party can't pay ${name} and still owes them ${owed}.`
      : event.bonus_cp === 0
        ? `The party pays ${name} ${paid}.`
        : event.paid_cp > 0
          ? `The party pays ${name} ${paid}, plus a bonus of ${bonus}.`
          : `The party pays ${name} a bonus of ${bonus}.`;
  return {
    text,
    detail: whoPaid(purses([event]), ctx),
    category: 'town',
    tone: event.owed_cp > 0 ? 'bad' : 'neutral',
    icon: 'coins',
    ids: [event.character_id],
  };
}

function controlChanged(event: EventOf<'control_changed'>, entry: Entry, ctx: TextContext): Parts {
  const name = memberName(event.character_id, ctx);
  const base = { category: 'system', tone: 'info', icon: 'party' } as const;
  if (event.code === 'session.retainer.deserting')
    return {
      ...base,
      text: `${desertionCause(event, entry, ctx) ?? name} is deserting.`,
      tone: 'bad',
      icon: 'run',
      importance: 'major',
      ids: [event.character_id],
    };
  return {
    ...base,
    text:
      event.controller_id === null
        ? ctx.noReferee === true
          ? `${name} has no player.`
          : `The referee now controls ${name}.`
        : `${name} now takes orders from ${memberName(event.controller_id, ctx)}.`,
    ids: [event.character_id, event.controller_id],
  };
}

/** Describes one event of a retainer, a companion, or a normal human. `entry` is every event of its entry. */
export function describePeople(event: PeopleEvent, entry: Entry, ctx: TextContext): Parts {
  switch (event.event_type) {
    case 'applicants_found':
      return applicantsFound(event, ctx);
    case 'hiring_reaction_rolled': {
      const who = capitalizeFirst(applicantName(event.applicant_id, ctx));
      return {
        text: `Hiring roll for ${applicantName(event.applicant_id, ctx)}: ${event.total}.`,
        detail: hiringDetail(event, who),
        category: 'referee',
        tone: 'info',
        icon: 'dice',
        ids: [event.character_id],
        amount: event.total,
      };
    }
    case 'offer_answered': {
      const employer = memberName(event.character_id, ctx);
      const accepted = event.code === 'town.hiring.offer_accepted';
      return {
        text: accepted
          ? `${event.name} accepts ${possessive(employer)} offer.`
          : event.code === 'town.hiring.offer_ill_will'
            ? `${event.name} takes offence at ${possessive(employer)} offer and leaves.`
            : `${event.name} turns down ${possessive(employer)} offer.`,
        detail: `${employer} offered ${termsPhrase(event.wage_cp_per_day, event.treasure_share_pct)}.`,
        category: 'town',
        tone: accepted ? 'good' : 'bad',
        icon: 'party',
        ids: [event.character_id],
      };
    }
    case 'retainer_hired':
      return retainerHired(event, entry, ctx);
    case 'ill_will_changed':
      return {
        text: `People in town are now ${event.ill_will ? 'less' : 'more'} willing to work for the party.`,
        category: 'town',
        tone: event.ill_will ? 'bad' : 'good',
        icon: 'town',
      };
    case 'loyalty_changed': {
      const whose = possessive(memberName(event.character_id, ctx));
      return {
        text:
          event.previous_loyalty === null
            ? `${whose} loyalty is ${event.loyalty}.`
            : `${whose} loyalty goes from ${event.previous_loyalty} to ${event.loyalty}.`,
        category: 'referee',
        tone: 'info',
        icon: 'flag',
        importance: 'minor',
        ids: [event.character_id],
      };
    }
    case 'loyalty_checked':
      return {
        text: `${memberName(event.retainer_id, ctx)} ${event.passed ? 'passes' : 'fails'} a loyalty check.`,
        detail: sentences(
          `Loyalty ${event.loyalty}${event.modifier === 0 ? '' : `, ${signed(event.modifier)} for this check`}.`,
          `Rolled ${event.roll} on 2d6.`,
          LOYALTY_CAUSES[event.cause ?? 'ruling'],
        ),
        category: 'referee',
        tone: event.passed ? 'info' : 'bad',
        icon: 'dice',
        ids: [event.retainer_id],
      };
    case 'wage_paid':
      // A line about one event. `wageLines` words a run of them.
      return wageParts([event], ctx);
    case 'treasure_share_due': {
      const name = memberName(event.character_id, ctx);
      const total =
        event.owed_cp > event.share_cp
          ? ` The party now owes them ${formatCopper(event.owed_cp)} in all.`
          : '';
      return {
        text: `${possessive(name)} share of the treasure is ${formatCopper(event.share_cp)}.${total}`,
        detail: `The party brought back ${formatCopper(event.gain_cp)}, and ${name} gets ${sharePhrase(event.treasure_share_pct)}.`,
        category: 'town',
        tone: 'neutral',
        icon: 'coins',
        ids: [event.character_id],
      };
    }
    case 'retainer_paid':
      return retainerPaid(event, ctx);
    case 'retainers_settled': {
      const names = event.character_ids.map((id) => memberName(id, ctx));
      return {
        text: `${joinList(names)} ${names.length === 1 ? 'stays' : 'stay'} with the party.`,
        category: 'town',
        tone: 'good',
        icon: 'party',
        ids: event.character_ids,
      };
    }
    case 'reputation_changed': {
      const whose = possessive(memberName(event.character_id, ctx));
      const worse = event.reputation < event.previous_reputation;
      return {
        text: `${whose} reputation as an employer ${worse ? 'gets worse' : 'improves'}.`,
        detail: worse ? `People for hire are now less likely to accept ${whose} offers.` : undefined,
        refereeDetail:
          event.reputation === 0 ? undefined : `${whose} hiring rolls now get ${signed(event.reputation)}.`,
        category: 'town',
        tone: worse ? 'bad' : 'good',
        icon: 'town',
        ids: [event.character_id],
      };
    }
    case 'member_added':
      return memberAdded(event, ctx);
    case 'member_removed':
      return memberRemoved(event, entry, ctx);
    case 'control_changed':
      return controlChanged(event, entry, ctx);
    case 'member_kind_changed': {
      const name = memberName(event.character_id, ctx);
      const base = { category: 'system', tone: 'good', icon: 'party' } as const;
      if (event.kind !== 'retainer')
        return {
          ...base,
          text: `${name} is now a player character.`,
          importance: 'milestone',
          ids: [event.character_id],
        };
      const terms = eventAbout(entry, 'retainer_set', event.character_id);
      const wage =
        terms === undefined ? '' : ` for ${termsPhrase(terms.wage_cp_per_day, terms.treasure_share_pct)}`;
      return {
        ...base,
        text: `${name} now works for ${memberName(event.employer_id, ctx)}${wage}.`,
        ids: [event.character_id, event.employer_id],
      };
    }
    case 'retainer_set': {
      const name = memberName(event.character_id, ctx);
      return {
        text: event.deserting
          ? `${name} is deserting.`
          : `${name} works for ${memberName(event.employer_id, ctx)} for ${termsPhrase(event.wage_cp_per_day, event.treasure_share_pct)}.`,
        detail: sentences(
          keepsShare(name, event.xp_share_pct),
          event.owed_cp > 0 && `The party owes them ${formatCopper(event.owed_cp)}.`,
        ),
        category: 'system',
        tone: event.deserting ? 'bad' : 'info',
        icon: event.deserting ? 'run' : 'party',
        ids: [event.character_id, event.employer_id],
      };
    }
    case 'declaration_dropped': {
      const name = memberName(event.character_id, ctx);
      const scroll = event.spell_id === null;
      const stops =
        event.spell_id === null
          ? 'stops reading a scroll'
          : `stops casting ${spellFormName(event.spell_id, event.reversed, ctx)}`;
      const confused = event.cause === 'confused';
      return {
        text: confused ? `${name} is confused and ${stops}.` : `${name} ${stops} and flees.`,
        category: 'battle',
        tone: 'bad',
        icon: !confused ? 'run' : scroll ? 'scroll' : 'spell',
        ids: [event.character_id],
      };
    }
    case 'command_held': {
      const text =
        event.command_type === 'place_party'
          ? 'The party is due back in town after the encounter.'
          : `${capitalizeFirst(event.character_ref == null ? 'a companion' : castName(event.character_ref, ctx))} is due to ${event.command_type === 'leave_party' ? 'leave' : 'join'} the party after the encounter.`;
      return {
        text,
        category: 'referee',
        tone: 'info',
        icon: 'party',
        importance: 'minor',
      };
    }
    case 'class_chosen':
      return classChosen(event, ctx);
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}

/**
 * Whether another event of the same entry says what this one says, or this one says nothing, so it has no line:
 *
 * - An accepted offer and a new retainer, which `retainer_hired` says.
 * - A change of orders or terms that comes with the member's change of kind or their desertion.
 * - A settlement that nobody stayed for, and an award to a member who keeps none of it.
 * - Each day of a rest of several days, whose end `rest_ended` says, or the last day's line when the rest ends the game.
 *   A full day that a tired party owed has the line of `travel.rest.taken` in place of its own.
 * - A member's exhaustion after a chase, and its end after a rest, which one line says of the party.
 * - The end of an encounter that the party escaped by reaching a town, which the flight's line says.
 * - A group's move by range, when the fight reaches the battlefield in the same command and `group_approached` states the
 *   same distance, and an approach that states the distance of the one before it.
 *
 * @param event - The event.
 * @param entry - Every event of its entry that the reader sees.
 */
export function saidElsewhere(event: GameEvent | LooseEvent, entry: Entry): boolean {
  const typed = event as GameEvent;
  switch (typed.event_type) {
    case 'offer_answered':
      return typed.code === 'town.hiring.offer_accepted';
    case 'member_added':
      // A retainer who comes back to the party isn't hired again.
      return typed.kind === 'retainer' && !typed.returned;
    case 'retainers_settled':
      return typed.character_ids.length === 0;
    case 'xp_awarded':
      return typed.xp_share_pct === 0;
    case 'rested':
      return (
        (typed.code === 'exploration.rest.rested' &&
          entry.some((other) => other.code === 'travel.rest.taken')) ||
        entry.some((other) => other.event_type === 'rest_ended') ||
        entry.findLast((other) => other.event_type === 'rested') !== event
      );
    case 'rest_owed':
      return typed.code === 'travel.rest.taken' && entry.some((other) => other.event_type === 'rest_ended');
    case 'encounter_ended':
      return (
        typed.outcome === 'escaped' && entry.some((other) => other.code === 'encounter.flight.sheltered')
      );
    case 'group_moved':
      return entry.some(
        (other) =>
          other.event_type === 'group_approached' &&
          other.group_id === typed.group_id &&
          other.distance_feet === typed.distance_feet,
      );
    case 'group_approached': {
      const earlier = (entry as readonly GameEvent[])
        .slice(0, Math.max(entry.indexOf(event), 0))
        .flatMap((other) =>
          other.event_type === 'group_approached' && other.group_id === typed.group_id
            ? [other.distance_feet]
            : [],
        );
      return earlier.at(-1) === typed.distance_feet;
    }
    case 'condition_gained':
      return (
        typed.condition === 'exhausted' && entry.some((other) => other.code === 'encounter.exhaustion.gained')
      );
    case 'condition_removed':
      return (
        typed.condition === 'exhausted' &&
        entry.some((other) => other.code === 'encounter.exhaustion.recovered')
      );
    case 'control_changed':
      return typed.code === 'session.retainer.deserting'
        ? eventAbout(entry, 'member_removed', typed.character_id) !== undefined
        : typed.controller_id === typed.character_id ||
            eventAbout(entry, 'member_kind_changed', typed.character_id) !== undefined;
    case 'retainer_set':
      return (
        eventAbout(entry, 'member_kind_changed', typed.character_id) !== undefined ||
        eventAbout(entry, 'control_changed', typed.character_id)?.code === 'session.retainer.deserting' ||
        // A retainer the referee already controlled has no orders to change hands when they desert.
        (typed.deserting && eventAbout(entry, 'member_removed', typed.character_id) !== undefined)
      );
    default:
      return false;
  }
}

/** Whether a member's removal later in the entry says that the referee took them out of the party. */
export function giverIsRemoved(giverId: string, entry: Entry): boolean {
  return eventAbout(entry, 'member_removed', giverId)?.reason === 'removed';
}

// Wages ------------------------------------------------------------------------------------------------------

export type WageEvent = EventOf<'wage_paid'>;

/** What a retainer's wage events in a run come to. */
interface WageTotal {
  id: string;
  days: number;
  paid: number;
}

/**
 * What each retainer got, after "wages": `: 1 gp to Brenna and 1 sp to Odo.` An amount in two or more kinds of coin has
 * an "and" and maybe commas of its own, so then each retainer has a sentence: `. Brenna: 1 gp. Odo: 1 gp and 5 sp.`
 */
function wageList(retainers: readonly WageTotal[], ctx: TextContext): string {
  const paid = retainers.map(({ id, paid: cp }) => ({ name: memberName(id, ctx), amount: formatCopper(cp) }));
  if (paid.some(({ amount }) => amount.includes(' and ')))
    return `. ${paid.map(({ name, amount }) => `${capitalizeFirst(name)}: ${amount}.`).join(' ')}`;
  return `: ${joinList(paid.map(({ name, amount }) => `${amount} to ${name}`))}.`;
}

/** The words for a retainer's wages, or for several retainers' wages over the same number of days. */
function wageParts(events: readonly WageEvent[], ctx: TextContext): Parts {
  const totals = new Map<string, WageTotal>();
  for (const event of events) {
    const total = totals.get(event.character_id) ?? { id: event.character_id, days: 0, paid: 0 };
    total.days += 1;
    total.paid += event.paid_cp;
    totals.set(event.character_id, total);
  }
  const retainers = [...totals.values()];
  const first = retainers[0];
  const last = events[events.length - 1];
  const base = {
    category: 'time',
    icon: 'coins',
    detail: whoPaid(purses(events), ctx),
    ids: retainers.map((retainer) => retainer.id),
  } as const;
  if (first === undefined || last === undefined) return { ...base, text: '', tone: 'neutral' };
  const name = memberName(first.id, ctx);
  if (last.code === 'session.retainer.wage_owed') {
    const all = first.paid > 0 ? 'all of ' : '';
    return {
      ...base,
      text: `The party can't pay ${all}${possessive(name)} ${first.days === 1 ? 'wage' : 'wages'} and now owes them ${formatCopper(last.owed_cp)}.`,
      tone: 'bad',
    };
  }
  return {
    ...base,
    text:
      retainers.length === 1
        ? `The party pays ${name} ${formatCopper(first.paid)} for ${first.days === 1 ? 'the day' : `${first.days} days`}.`
        : `The party pays ${first.days === 1 ? "the day's" : `${first.days} days'`} wages${wageList(retainers, ctx)}`,
    tone: 'neutral',
    importance: 'minor',
  };
}

/**
 * The groups of wage events that each read as one line. Paid days that follow each other share a line, and a day on
 * which the party came up short starts a run of its own, with a line for each retainer it shorted. Retainers paid for
 * different numbers of days read apart, because one line gives one number of days.
 *
 * @param events - The wage events of a run of days, in order. A retainer has one a day.
 */
export function wageGroups(events: readonly WageEvent[]): WageEvent[][] {
  const days: WageEvent[][] = [];
  let seen = new Set<string>();
  for (const event of events) {
    const day = days[days.length - 1];
    if (day === undefined || seen.has(event.character_id)) {
      days.push([event]);
      seen = new Set([event.character_id]);
    } else {
      day.push(event);
      seen.add(event.character_id);
    }
  }
  const short = (event: WageEvent) => event.code === 'session.retainer.wage_owed';
  const runs: Array<{ short: boolean; events: WageEvent[] }> = [];
  for (const day of days) {
    const isShort = day.some(short);
    const run = runs[runs.length - 1];
    if (run?.short === isShort) run.events.push(...day);
    else runs.push({ short: isShort, events: [...day] });
  }
  return runs.flatMap((run) => {
    const byRetainer = new Map<string, WageEvent[]>();
    for (const event of run.events) {
      const key = `${event.character_id}/${short(event) ? 'short' : 'paid'}`;
      byRetainer.set(key, [...(byRetainer.get(key) ?? []), event]);
    }
    const paid = new Map<number, WageEvent[]>();
    const shorted: WageEvent[][] = [];
    for (const group of byRetainer.values()) {
      if (group.some(short)) shorted.push(group);
      else paid.set(group.length, [...(paid.get(group.length) ?? []), ...group]);
    }
    return [...paid.values(), ...shorted];
  });
}

/** The line for one group of wage events, from the line for its first event. */
export function wageLine(line: EventLine, events: readonly WageEvent[], ctx: TextContext): EventLine {
  const parts = wageParts(events, ctx);
  const { detail: _detail, ...rest } = line;
  return {
    ...rest,
    text: capitalizeFirst(parts.text),
    ...(parts.detail === undefined ? {} : { detail: parts.detail }),
    actorIds: [...new Set(events.map((event) => event.character_id))],
  };
}
