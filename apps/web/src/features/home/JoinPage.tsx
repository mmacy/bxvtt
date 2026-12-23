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

/** What the server says that an invite code is for. `lookup` is `null` when it didn't answer. */
interface Found {
  code: string;
  lookup: RejoinLookup | null;
  /** Why the code leads nowhere, or `null`. */
  problem: ProblemMessage | null;
}

/** `/join/:code`: what the invite link is for, and the way in. */
export function JoinPage() {
  const { code = '' } = useParams();
  const known = useIdentity((s) => s.status !== 'unknown');
  const [found, setFound] = useState<Found | null>(null);
  useEffect(() => {
    if (!known) return;
    let cancelled = false;
    getApi()
      .lookupRejoin(code)
      .then(
        (lookup) => !cancelled && setFound({ code, lookup, problem: null }),
        // After any other failure, the page offers to join, and joining says what is wrong.
        (error: unknown) =>
          !cancelled &&
          setFound({
            code,
            lookup: null,
            problem: isProblem(error, 'invite_invalid') ? describeProblem(error) : null,
          }),
      );
    return () => {
      cancelled = true;
    };
  }, [known, code]);

  const answer = found?.code === code ? found : null;
  const game = answer?.lookup?.game;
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
        ) : answer.problem !== null ? (
          <JoinProblem problem={answer.problem} />
        ) : answer.lookup !== null && game !== undefined ? (
          <InvitedGame key={code} code={code} lookup={answer.lookup} game={game} />
        ) : (
          <InvitedTable key={code} code={code} lookup={answer.lookup} />
        )}
      </div>
    </PageLayout>
  );
}

function JoinProblem({ problem }: { problem: ProblemMessage }) {
  return (
    <Banner
      tone="warning"
      title={problem.title}
      actions={
        <Button asChild size="sm" variant="secondary">
          <RouterLink to="/">Home</RouterLink>
        </Button>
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
function InvitedTable({ code, lookup }: { code: string; lookup: RejoinLookup | null }) {
  const navigate = useNavigate();
  const status = useIdentity((s) => s.status);
  const token = useIdentity((s) => s.token);
  // The people at the table see the name, so a person who has played alone without one picks it before they join.
  const named = useIdentity((s) => s.user !== null && s.user.name !== '');
  const [problem, setProblem] = useState<ProblemMessage | null>(null);
  const attempted = useRef<string | null>(null);
  const [rejoining, setRejoining] = useState(false);
  // A visitor with no name may be a returning player whose browser lost its sign-in.
  const returning = lookup !== null && lookup.members.length > 0;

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
            description="Choose a display name to join the table."
            submitLabel="Join table"
            onInvitePage
          />
        </Card>
      )}
      {status === 'anonymous' && returning && (
        <Rejoin inviteCode={code} members={lookup.members} onActiveChange={setRejoining} />
      )}
      {status === 'anonymous' && (
        <p className={styles.aboutNote}>
          bxvtt is a virtual tabletop for the 1981 B/X rules. Your referee runs the adventure while you play
          your characters in this browser, with no account required.
        </p>
      )}
      {status === 'ready' && named && problem === null && (
        <div className={styles.joining} role="status">
          <Spinner size={32} label="" />
          <p>Joining table</p>
        </div>
      )}
      {problem !== null && <JoinProblem problem={problem} />}
    </>
  );
}
