/**
 * Who an exploration menu offers for a member action, read from bxapi's rejection maps: `listen_rejections` and
 * `pick_lock_rejections` on a door, `search_rejections` on the player view, and `inspect_rejections` and
 * `remove_trap_rejections` on a treasure. Each map has an entry for every member, and an empty entry means bxapi
 * accepts the command from that member now.
 *
 * A member whose entry isn't empty stays in the menu, off, with a sentence that says why. When nobody is left, the action
 * itself is off, with a sentence that names who can't and why. The sentence only words the codes bxapi sent. Nothing here decides
 * a rule, and nothing reads what this browser remembers about earlier commands.
 */
import type { MemberView, Rejection } from '@bxvtt/shared/bxapi';
import { describeRejectionsText, joinList, searchKindLabel, type TextContext } from '@bxvtt/shared/text';

/** A rejection map: the rejections each member would get, by member ID. */
export type RejectionMap = Readonly<Record<string, readonly Rejection[]>>;

/** A member action that a rejection map answers. */
export type MemberAction =
  | { kind: 'listen' }
  | { kind: 'search'; searchKind: string }
  | { kind: 'pick_lock' }
  | { kind: 'inspect' }
  | { kind: 'remove_trap' };

/** A member whom bxapi would refuse, and why. */
export interface RefusedMember {
  member: MemberView;
  reason: string;
}

/**
 * What a menu shows for the action: nothing (`hidden`), the members to offer, with any whom bxapi would refuse after them
 * (`refused`), or the action alone, disabled, with the reason nobody can take it.
 */
export type Offer =
  | { kind: 'hidden' }
  | { kind: 'offered'; members: MemberView[]; refused?: RefusedMember[] }
  | { kind: 'refused'; reason: string };

const REQUIRES_LIGHT = 'exploration.action.requires_light';
const INCAPACITATED = 'session.command.member_incapacitated';
const NOT_LOCKED = 'exploration.lock.not_locked';

/**
 * The codes that leave a member out without naming them. A member who could never take the action, such as a
 * fighter at a lock, isn't a reason. Disarm trap shows only for a trap the party found, so a code that says the
 * party knows no trap there, or that the trap is gone, comes only from a view older than the menu. A wizard lock
 * the party knows of shows as the door's badge, so Pick lock leaves the menu without saying it again.
 */
function silentCodes(action: MemberAction): readonly string[] {
  switch (action.kind) {
    case 'pick_lock':
      return ['exploration.lock.not_a_thief', 'exploration.lock.wizard_locked'];
    case 'inspect':
      return ['exploration.trap.not_a_thief'];
    case 'remove_trap':
      return [
        'exploration.trap.not_a_thief',
        'exploration.feature.unknown',
        'exploration.trap.already_resolved',
      ];
    case 'listen':
    case 'search':
      return [];
  }
}

/** The members a sentence names, worded for the start of a sentence and for after "for". */
interface Names {
  /** "Flarg", "Flarg and Tinks", or "Everyone". */
  subject: string;
  /** "Flarg", "Flarg and Tinks", or "anyone". */
  afterFor: string;
  /** "has" or "have". */
  has: string;
}

/** One cause a sentence words: a code, and the sentence for the members bxapi refused with it. */
interface Cause {
  code: string;
  sentence: (names: Names) => string;
}

/** The causes for the action, in the order a reason names them: darkness, an attempt already made, then a member who can't act. */
function causes(action: MemberAction): Cause[] {
  const dark: Cause = {
    code: REQUIRES_LIGHT,
    sentence: (n) => `It's too dark for ${n.afterFor}.`,
  };
  const cantAct: Cause = { code: INCAPACITATED, sentence: (n) => `${n.subject} can't act right now.` };
  const already: Cause[] = (() => {
    switch (action.kind) {
      case 'listen':
        return [
          {
            code: 'exploration.listen.already_tried',
            sentence: (n) => `${n.subject} ${n.has} already listened at this door.`,
          },
        ];
      case 'search':
        return [
          {
            code: 'exploration.search.already_tried',
            sentence: (n) =>
              `${n.subject} ${n.has} already searched here for ${searchKindLabel(action.searchKind).toLowerCase()}.`,
          },
        ];
      case 'pick_lock':
        return [
          {
            code: 'exploration.lock.locked_out',
            sentence: (n) => `${n.subject} can't try this lock again until they gain a level.`,
          },
          { code: 'exploration.lock.no_tools', sentence: (n) => `${n.subject} ${n.has} no thieves' tools.` },
        ];
      case 'inspect':
        return [
          {
            code: 'exploration.search.already_tried',
            sentence: (n) => `${n.subject} ${n.has} already checked this treasure for traps.`,
          },
        ];
      case 'remove_trap':
        return [
          {
            code: 'exploration.search.already_tried',
            sentence: (n) => `${n.subject} ${n.has} already tried to disarm this trap.`,
          },
        ];
    }
  })();
  return [dark, ...already, cantAct];
}

/**
 * Words a group of members. When the group is every living member and there are two or more, it reads "Everyone"
 * or "anyone".
 */
function namesOf(members: readonly MemberView[], living: readonly MemberView[]): Names {
  const everyone =
    members.length >= 2 &&
    members.length === living.length &&
    living.every((member) => members.some((m) => m.id === member.id));
  const list = joinList(members.map((member) => member.name));
  return {
    subject: everyone ? 'Everyone' : list,
    afterFor: everyone ? 'anyone' : list,
    has: everyone || members.length === 1 ? 'has' : 'have',
  };
}

/** How many causes a reason names at most, one sentence each. */
const MAX_CAUSES = 2;

/**
 * Who a menu offers for a member action.
 *
 * @param action - The action.
 * @param considered - The members the viewer may name for the command, living, in party order.
 * @param living - Every living party member, in party order, which decides when a reason says "Everyone".
 * @param map - The action's rejection map. A view from a stored game has none, or an empty one.
 * @param text - Names for a rejection's text, for a code this module doesn't word.
 * @param storedFilter - Who a view without the map offers, such as the members with a thief skill. Every considered
 *   member when omitted.
 */
export function offerFor(
  action: MemberAction,
  considered: readonly MemberView[],
  living: readonly MemberView[],
  map: RejectionMap | undefined,
  text: TextContext,
  storedFilter?: (member: MemberView) => boolean,
): Offer {
  const fallback = (member: MemberView) => storedFilter === undefined || storedFilter(member);
  if (map === undefined || Object.keys(map).length === 0) {
    const members = considered.filter(fallback);
    return members.length > 0 ? { kind: 'offered', members } : { kind: 'hidden' };
  }
  const silent = silentCodes(action);
  const offered: MemberView[] = [];
  const refused: Array<{ member: MemberView; rejections: readonly Rejection[] }> = [];
  for (const member of considered) {
    const rejections = map[member.id];
    // A member the map doesn't list, such as one who joined after the view was built, is offered as before.
    if (rejections === undefined) {
      if (fallback(member)) offered.push(member);
      continue;
    }
    if (action.kind === 'pick_lock' && rejections.some((r) => r.code === NOT_LOCKED))
      return { kind: 'hidden' };
    if (rejections.length === 0) offered.push(member);
    else if (rejections.some((r) => silent.includes(r.code))) continue;
    else refused.push({ member, rejections });
  }
  if (offered.length > 0)
    return {
      kind: 'offered',
      members: offered,
      ...(refused.length > 0 && {
        refused: refused.map((each) => ({
          member: each.member,
          reason: reasonFor(action, [each], living, text),
        })),
      }),
    };
  if (refused.length === 0) return { kind: 'hidden' };
  return { kind: 'refused', reason: reasonFor(action, refused, living, text) };
}

/** The sentences that say why bxapi would refuse these members, one for each cause. */
function reasonFor(
  action: MemberAction,
  refused: ReadonlyArray<{ member: MemberView; rejections: readonly Rejection[] }>,
  living: readonly MemberView[],
  text: TextContext,
): string {
  const sentences: string[] = [];
  for (const cause of causes(action)) {
    const members = refused
      .filter(({ rejections }) => rejections.some((r) => r.code === cause.code))
      .map(({ member }) => member);
    if (members.length === 0) continue;
    sentences.push(cause.sentence(namesOf(members, living)));
    if (sentences.length === MAX_CAUSES) break;
  }
  // A code this module doesn't word, such as one bxapi adds later, reads as bxapi's own refusal.
  const rejection = refused[0]?.rejections[0];
  if (sentences.length === 0 && rejection !== undefined)
    sentences.push(describeRejectionsText([rejection], text));
  return sentences.join(' ');
}
