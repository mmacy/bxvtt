/**
 * Small helpers that describe party members for the town's pickers. They read the player view and decide
 * nothing about the rules.
 */
import type { MemberView } from '@bxvtt/shared/bxapi';
import { conditionLabel, joinList } from '@bxvtt/shared/text';

/** What is wrong with a member, as the player view reports it. */
export interface MemberStatus {
  dead: boolean;
  /** Missing hit points. */
  hurt: boolean;
  /** Conditions other than death, such as poison or disease, as labels. */
  afflictions: string[];
}

/**
 * Reads a member's status from their hit points and conditions.
 *
 * @param member - A member of `PlayerView.party`.
 */
export function memberStatus(member: MemberView): MemberStatus {
  const dead = member.conditions.includes('dead');
  return {
    dead,
    hurt: !dead && member.current_hp < member.max_hp,
    afflictions: member.conditions.filter((condition) => condition !== 'dead').map(conditionLabel),
  };
}

/** The conditions whose label doesn't follow "is", as the feed words them. */
const IS_WORDS: Record<string, string> = { lycanthropy_incubation: 'infected with lycanthropy' };

/** "Wren is hurt.", "Wren and Osric are hurt.", or "Wren and 3 others are hurt." */
function stateSentence(names: readonly string[], state: string): string {
  const [first = '', ...others] = names;
  if (others.length === 0) return `${first} is ${state}.`;
  return `${others.length === 1 ? joinList(names.slice()) : `${first} and ${others.length} others`} are ${state}.`;
}

/**
 * One sentence for each state that the temple could help with: the dead, each condition, and lost hit points. The members
 * of a sentence are in marching order.
 *
 * @param party - The party in marching order.
 */
export function healthLines(party: readonly MemberView[]): string[] {
  const states = new Map<string, string[]>();
  const add = (state: string, name: string) => states.set(state, [...(states.get(state) ?? []), name]);
  for (const member of party) if (memberStatus(member).dead) add('dead', member.name);
  const living = party.filter((member) => !memberStatus(member).dead);
  for (const member of living)
    for (const condition of member.conditions)
      add(IS_WORDS[condition] ?? conditionLabel(condition).toLowerCase(), member.name);
  for (const member of living) if (memberStatus(member).hurt) add('hurt', member.name);
  return [...states].map(([state, names]) => stateSentence(names, state));
}
