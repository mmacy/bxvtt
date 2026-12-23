import type { RestoreQuestion } from '@bxvtt/shared/protocol';
import { joinList } from '@bxvtt/shared/text';
import { useEffect, useRef, useState } from 'react';
import {
  describeProblem,
  gameCantLoad,
  getApi,
  personAt,
  reportError,
  useRestoreQuestion,
  useTableDetail,
  useTableId,
  useTableUser,
} from '@/app';
import { AskCard, toast, type AskAnswer } from '@/ui';
import { clockInSentence, hasTimeOfDay, saveTitle } from './words';

type Answer = 'agree' | 'refuse' | 'withdraw';

/**
 * The open question about restoring a save, when it is this person's to answer or to take back, or when they have agreed.
 * Anyone else, such as a person who stepped away, has no say and sees nothing.
 *
 * @returns The question and whether it waits for this person's answer, or `null`.
 */
export function useRestoreCard(): { question: RestoreQuestion; asks: boolean } | null {
  const question = useRestoreQuestion();
  const me = useTableUser()?.id ?? null;
  if (question === null || me === null) return null;
  // Once nobody is left to answer, the server restores the save.
  if (question.waiting.length === 0) return null;
  const asks = question.waiting.includes(me);
  return asks || question.user_id === me || question.agreed.includes(me) ? { question, asks } : null;
}

/** The card over the stage for a question about restoring a save. Play goes on around it. */
export function RestoreCard({ question }: { question: RestoreQuestion }) {
  const tableId = useTableId();
  const table = useTableDetail();
  const me = useTableUser()?.id ?? null;
  const [sending, setSending] = useState<0 | 1 | null>(null);
  // The card goes with its buttons once the question ends, so the keyboard goes on from the page.
  const answered = useRef(false);
  useEffect(
    () => () => {
      if (!answered.current) return;
      window.requestAnimationFrame(() => {
        if (document.activeElement === document.body) document.querySelector<HTMLElement>('main')?.focus();
      });
    },
    [],
  );
  if (table === null) return null;
  const { save, waiting } = question;
  const asker = table.members.find((member) => member.user_id === question.user_id);

  const send = async (which: 0 | 1, answer: Answer) => {
    answered.current = true;
    setSending(which);
    try {
      await getApi().answerRestore(tableId, question.id, answer);
    } catch (error) {
      const problem = describeProblem(error);
      // A person who stepped away reads the server's sentence, which needs no title.
      if (problem.code === 'forbidden') toast.error(problem.detail);
      else reportError(error);
    } finally {
      setSending(null);
    }
  };

  const people = waiting.map((id) => {
    const person = table.members.find((member) => member.user_id === id);
    return { id, name: personAt(table, id), color: person?.color };
  });
  const wait = `Waiting for ${joinList(people.map((person) => person.name))} to agree.`;

  if (question.user_id === me) {
    return (
      <AskCard
        icon="undo"
        announce="status"
        answers={[{ label: 'Cancel', onClick: () => void send(0, 'withdraw') }]}
        sending={sending}
      >
        {wait}
      </AskCard>
    );
  }
  const asked = me !== null && waiting.includes(me);
  const answers: [AskAnswer, AskAnswer] = [
    { label: 'Agree', onClick: () => void send(0, 'agree') },
    { label: gameCantLoad(table) ? 'Decline' : 'Keep playing', onClick: () => void send(1, 'refuse') },
  ];
  return (
    <AskCard
      asker={{ name: personAt(table, question.user_id), color: asker?.color }}
      answers={asked ? answers : []}
      sending={sending}
      progress={asked ? undefined : wait}
      people={asked ? [] : people}
    >
      {`${personAt(table, question.user_id)} wants to restore “${saveTitle(save)}”, saved ${
        hasTimeOfDay(save) ? 'at ' : ''
      }${clockInSentence(save)}.`}
    </AskCard>
  );
}
