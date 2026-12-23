import { isProblem } from '@bxvtt/shared/client';
import type { RejoinCancelReason, RejoinCandidate, RejoinTicket } from '@bxvtt/shared/protocol';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  cancelRejoin,
  cancelRejoinOnLeave,
  describeProblem,
  getApi,
  isTransientFailure,
  OPENS_GAME,
  useCameBack,
  useIdentity,
} from '@/app';
import { Avatar, Banner, Button, Card, Spinner } from '@/ui';
import { GAME_WORDS, TABLE_WORDS, type RejoinText, type RejoinWords } from './rejoinWords';
import styles from './home.module.css';

/**
 * How often the page asks whether a referee has answered, in milliseconds. Each poll also tells the server the
 * visitor is still here: it ends a request nobody polls for 20 seconds. The server allows 120 polls a minute.
 */
export const REJOIN_POLL_MS = 3000;
/** The longest pause between polls after failures, in milliseconds. It stays under the server's 20 seconds. */
export const REJOIN_MAX_BACKOFF_MS = 10_000;
/** How many polls in a row must fail before the page says the connection hiccuped. */
export const REJOIN_HICCUP_AFTER = 3;
/** How long after the request's end the page keeps trying through failures, in milliseconds, for clock drift. */
const EXPIRY_GRACE_MS = 30_000;

type Step =
  | { kind: 'choose' }
  | { kind: 'asking'; member: RejoinCandidate }
  | { kind: 'waiting'; member: RejoinCandidate; ticket: RejoinTicket }
  | { kind: 'stopping'; member: RejoinCandidate }
  | ({ kind: 'ended' } & RejoinText);

function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** Why a request ended, in words for the visitor, with what to do next. */
function endedText(
  words: RejoinWords,
  status: string,
  name: string,
  reason?: RejoinCancelReason | null,
): RejoinText {
  switch (status) {
    case 'declined':
      return words.declined(name);
    case 'expired':
      return words.expired;
    case 'cancelled':
      return words.cancelled(reason, name);
    default:
      return words.used;
  }
}

/** How long without a successful poll before a `cancelled` answer most likely means the server gave up on the page. */
const AWAY_AFTER_MS = 18_000;

export interface RejoinProps {
  /** The invite code from the link. */
  inviteCode: string;
  /** The members who are offline now, from `lookupRejoin`. The component reads them again when a request ends. */
  members: RejoinCandidate[];
  /**
   * Whether the invite is to a game with no referee. A friend answers there, and the visitor gets the member's place on a
   * profile of their own. The page then shows this inside its card, and the list opens from a button.
   */
  game?: boolean;
  /** Called when the visitor starts or stops a request, so the page can hide the "new here" path meanwhile. */
  onActiveChange?: (active: boolean) => void;
}

/**
 * "I've played at this table before", or "I'm already in" for a game with no referee: a returning player picks the
 * member they were, waits while a referee or a friend lets them in, and lands on the table as that member. The
 * table's address changes when the host starts a new tunnel,
 * and the browser keeps a sign-in for one address, so a returning player arrives as a stranger.
 *
 * A request ends on the server whenever the page stops waiting: "Stop waiting" cancels it, and so do leaving the
 * page and closing the tab, so the referee never lets in somebody who has gone.
 */
export function Rejoin({ inviteCode, members, game = false, onActiveChange }: RejoinProps) {
  const words = game ? GAME_WORDS : TABLE_WORDS;
  const navigate = useNavigate();
  const adopt = useIdentity((s) => s.adopt);
  const [step, setStep] = useState<Step>({ kind: 'choose' });
  const [open, setOpen] = useState(!game);
  const [hiccup, setHiccup] = useState(false);
  // The members to offer. A request that ends reads them again, so a member who left drops off the list.
  const [candidates, setCandidates] = useState(members);
  const ended = step.kind === 'ended';
  useEffect(() => {
    if (!ended) return;
    let cancelled = false;
    getApi()
      .lookupRejoin(inviteCode)
      .then(
        (found) => !cancelled && setCandidates(found.members),
        // Removing a member gives the table a new invite code, so this one matches nothing now.
        (error: unknown) => !cancelled && isProblem(error, 'invite_invalid') && setCandidates([]),
      );
    return () => {
      cancelled = true;
    };
  }, [ended, inviteCode]);
  // The request that waits on the server now, for the page to cancel when it stops waiting.
  const live = useRef<RejoinTicket | null>(null);
  // Counts the visitor's asks, so an answer that arrives after "Stop waiting" is cancelled instead of shown.
  const attempt = useRef(0);
  const activeRef = useRef(onActiveChange);
  useEffect(() => {
    activeRef.current = onActiveChange;
  });
  const active = step.kind === 'asking' || step.kind === 'waiting' || step.kind === 'stopping';
  useEffect(() => {
    activeRef.current?.(active);
  }, [active]);

  // Leaving the page cancels the request. A page the browser kept and shows again starts over.
  useEffect(() => {
    let leftWhileWaiting = false;
    const onHide = () => {
      const ticket = live.current;
      if (ticket === null) return;
      live.current = null;
      leftWhileWaiting = true;
      cancelRejoinOnLeave(ticket.request_id, ticket.secret);
    };
    const onShow = (event: PageTransitionEvent) => {
      if (!event.persisted || !leftWhileWaiting) return;
      leftWhileWaiting = false;
      attempt.current += 1;
      setStep({ kind: 'ended', ...words.left });
    };
    window.addEventListener('pagehide', onHide);
    window.addEventListener('pageshow', onShow);
    return () => {
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('pageshow', onShow);
      attempt.current += 1;
      const ticket = live.current;
      live.current = null;
      if (ticket !== null) void cancelRejoin(ticket.request_id, ticket.secret).catch(() => undefined);
    };
  }, [words]);

  // Poll while someone decides. A failure that may pass (a dropped connection, a restarting server) keeps the
  // page waiting and asks again after a longer pause. Only the server's answer or the request's end stops it.
  const waitingTicket = step.kind === 'waiting' ? step.ticket : null;
  const waitingMember = step.kind === 'waiting' ? step.member : null;
  useEffect(() => {
    if (waitingTicket === null || waitingMember === null) return;
    const ticket = waitingTicket;
    const expiresAt = Date.parse(ticket.expires_at);
    let stopped = false;
    let failures = 0;
    let lastContact = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = (next: Step) => {
      live.current = null;
      setStep(next);
    };
    const poll = async () => {
      try {
        const status = await getApi().rejoinStatus(ticket.request_id, ticket.secret);
        if (stopped) return;
        const away = Date.now() - lastContact > AWAY_AFTER_MS;
        lastContact = Date.now();
        failures = 0;
        setHiccup(false);
        // In a game with no referee, the place is on the profile that this browser asked with, so there's no new token.
        const token = status.token ?? (game ? useIdentity.getState().token : null);
        if (status.status === 'approved' && token !== null && status.user !== null) {
          live.current = null;
          adopt(token, status.user);
          if (game) useCameBack.getState().note(status.table_id);
          navigate(`/tables/${status.table_id}`, { replace: true, ...(game ? { state: OPENS_GAME } : {}) });
          return;
        }
        if (status.status === 'pending') {
          timer = setTimeout(() => void poll(), REJOIN_POLL_MS);
          return;
        }
        if (status.status === 'cancelled' && away) end({ kind: 'ended', ...words.asleep });
        else
          end({
            kind: 'ended',
            ...endedText(words, status.status, waitingMember.name, status.cancel_reason),
          });
      } catch (error) {
        if (stopped) return;
        if (!isTransientFailure(error)) {
          const message = describeProblem(error);
          end({ kind: 'ended', title: message.title, detail: message.detail });
          return;
        }
        if (Date.now() > expiresAt + EXPIRY_GRACE_MS) {
          end({ kind: 'ended', ...endedText(words, 'expired', waitingMember.name) });
          return;
        }
        failures += 1;
        if (failures >= REJOIN_HICCUP_AFTER) setHiccup(true);
        timer = setTimeout(
          () => void poll(),
          Math.min(REJOIN_POLL_MS * 2 ** failures, REJOIN_MAX_BACKOFF_MS),
        );
      }
    };
    timer = setTimeout(() => void poll(), REJOIN_POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [waitingTicket, waitingMember, adopt, navigate, game, words]);

  const ask = async (member: RejoinCandidate) => {
    attempt.current += 1;
    const mine = attempt.current;
    setStep({ kind: 'asking', member });
    const { token } = useIdentity.getState();
    try {
      const ticket = await getApi().requestRejoin(inviteCode, member.user_id);
      // The server makes a profile for a visitor who has none, and returns its token only here.
      if (ticket.token !== undefined && ticket.user !== undefined) adopt(ticket.token, ticket.user);
      if (attempt.current !== mine) {
        // The visitor stopped waiting, or left, before the server answered.
        void cancelRejoin(ticket.request_id, ticket.secret).catch(() => undefined);
        return;
      }
      live.current = ticket;
      setHiccup(false);
      setStep({ kind: 'waiting', member, ticket });
    } catch (error) {
      // The next request goes without the sign-in that the server refused.
      if (game) useIdentity.getState().noteSignedOut(error, token);
      if (attempt.current !== mine) return;
      const message = describeProblem(error);
      setStep({ kind: 'ended', title: message.title, detail: message.detail });
    }
  };

  // "Stop waiting" ends the request on the server first, so the prompt at the table drops it, and then resets.
  const stop = async (member: RejoinCandidate) => {
    attempt.current += 1;
    const ticket = live.current;
    live.current = null;
    if (ticket !== null) {
      setStep({ kind: 'stopping', member });
      // A request the server can't cancel has ended already, or ends when nobody polls it.
      await cancelRejoin(ticket.request_id, ticket.secret).catch(() => undefined);
    }
    setStep({ kind: 'choose' });
  };

  if (step.kind === 'waiting' || step.kind === 'asking' || step.kind === 'stopping') {
    const ticket = step.kind === 'waiting' ? step.ticket : null;
    const { member } = step;
    return (
      <Frame card={!game}>
        <section className={styles.rejoin} aria-labelledby="rejoin-waiting" aria-live="polite">
          <h2 id="rejoin-waiting" className={styles.cardTitle}>
            {words.waiting(member.name)}
          </h2>
          <div className={styles.rejoinWait}>
            <Spinner size={20} label="" />
            <p className={styles.cardLead}>
              {step.kind === 'stopping'
                ? words.stopping
                : ticket === null
                  ? words.asking
                  : ticket.approvers_online > 0
                    ? words.someone
                    : words.nobody}
            </p>
          </div>
          {ticket !== null && hiccup && (
            <p className={styles.rejoinNote}>
              Connection interrupted. Retrying automatically while you wait.
            </p>
          )}
          {ticket !== null && (
            <p className={styles.rejoinNote}>{words.until(clockTime(ticket.expires_at))}</p>
          )}
          <Button
            variant="ghost"
            className={game ? styles.rejoinCancel : undefined}
            loading={step.kind === 'stopping'}
            onClick={() => void stop(member)}
          >
            {words.stop}
          </Button>
        </section>
      </Frame>
    );
  }

  const banner = step.kind === 'ended' && (
    <Banner tone="warning" title={step.title}>
      {step.detail}
    </Banner>
  );
  const list = candidates.length > 0 && (
    <ul className={styles.rejoinList} aria-label={words.list}>
      {candidates.map((member) => (
        <li key={member.user_id}>
          <Button variant="secondary" block onClick={() => void ask(member)}>
            <span className={styles.rejoinMember}>
              <Avatar name={member.name} color={member.color} size="xs" decorative />
              {game ? (
                `${words.as} ${member.name}`
              ) : (
                <>
                  <span className="visually-hidden">{words.as}</span> {member.name}
                </>
              )}
            </span>
          </Button>
        </li>
      ))}
    </ul>
  );
  if (game) {
    return (
      <div className={styles.rejoin}>
        {banner}
        {candidates.length > 0 && (
          <Button
            variant="ghost"
            className={styles.rejoinOpen}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {words.title}
          </Button>
        )}
        {open && candidates.length > 0 && (
          <>
            <p className={styles.rejoinLead}>{words.lead}</p>
            {list}
          </>
        )}
      </div>
    );
  }
  return (
    <Card padding="lg">
      <section className={styles.rejoin} aria-labelledby="rejoin-title">
        <h2 id="rejoin-title" className={styles.cardTitle}>
          {words.title}
        </h2>
        <p className={styles.cardLead}>{words.lead}</p>
        {banner}
        {list}
      </section>
    </Card>
  );
}

/** The card around the wait, for a page that has no card of its own. */
function Frame({ card, children }: { card: boolean; children: ReactNode }) {
  return card ? <Card padding="lg">{children}</Card> : children;
}
