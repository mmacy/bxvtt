/**
 * Who may give which orders in a game with no referee. The server decides with these functions, and the browser chooses
 * which controls to show with the same ones, so the two never disagree. A table with a referee doesn't use them.
 */
import type { Seat } from './game';
import { orderedBy, type OrdersView } from './orders';

/** What decides who may give an order: the party, who plays whom, and who is away. */
export interface OrdersQuestion {
  view: OrdersView;
  seats: readonly Seat[];
  /** The person who would give the order. */
  userId: string;
  /** Whether that person chose to step away. The other ways to be away end when they act. */
  steppedAway: boolean;
  /** Whether a person is away, for any reason. */
  isAway: (userId: string) => boolean;
  /** Whether the round has waited so long for a member that anyone here may give their orders in it. */
  waitedLong: (memberId: string) => boolean;
}

/** Whether a person may give an order, and why not. */
export type OrderRuling =
  | {
      allowed: true;
      /** The member's player, when the person stands in for them, or `null`. */
      standsInFor: string | null;
    }
  /** The person stepped away, so they give no orders for a member who isn't theirs. */
  | { allowed: false; because: 'stepped_away' }
  /** Someone who is here gives the member's orders. */
  | { allowed: false; because: 'played'; playerId: string }
  /** The person may give no living member's orders, so they don't act for the party. */
  | { allowed: false; because: 'no_living_member' };

const YES: OrderRuling = { allowed: true, standsInFor: null };
const STEPPED_AWAY: OrderRuling = { allowed: false, because: 'stepped_away' };

/**
 * The member commands whose effect outlasts a player's absence, so nobody gives them in place of a player who is away.
 * {@link rulingOnLasting} decides about them.
 */
export const LASTING_COMMANDS: ReadonlySet<string> = new Set(['take_control', 'dismiss_retainer']);

/**
 * Decides whether a person may give a party member's orders. They may when they play the character whom the member takes
 * orders from. Anyone who is here may when nobody plays that character or the player is away, and in a round that has
 * waited long for the member. That last case opens a declaration, and on a grid every order.
 *
 * @param question - The game and the person.
 * @param memberId - The member, who is in the party.
 * @param declaring - Whether the order is a declaration for a round.
 */
export function rulingOnOrder(question: OrdersQuestion, memberId: string, declaring: boolean): OrderRuling {
  const { view, seats, userId } = question;
  const playerId = orderedBy(view, seats, memberId);
  if (playerId === userId) return YES;
  if (question.steppedAway) return STEPPED_AWAY;
  if (playerId === null) return YES;
  const inRound = declaring || view.encounter?.tactical != null;
  if (question.isAway(playerId) || (inRound && question.waitedLong(memberId)))
    return { allowed: true, standsInFor: playerId };
  return { allowed: false, because: 'played', playerId };
}

/**
 * Decides whether a person may settle something about a member that lasts, such as letting a retainer go. They may when
 * they give the member's orders or nobody plays the member. Standing in for a player isn't enough.
 *
 * @param question - The game and the person.
 * @param memberId - The member, who is in the party.
 */
export function rulingOnLasting(question: OrdersQuestion, memberId: string): OrderRuling {
  const playerId = orderedBy(question.view, question.seats, memberId);
  if (playerId === question.userId) return YES;
  if (playerId !== null) return { allowed: false, because: 'played', playerId };
  return question.steppedAway ? STEPPED_AWAY : YES;
}

/**
 * Decides whether a person may act for the whole party: anyone who may give a living member's orders outside a round,
 * also in place of a player who is away.
 *
 * @param question - The game and the person.
 */
export function rulingForParty(question: OrdersQuestion): OrderRuling {
  const { view, seats, userId } = question;
  const players = view.party
    .filter((member) => !member.conditions.includes('dead'))
    .map((member) => orderedBy(view, seats, member.id));
  if (players.includes(userId)) return YES;
  if (!players.some((playerId) => playerId === null || question.isAway(playerId)))
    return { allowed: false, because: 'no_living_member' };
  return question.steppedAway ? STEPPED_AWAY : YES;
}
