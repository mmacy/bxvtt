import type { OrderQuestion } from '@bxvtt/shared/protocol';
import { encounterAudience, memberName, searchKindLabel, type TextContext } from '@bxvtt/shared/text';
import { useState } from 'react';
import {
  QUESTION_KEY,
  formatShortcut,
  personAt,
  reportError,
  useFocusAfterAnswer,
  useGiveOrder,
  useSendCommand,
  useTableDetail,
  useTableId,
  useTextContext,
} from '@/app';
import { searchOptions } from '@/features/explore/actions';
import { useExploreSend } from '@/features/explore/useExploreSend';
import { AskCard } from '@/ui';

/** What a friend asks for: "Ana wants Garrick to talk to the goblins." */
export function orderQuestionText(asker: string, { command }: OrderQuestion, ctx: TextContext): string {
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
  const { send } = useSendCommand();
  const order = useGiveOrder();
  const { send: explore } = useExploreSend();
  const [sending, setSending] = useState<0 | 1 | null>(null);
  const noteAnswer = useFocusAfterAnswer();
  if (table === null) return null;
  const { id, command, user_id } = question;
  const asker = table.members.find((member) => member.user_id === user_id);

  const agree = async () => {
    noteAnswer();
    setSending(0);
    if (command.command_type === 'parley') await send(command, { questionId: id });
    else
      await explore(command, {
        ...searchOptions(memberName(command.character_id, ctx)),
        questionId: id,
      });
    setSending(null);
  };
  const refuse = async () => {
    noteAnswer();
    setSending(1);
    try {
      await order((api) => api.answerOrder(tableId, id, 'refuse'));
    } catch (error) {
      reportError(error);
    } finally {
      setSending(null);
    }
  };
  return (
    <AskCard
      shortcut={formatShortcut(QUESTION_KEY)}
      asker={{ name: personAt(table, user_id), color: asker?.color }}
      answers={[
        { label: command.command_type === 'parley' ? 'Talk' : 'Search', onClick: () => void agree() },
        { label: 'Not now', onClick: () => void refuse() },
      ]}
      sending={sending}
      namesQuestion
    >
      {orderQuestionText(personAt(table, user_id), question, ctx)}
    </AskCard>
  );
}
