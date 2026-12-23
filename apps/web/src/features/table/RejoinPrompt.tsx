import type { RejoinRequestSummary } from '@bxvtt/shared/protocol';
import { useState } from 'react';
import { useCameBack, useDecideRejoin, useRejoinRequests, useTableDetail, useTableUser } from '@/app';
import { AskCard, Banner, Button } from '@/ui';
import own from './RejoinPrompt.module.css';
import styles from './table.module.css';

function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/**
 * What the table says about people who come back in from another browser: the requests that this person may answer, and, in
 * a game with no referee, the news for a friend who was just let in. The lobby and the play screen render it.
 */
export function RejoinPrompt() {
  const game = useTableDetail()?.kind === 'no_referee';
  return game ? <ComeBack /> : <RefereePrompt />;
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
          You&apos;re back in this game. Your other games and characters are in your other browser, and a
          return link from there brings them here.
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
        detail={
          self
            ? 'Someone else has to answer, because the request is to come back as you.'
            : `Let them in only if you've heard from ${name} that it's really them.`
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
          more === 0
            ? undefined
            : more === 1
              ? '1 more person is asking to come back.'
              : `${more} more people are asking to come back.`
        }
      >
        {`Someone wants to come back as ${name} from another browser.`}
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
  const until = clockTime(first.expires_at);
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
        {self
          ? `You can't approve your own rejoin request, so another referee must approve it. This request expires at ${until}.`
          : `Approve this rejoin request only if you confirm by voice or chat that it's really ${first.name}. This request expires at ${until}.`}
        {others.length > 0 && (
          <span className={styles.rejoinMore}>
            {others.length === 1
              ? ' 1 more rejoin request is waiting.'
              : ` ${others.length} more rejoin requests are waiting.`}
          </span>
        )}
      </Banner>
    </section>
  );
}
