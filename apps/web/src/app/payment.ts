import type { PaymentPreview } from '@bxvtt/shared/bxapi';
import { copperParts, itemList, joinList, memberName, type TextContext } from '@bxvtt/shared/text';

/** The coins and goods each member would spend, in the order the game names them. */
export function paymentText(payment: PaymentPreview, ctx: TextContext): string {
  if (payment.rejections.length > 0 || payment.payers.length === 0) return '';
  const shares = payment.payers.map((id, index) => {
    const cp = payment.payments_cp[index] ?? 0;
    const goods = itemList(payment.item_ids[index] ?? [], ctx);
    return `${memberName(id, ctx)} pays ${joinList([...copperParts(cp), ...goods])}`;
  });
  return `${joinList(shares)}.`;
}
