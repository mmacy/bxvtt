import type { OrderQuestionEnd, TableDetail } from '@bxvtt/shared/protocol';
import { describeRejectionsText, type TextContext } from '@bxvtt/shared/text';
import { personAt } from './table/restoring';

/**
 * What the person who asked a friend for an order reads when the question ends, or `null` when the screen already shows it.
 * They hear that the friend said no, and why the game refused an order that the friend gave.
 *
 * @param ended - How the question ended.
 * @param table - The table.
 * @param userId - The person who reads the line.
 * @param ctx - The names of the party and the monsters.
 */
export function orderEndNotice(
  ended: OrderQuestionEnd,
  table: Pick<TableDetail, 'members'>,
  userId: string | null,
  ctx: TextContext,
): string | null {
  if (ended.user_id !== userId) return null;
  if (ended.reason === 'refused') return `${personAt(table, ended.player_id)} said not now.`;
  return describeRejectionsText(ended.rejections, ctx) || null;
}
