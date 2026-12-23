import { isProblem, readPastedLink } from '@bxvtt/shared/client';
import type { User } from '@bxvtt/shared/protocol';
import { useEffect, useState, type FormEvent } from 'react';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';
import {
  describeProblem,
  getApi,
  isNetworkError,
  isTransientFailure,
  SiteInfo,
  useIdentity,
  type ProblemMessage,
} from '@/app';
import { Banner, Button, Card, Field, PageLayout, Spinner, TextInput } from '@/ui';
import { useReturnHint } from './returnHint';
import { heldReturnSecret, holdReturnSecret } from './returnSecret';
import styles from './home.module.css';

/**
 * `/return`: signs this browser in with a return link, after the person says so. A link that the browser opened has its
 * secret after `#`, where no request has it. This page takes the secret out of the address at once and keeps it in memory,
 * and sends it only in the bodies of the two requests that open a link.
 */
export function ReturnPage() {
  const { pathname, search, hash, key } = useLocation();
  // A link that someone retyped can have its secret in the path or the query. It works, and leaves the address too.
  const extra = pathname.replace(/^\/return\/?/, '') + search + hash;
  const navigate = useNavigate();
  useEffect(() => {
    if (extra === '') return;
    const link = readPastedLink(extra);
    holdReturnSecret(link.kind === 'return' ? link.secret : null);
    void navigate('/return', { replace: true });
  }, [extra, navigate]);
  const secret = extra === '' ? heldReturnSecret() : null;
  return (
    <PageLayout width="narrow" footer={<SiteInfo />}>
      <div className={styles.joinWrap}>
        {extra !== '' ? <Checking /> : secret === null ? <PasteLink /> : <Open key={key} secret={secret} />}
      </div>
    </PageLayout>
  );
}

function Checking() {
  return (
    <div className={styles.joining} role="status">
      <Spinner size={32} label="" />
      <p>Checking your link</p>
    </div>
  );
}

function HomeButton({ variant }: { variant: 'primary' | 'secondary' }) {
  return (
    <Button asChild variant={variant}>
      <RouterLink to="/">Home</RouterLink>
    </Button>
  );
}

/**
 * A field for the link, for a page that has none: it was reloaded, or its address was opened by itself. After a link that
 * didn't open, the reason is over the field.
 */
function PasteLink({ problem }: { problem?: ProblemMessage }) {
  const navigate = useNavigate();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const link = readPastedLink(value);
    if (link.kind !== 'return') {
      setError(link.kind === 'empty' ? 'Paste your return link.' : "That isn't a return link.");
      return;
    }
    holdReturnSecret(link.secret);
    // The same address again is a new visit, which reads the new secret.
    void navigate('/return', { replace: true });
  };
  return (
    <Card padding="lg">
      <form className={styles.form} onSubmit={submit}>
        <h1 className={styles.formTitle}>Paste your return link</h1>
        {problem !== undefined && (
          <Banner tone="warning" title={problem.title}>
            {problem.detail}
          </Banner>
        )}
        <Field
          label="Return link"
          hint="This page doesn't keep your link after a reload."
          error={error ?? undefined}
          announceError
        >
          <TextInput
            value={value}
            autoComplete="off"
            onChange={(event) => {
              setValue(event.target.value);
              setError(null);
            }}
          />
        </Field>
        <div className={styles.formActions}>
          <HomeButton variant="secondary" />
          <Button type="submit" variant="primary">
            Open
          </Button>
        </div>
      </form>
    </Card>
  );
}

/**
 * Whether this browser's profile has something that its person would miss. A profile with a name always counts. One with no
 * name may be from a request to come back that nobody answered, and then it has nothing.
 */
async function hasSomething(user: User): Promise<boolean> {
  if (user.name !== '') return true;
  try {
    const [tables, adventures] = await Promise.all([
      getApi().listTables(),
      getApi().listPlayableAdventures(),
    ]);
    return (
      tables.items.length > 0 ||
      (tables.moved ?? []).length > 0 ||
      adventures.items.some((adventure) => adventure.source !== 'included')
    );
  } catch (error) {
    // A sign-in that the server refuses has nothing to keep. After any other failure, the page warns to be safe.
    return !useIdentity.getState().noteSignedOut(error, useIdentity.getState().token);
  }
}

/** Names the person whose link it is, and signs the browser in when they continue. */
function Open({ secret }: { secret: string }) {
  const navigate = useNavigate();
  const known = useIdentity((s) => s.status !== 'unknown');
  const [owner, setOwner] = useState<User | null>(null);
  /** The other person whose games are in this browser, when there is one. */
  const [other, setOther] = useState<User | null>(null);
  /** Whether this browser plays as the owner already. */
  const [same, setSame] = useState(false);
  const [dead, setDead] = useState<ProblemMessage | null>(null);
  /** A failure that may pass, such as a lost connection. */
  const [problem, setProblem] = useState<ProblemMessage | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!known) return;
    let cancelled = false;
    const look = async () => {
      const found = await getApi().lookupReturnLink(secret);
      const already = await isSignedInAs(found);
      const { user } = useIdentity.getState();
      const kept = user !== null && user.id !== found.id && (await hasSomething(user)) ? user : null;
      if (cancelled) return;
      if (already) {
        holdReturnSecret(null);
        useReturnHint.getState().finish(found.id);
      }
      setSame(already);
      setOther(kept);
      setOwner(found);
    };
    look().catch((error: unknown) => {
      if (cancelled) return;
      if (mayPass(error)) setProblem(describeProblem(error, { retryControl: true }));
      else setDead(describeProblem(error));
    });
    return () => {
      cancelled = true;
    };
  }, [known, secret, attempt]);

  const proceed = async () => {
    if (owner === null) return;
    setBusy(true);
    setProblem(null);
    try {
      const { token, user } = await getApi().signInWithReturnLink(secret);
      useIdentity.getState().adopt(token, user);
    } catch (error) {
      if (mayPass(error)) setProblem(describeProblem(error));
      else setDead(describeProblem(error));
      setBusy(false);
      return;
    }
    holdReturnSecret(null);
    // Whoever came with a link knows about links.
    useReturnHint.getState().finish(owner.id);
    navigate('/', { replace: true });
  };

  if (dead !== null) return <PasteLink problem={dead} />;
  if (owner === null)
    return problem === null ? (
      <Checking />
    ) : (
      <Banner
        tone="warning"
        title={problem.title}
        actions={
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setProblem(null);
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </Button>
        }
      >
        {problem.detail}
      </Banner>
    );
  if (same)
    return (
      <Card padding="lg" className={styles.form}>
        <h1 className={styles.formTitle}>
          {owner.name === ''
            ? 'Your games are already in this browser.'
            : `You already play as ${owner.name} in this browser.`}
        </h1>
        <HomeButton variant="primary" />
      </Card>
    );
  return (
    <Card padding="lg" className={styles.form}>
      <h1 className={styles.formTitle}>
        {owner.name === '' ? 'Play your games in this browser?' : `Play as ${owner.name} in this browser?`}
      </h1>
      {other !== null && (
        <p className={styles.cardLead}>
          {other.name === ''
            ? "Someone else's games are in this browser. They stay, and that person needs a return link to get back to them here."
            : `This browser is playing as ${other.name}. ${other.name}'s games stay, and ${other.name} needs a return link to get back to them here.`}
        </p>
      )}
      {problem !== null && (
        <Banner tone="warning" title={problem.title}>
          {problem.detail}
        </Banner>
      )}
      <Button variant="primary" loading={busy} block onClick={() => void proceed()}>
        {owner.name === '' ? 'Continue' : `Continue as ${owner.name}`}
      </Button>
    </Card>
  );
}

/** Whether a failure may pass if the person tries again now. The server's own limits have sentences that say how long. */
function mayPass(error: unknown): boolean {
  return isNetworkError(error) || (isTransientFailure(error) && !isProblem(error, 'rate_limited'));
}

/** Whether this browser is signed in as a person already, so that it doesn't use up one more of their sign-ins. */
async function isSignedInAs(owner: User): Promise<boolean> {
  const { user, token, noteSignedOut } = useIdentity.getState();
  if (user?.id !== owner.id) return false;
  try {
    await getApi().me();
    return true;
  } catch (error) {
    if (noteSignedOut(error, token)) return false;
    throw error;
  }
}
