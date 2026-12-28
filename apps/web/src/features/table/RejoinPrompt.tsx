import type { RejoinRequestSummary } from '@bxvtt/shared/protocol';
import { possessive } from '@bxvtt/shared/text';
import { useState } from 'react';
import {
  QUESTION_KEY,
  formatShortcut,
  useCameBack,
  useDecideRejoin,
  useOrderQuestions,
  useRejoinRequests,
  useShortcut,
  useTableDetail,
  useTableUser,
} from '@/app';
import { AskCard, Banner, Button, useDialogOpen } from '@/ui';
import { GoingOnQuestion } from '@/features/campaign/Question';
import { OrderCard } from '@/features/friends';
import { RestoreCard, useRestoreCard } from '@/features/saves';
import own from './RejoinPrompt.module.css';
import styles from './table.module.css';

/**
 * What the table says about people who come back in from another browser: the requests that this person may answer, and, in
 * a game with no referee, the news for a friend who was just let in. In such a game it also asks about restoring a save and
 * about an order that a friend wants. One question shows at a time. The lobby, the play screen, and the screen for a game
 * that can't be loaded render it.
 */
export function RejoinPrompt() {
  const game = useTableDetail()?.kind === 'no_referee';
  return game ? <Questions /> : <RefereePrompt />;
}

/** Whether {@link RejoinPrompt} shows a card over the stage of a game with no referee. */
export function useQuestionShown(): boolean {
  const table = useTableDetail();
  const card = useRestoreCard();
  const requests = useRejoinRequests();
  const back = useCameBack((s) => s.tableId !== null && s.tableId === table?.id);
  const { toAnswer } = useOrderQuestions();
  return (
    table?.kind === 'no_referee' &&
    (table.campaign?.question != null || card !== null || requests.length > 0 || back || toAnswer !== null)
  );
}

/**
 * One question at a time. The one about a save goes first while it waits for this person's answer. A friend who wants to come
 * back goes before a wait for the others' answers, so nobody waits at the door for as long as that takes. A friend who wants
 * one of this person's characters to talk or search comes between those two.
 */
function Questions() {
  const table = useTableDetail();
  const goingOn = table?.campaign?.question?.kind === 'go_on';
  const card = useRestoreCard();
  const requests = useRejoinRequests();
  const { toAnswer } = useOrderQuestions();
  const dialogOpen = useDialogOpen();
  useShortcut({
    id: 'question.focus',
    keys: QUESTION_KEY,
    label: 'Go to the question',
    unlisted: true,
    // Some keyboards have another letter where Q is, and the key matches either, so it's here only with a question.
    enabled: goingOn || card !== null || requests.length > 0 || toAnswer !== null,
    // A dialog keeps the focus until it closes.
    run: () => {
      if (!dialogOpen) document.querySelector<HTMLElement>('[data-ask-answers] button')?.focus();
    },
  });
  if (goingOn && table?.phase !== 'finished') return <GoingOnQuestion />;
  if (card?.asks !== true && requests.length > 0) return <ComeBack />;
  if (card?.asks !== true && toAnswer !== null)
    return (
      <div className={own.comeBack}>
        <OrderCard key={toAnswer.id} question={toAnswer} />
      </div>
    );
  if (card === null) return <ComeBack />;
  return (
    <div className={own.comeBack}>
      <RestoreCard key={card.question.id} question={card.question} />
    </div>
  );
}

/** The question that everyone present in a game with no referee sees, and the banner of a friend who came back. */
function ComeBack() {
  const requests = useRejoinRequests();
  const tableId = useTableDetail()?.id;
  const cameBack = useCameBack((s) => s.tableId !== null && s.tableId === tableId);
  const [first, ...others] = requests;
  if (first === undefined && !cameBack) return null;
  return (
    <div className={own.comeBack}>
      {cameBack && (
        <Banner tone="info" onDismiss={() => useCameBack.getState().note(null)}>
          Your other games and characters are in your other browser. A return link from there brings them
          here.
        </Banner>
      )}
      {first !== undefined && <ComeBackCard key={first.id} request={first} more={others.length} />}
    </div>
  );
}

/** The oldest request to come back. The first answer from anyone present decides, so the card favors neither. */
function ComeBackCard({ request, more }: { request: RejoinRequestSummary; more: number }) {
  const me = useTableUser();
  const { approve, decline } = useDecideRejoin();
  const [sending, setSending] = useState<0 | 1 | null>(null);
  const { id, name } = request;
  const self = request.user_id === me?.id;
  const answer = async (which: 0 | 1) => {
    setSending(which);
    await (which === 0 ? approve(id) : decline(id));
    setSending(null);
  };
  return (
    <section aria-label="People asking to come back">
      <AskCard
        icon="users"
        shortcut={formatShortcut(QUESTION_KEY)}
        detail={
          self ? 'Someone else has to answer.' : `They take over ${possessive(name)} place in this game.`
        }
        answers={
          self
            ? []
            : [
                { label: `Let ${name} in`, onClick: () => void answer(0) },
                { label: 'Decline', onClick: () => void answer(1) },
              ]
        }
        sending={sending}
        progress={
          more === 0 ? undefined : more === 1 ? '1 more person is asking.' : `${more} more people are asking.`
        }
      >
        {`Someone wants to come back as ${self ? 'you' : name}.`}
      </AskCard>
    </section>
  );
}

/**
 * The referee's prompt when a player asks to come back in as the member they were, because the table's address
 * changed and their browser lost its sign-in. It stays until a referee answers or the request ends, shows the
 * oldest request first with a count of the others, and reminds the referee to let in only someone they recognize.
 * A referee can't answer a request to come back in as themselves, so that case says why and offers no buttons.
 * A player never sees it, because the server sends requests to referees alone.
 */
function RefereePrompt() {
  const requests = useRejoinRequests();
  const me = useTableUser();
  const { approve, decline, pending } = useDecideRejoin();
  const [first, ...others] = requests;
  if (first === undefined) return null;
  const self = first.user_id === me?.id;
  return (
    <section className={styles.rejoin} aria-label="Rejoin requests">
      <Banner
        tone="info"
        icon="users"
        title={self ? 'Someone asked to rejoin as you' : `Someone asked to rejoin as ${first.name}`}
        actions={
          self ? undefined : (
            <>
              <Button size="sm" variant="primary" loading={pending} onClick={() => void approve(first.id)}>
                Approve
              </Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => void decline(first.id)}>
                Decline
              </Button>
            </>
          )
        }
      >
        {self ? 'Another referee has to answer.' : `Approve only if ${first.name} has told you it's them.`}
        {others.length > 0 && (
          <span className={styles.rejoinMore}>
            {others.length === 1
              ? ' 1 more request is waiting.'
              : ` ${others.length} more requests are waiting.`}
          </span>
        )}
      </Banner>
    </section>
  );
}
