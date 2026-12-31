import type { OrderQuestion, PaymentOrder } from '@bxvtt/shared/protocol';
import {
  encounterAudience,
  healingServiceLabel,
  itemList,
  joinList,
  lowerFirst,
  memberName,
  searchKindLabel,
  type TextContext,
} from '@bxvtt/shared/text';
import { useState } from 'react';
import {
  QUESTION_KEY,
  formatShortcut,
  paymentText,
  personAt,
  reportError,
  useFocusAfterAnswer,
  useGiveOrder,
  useHere,
  usePlayerView,
  useSendCommand,
  useTableDetail,
  useTableId,
  useTextContext,
} from '@/app';
import { searchOptions } from '@/features/explore/actions';
import { useExploreSend } from '@/features/explore/useExploreSend';
import { AskCard } from '@/ui';

/** The name of a particular use or spell mode, as the buyer saw it. */
function usePurchaseLabel(question: OrderQuestion): string | undefined {
  const here = useHere();
  const view = usePlayerView();
  if (question.payment === undefined) return undefined;
  const { command } = question;
  if (command.command_type === 'purchase_healing' && command.spell_mode != null)
    return view?.town_healing_mode_names?.[command.service]?.[command.spell_mode];
  if (command.command_type === 'use_feature')
    return (here?.features ?? view?.town_features)
      ?.find((thing) => thing.id === command.feature_id)
      ?.uses.find((use) => use.id === command.use_id)?.label;
  return undefined;
}

function purchase(command: PaymentOrder, ctx: TextContext, useLabel?: string): string {
  switch (command.command_type) {
    case 'purchase_equipment': {
      const items = joinList(itemList(command.item_ids, ctx, { lots: true })) || 'equipment';
      return `buy ${items} for ${memberName(command.character_id, ctx)}`;
    }
    case 'purchase_healing': {
      const service = lowerFirst(useLabel ?? healingServiceLabel(command.service));
      return `buy ${service} for ${memberName(command.character_id, ctx)}`;
    }
    case 'seek_retainers':
      return 'look for retainers';
    case 'use_feature':
      return useLabel ? lowerFirst(useLabel) : 'pay the price';
  }
}

/** What a friend asks for, including the share this player would pay. */
export function orderQuestionText(
  asker: string,
  { command, payment }: OrderQuestion,
  ctx: TextContext,
  useLabel?: string,
): string {
  if (payment !== undefined)
    return `${asker} wants to ${purchase(command, ctx, useLabel)}. ${paymentText(payment, ctx)}`;
  const wants = `${asker} wants ${memberName(command.character_id, ctx)}`;
  return command.command_type === 'parley'
    ? `${wants} to talk to ${encounterAudience(ctx).text}.`
    : `${wants} to search for ${searchKindLabel(command.kind).toLowerCase()}.`;
}

/**
 * The card over the stage for a friend's question about an order to a member that this person plays. **Talk** and
 * **Search** give the order as if the person had chosen it in the menu, so its result shows in the same place.
 */
export function OrderCard({ question }: { question: OrderQuestion }) {
  const tableId = useTableId();
  const table = useTableDetail();
  const ctx = useTextContext();
  const useLabel = usePurchaseLabel(question);
  const { send } = useSendCommand();
  const order = useGiveOrder();
  const { send: explore } = useExploreSend();
  const [sending, setSending] = useState<0 | 1 | null>(null);
  const noteAnswer = useFocusAfterAnswer();
  if (table === null) return null;
  const { id, user_id } = question;
  const asker = table.members.find((member) => member.user_id === user_id);

  const answer = async (choice: 'agree' | 'refuse') => {
    noteAnswer();
    setSending(choice === 'agree' ? 0 : 1);
    try {
      if (choice === 'refuse' || question.payment !== undefined) {
        await order((api) => api.answerOrder(tableId, id, choice === 'refuse' ? 'refuse' : 'pay'));
      } else {
        const { command } = question;
        if (command.command_type === 'parley') await send(command, { questionId: id });
        else
          await explore(command, {
            ...searchOptions(memberName(command.character_id, ctx)),
            questionId: id,
          });
      }
    } catch (error) {
      reportError(error);
    } finally {
      setSending(null);
    }
  };
  const label =
    question.payment !== undefined ? 'Pay' : question.command.command_type === 'parley' ? 'Talk' : 'Search';
  return (
    <AskCard
      shortcut={formatShortcut(QUESTION_KEY)}
      asker={{ name: personAt(table, user_id), color: asker?.color }}
      answers={[
        { label, onClick: () => void answer('agree') },
        { label: 'Not now', onClick: () => void answer('refuse') },
      ]}
      sending={sending}
      namesQuestion
    >
      {orderQuestionText(personAt(table, user_id), question, ctx, useLabel)}
    </AskCard>
  );
}
