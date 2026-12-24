import type { OrderQuestionEnd, TableDetail } from '@bxvtt/shared/protocol';
import { describeRejectionsText, memberName, type TextContext } from '@bxvtt/shared/text';
import { personAt } from './table/restoring';

/**
 * What the person who asked a friend for an order reads when the question ends, or `null` when the screen already shows it.
 * They hear that the friend said no or is away, and why the game refused an order that the friend gave.
 *
 * @param ended - How the question ended.
 * @param memberId - The member whom the question was about, or `null` when this page didn't have the question.
 * @param table - The table.
 * @param userId - The person who reads the line.
 * @param ctx - The names of the party and the monsters.
 */
export function orderEndNotice(
  ended: OrderQuestionEnd,
  memberId: string | null,
  table: Pick<TableDetail, 'members'>,
  userId: string | null,
  ctx: TextContext,
): string | null {
  if (ended.user_id !== userId) return null;
  if (ended.reason === 'refused') return `${personAt(table, ended.player_id)} said not now.`;
  if (ended.reason === 'away')
    return memberId === null
      ? null
      : `${personAt(table, ended.player_id)} is away. Anyone can give orders for ${memberName(memberId, ctx)}.`;
  return describeRejectionsText(ended.rejections, ctx) || null;
}
