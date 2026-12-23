import { isProblem } from '@bxvtt/shared/client';
import { useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useNavigate, useParams } from 'react-router-dom';
import type { RejoinLookup } from '@bxvtt/shared/protocol';
import { describeProblem, getApi, SiteInfo, useIdentity, type ProblemMessage } from '@/app';
import { Banner, Button, Card, PageLayout, Spinner } from '@/ui';
import { InvitedGame } from './InvitedGame';
import { NameForm } from './NameForm';
import { ProfileMenu } from './ProfileMenu';
import { Rejoin } from './Rejoin';
import styles from './home.module.css';

/** What the server says that an invite code is for, or why it doesn't say. */
type Found = { code: string } & (
  | { lookup: RejoinLookup }
  /** `retry` is whether the page can ask again. A code that matches nothing never will. */
  | { problem: ProblemMessage; retry: boolean }
);

/** `/join/:code`: what the invite link is for, and the way in. */
export function JoinPage() {
  const { code = '' } = useParams();
  const known = useIdentity((s) => s.status !== 'unknown');
  const [found, setFound] = useState<Found | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!known) return;
    let cancelled = false;
    getApi()
      .lookupRejoin(code)
      .then(
        (lookup) => !cancelled && setFound({ code, lookup }),
        // Without an answer, the page can't tell a friend's game from a table with a referee, so it offers neither.
        (error: unknown) => {
          if (cancelled) return;
          const retry = !isProblem(error, 'invite_invalid');
          setFound({ code, problem: describeProblem(error, { retryControl: retry }), retry });
        },
      );
    return () => {
      cancelled = true;
    };
  }, [known, code, attempt]);

  const answer = found?.code === code ? found : null;
  const game = answer !== null && 'lookup' in answer ? answer.lookup.game : undefined;
  return (
    <PageLayout
      width={game === undefined ? 'narrow' : 'default'}
      headerActions={<ProfileMenu />}
      footer={<SiteInfo />}
    >
      <div className={styles.joinWrap}>
        {answer === null ? (
          <div className={styles.joining}>
            <Spinner size={32} label="Loading" />
          </div>
        ) : 'problem' in answer ? (
          <JoinProblem
            problem={answer.problem}
            onRetry={
              answer.retry
                ? () => {
                    setFound(null);
                    setAttempt((n) => n + 1);
                  }
                : undefined
            }
          />
        ) : game !== undefined ? (
          <InvitedGame key={code} code={code} lookup={answer.lookup} game={game} />
        ) : (
          <InvitedTable key={code} code={code} lookup={answer.lookup} />
        )}
      </div>
    </PageLayout>
  );
}

function JoinProblem({ problem, onRetry }: { problem: ProblemMessage; onRetry?: () => void }) {
  return (
    <Banner
      tone="warning"
      title={problem.title}
      actions={
        <>
          {onRetry && (
            <Button size="sm" variant="secondary" onClick={onRetry}>
              Try again
            </Button>
          )}
          <Button asChild size="sm" variant="secondary">
            <RouterLink to="/">Home</RouterLink>
          </Button>
        </>
      }
    >
      {problem.detail}
    </Banner>
  );
}

/**
 * The invite to a table with a referee. It joins the table and opens it. A visitor without a name picks one first, or, when
 * the table has members who are offline, can come back in as the member they were.
 */
function InvitedTable({ code, lookup }: { code: string; lookup: RejoinLookup }) {
  const navigate = useNavigate();
  const status = useIdentity((s) => s.status);
  const token = useIdentity((s) => s.token);
  // The people at the table see the name, so a person who has played alone without one picks it before they join.
  const named = useIdentity((s) => s.user !== null && s.user.name !== '');
  const [problem, setProblem] = useState<ProblemMessage | null>(null);
  const attempted = useRef<string | null>(null);
  const [rejoining, setRejoining] = useState(false);
  // A visitor with no name may be a returning player whose browser lost its sign-in.
  const returning = lookup.members.length > 0;

  useEffect(() => {
    if (status !== 'ready' || token === null || !named) return;
    const key = `${token}:${code}`;
    if (attempted.current === key) return;
    attempted.current = key;
    getApi()
      .joinTable(code)
      .then(
        (table) => navigate(`/tables/${table.id}`, { replace: true }),
        (error: unknown) => {
          // When the sign-in has ended, the name form says why, and offers to come back in here.
          if (!useIdentity.getState().noteSignedOut(error, token)) setProblem(describeProblem(error));
        },
      );
  }, [status, token, named, code, navigate]);

  return (
    <>
      {(status === 'anonymous' || (status === 'ready' && !named)) && !rejoining && (
        <Card padding="lg">
          <NameForm
            title={status === 'anonymous' && returning ? "I'm new here" : "You're invited to a table"}
            submitLabel="Join table"
          />
        </Card>
      )}
      {status === 'anonymous' && returning && (
        <Rejoin inviteCode={code} members={lookup.members} onActiveChange={setRejoining} />
      )}
      {status === 'ready' && named && problem === null && (
        <div className={styles.joining} role="status">
          <Spinner size={32} label="" />
          <p>Joining</p>
        </div>
      )}
      {problem !== null && <JoinProblem problem={problem} />}
    </>
  );
}
