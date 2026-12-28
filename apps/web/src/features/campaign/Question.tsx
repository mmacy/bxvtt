import type { CampaignLoss, CampaignQuestion, CampaignState, QuestionAnswer } from '@bxvtt/shared/protocol';
import { joinList } from '@bxvtt/shared/text';
import { createContext, useContext, useState } from 'react';
import {
  QUESTION_KEY,
  describeProblem,
  formatShortcut,
  underTitle,
  useFocusAfterAnswer,
  useTableStoreApi,
} from '@/app';
import { AskCard, Button, toast } from '@/ui';
import { blocked, lossLine } from './choices';
import { useCampaign, useCampaignOrder } from './useCampaign';
import styles from './campaign.module.css';

export function Lines({ by, losses }: { by?: string | null; losses: CampaignLoss[] }) {
  return (
    <span className={styles.lines}>
      {by && <span>Added by {by}</span>}
      {losses.map((loss, index) => (
        <span key={index}>{lossLine(loss)}</span>
      ))}
    </span>
  );
}

export const Changed = createContext(false);

export function GoingOnQuestion() {
  const state = useCampaign();
  const changed = useContext(Changed);
  const question = state?.question;
  if (!state || question?.kind !== 'go_on') return null;
  return <Question key={question.id} state={state} question={question} changed={changed} />;
}

function Question({
  state,
  question,
  changed,
}: {
  state: CampaignState;
  question: CampaignQuestion;
  changed: boolean;
}) {
  const { ask, answer } = useCampaignOrder(state);
  const [sending, setSending] = useState<0 | 1 | null>(null);
  const [problem, setProblem] = useState('');
  const noteAnswer = useFocusAfterAnswer();
  const store = useTableStoreApi();
  const { id, version, confirmed, adventure, waiting, title, added_by, losses } = question;
  const mine = confirmed !== undefined;
  const send = async (index: 0 | 1, choice: QuestionAnswer['answer']) => {
    noteAnswer();
    setProblem('');
    setSending(index);
    try {
      if (adventure && choice === 'agree') await ask(adventure, version);
      else await answer(id, version, choice);
    } catch (error) {
      const text = underTitle(describeProblem(error));
      if (store.getState().table?.campaign?.question?.id === id) setProblem(text);
      else toast.error(text, { id: 'campaign-question' });
    } finally {
      setSending(null);
    }
  };
  const shortcut = formatShortcut(QUESTION_KEY);
  const cancel = { label: 'Cancel', onClick: () => void send(0, 'withdraw') };
  const prompt = `Go on to ${title}?`;
  const credit = mine ? 'The question changed after you asked.' : `Asked by ${question.asker}`;
  const reason = blocked(
    state,
    false,
    null,
    state.adventures.find((a) => a.listing.id === adventure),
  );
  const waitingForOthers = confirmed || question.agreed;
  const details = (
    <span className={styles.lines}>
      {!mine && changed && <span>The question changed after you answered.</span>}
      <Lines by={added_by} losses={losses} />
    </span>
  );
  return (
    <div className={styles.question}>
      {waitingForOthers ? (
        <AskCard announce="status" answers={mine ? [cancel] : []} shortcut={shortcut} sending={sending}>
          {`Waiting for ${joinList(waiting)} to agree.`}
        </AskCard>
      ) : (
        <AskCard
          shortcut={shortcut}
          sending={sending}
          detail={details}
          answers={
            mine && reason
              ? []
              : [
                  { label: 'Go on', onClick: () => void send(0, 'agree') },
                  { label: 'Cancel', onClick: () => void send(1, mine ? 'withdraw' : 'refuse') },
                ]
          }
        >
          <span className={styles.lines}>
            <span className={styles.by}>{credit}</span>
            <span>{prompt}</span>
          </span>
        </AskCard>
      )}
      {mine && !waitingForOthers && reason && (
        <div data-ask-answers="" className={styles.links}>
          <Button size="sm" disabled disabledReason={reason}>
            Go on
          </Button>
          <Button size="sm" loading={sending === 0} onClick={cancel.onClick}>
            Cancel
          </Button>
        </div>
      )}
      {problem && (
        <p role="alert" className={styles.problem}>
          {problem}
        </p>
      )}
    </div>
  );
}
