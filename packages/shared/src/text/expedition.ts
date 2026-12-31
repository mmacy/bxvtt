/** The party's return and the expedition's award. */
import type { PendingVictory } from '../protocol/feed';

/** What remains after the party completes the quest that ends the adventure. */
export function victoryRequirement(pending: PendingVictory): string {
  if (pending.party_fallen) return 'The party must rescue a fallen member to win.';
  const home = pending.winning_town === 'home';
  if (pending.in_town && pending.expedition_open)
    return `The party must be ${home ? 'home' : 'in town'} with no expedition open to win.`;
  if (!home) return 'The party must reach a town to win.';
  const town = pending.in_town ? '' : pending.town_name.trim();
  return `The party must return ${town ? `to ${town}` : 'home'} to win.`;
}

/** An `adventure_xp_award` event, as far as its shares go. */
export interface ExpeditionAward {
  /** What each survivor's award is worked out from. It's 0 when the expedition brought too little to divide. */
  share: number;
  survivors: readonly string[];
}

/** One event or line after an award. */
export interface AfterAward {
  type: string;
  /** The member it's about. */
  memberId: string | null;
}

/**
 * How many of the items right after an expedition's award belong to it: one `xp_awarded` for each survivor, and the
 * `leveled_up` that comes with it. An adventure can grant more experience in the same command, and its events look the
 * same, so the award ends with its last survivor. An award with a share of 0 gives nobody anything.
 *
 * @param award - The `adventure_xp_award` event.
 * @param after - What follows the award, in order.
 * @param read - Reads the event type and the member of one item.
 */
export function awardLength<T>(
  award: ExpeditionAward,
  after: readonly T[],
  read: (item: T) => AfterAward,
): number {
  if (award.share === 0) return 0;
  const waiting = new Set(award.survivors);
  let last: string | null = null;
  let length = 0;
  for (const item of after) {
    const { type, memberId } = read(item);
    if (memberId === null) break;
    if (type === 'xp_awarded' && waiting.delete(memberId)) last = memberId;
    else if (type === 'leveled_up' && memberId === last) last = null;
    else break;
    length += 1;
  }
  return length;
}
