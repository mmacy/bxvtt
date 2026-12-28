import type { InvitedGame as Invited, RejoinLookup } from '@bxvtt/shared/protocol';
import { LIMITS } from '@bxvtt/shared/protocol';
import { useId, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  describeProblem,
  displayStringProblem,
  getApi,
  tokenClass,
  useIdentity,
  type ProblemMessage,
} from '@/app';
import { About, sizeLine, WhyGo } from '@/features/adventures/About';
import { modeBadge, withNames } from '@/features/games';
import { partyRecommendation } from '@/features/lobby/partyLine';
import { Avatar, Badge, Banner, Button, Card, Cover, Field, TextInput, TokenPortrait } from '@/ui';
import { Rejoin } from './Rejoin';
import { SignedOutNotice } from './SignedOutNotice';
import styles from './home.module.css';

/** The most people the page draws beside the line that names them. */
const AVATARS = 4;

/** Where the game is. A finished game, and one that can't be loaded, has no badge. */
function WhereBadge({ game }: { game: Invited }) {
  if (game.phase === 'between') return <Badge>Between adventures</Badge>;
  if (game.phase !== 'lobby' && (game.phase === 'finished' || game.mode === null)) return null;
  const { label, tone } = modeBadge(game.phase === 'lobby' ? null : game.mode);
  return <Badge tone={tone}>{label}</Badge>;
}

/**
 * The name, for a person who has none yet, and the button that joins the game. A person who has one joins with a single
 * press. `focusName` puts the keyboard in the name when the form opens.
 */
function JoinForm({ code, focusName }: { code: string; focusName: boolean }) {
  const navigate = useNavigate();
  const user = useIdentity((s) => s.user);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<ProblemMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const named = user !== null && user.name !== '';

  const join = async (event: FormEvent) => {
    event.preventDefault();
    const { create, update, noteSignedOut, token } = useIdentity.getState();
    const chosen = name.trim();
    if (!named) {
      const invalid = chosen === '' ? 'Enter your name.' : displayStringProblem(chosen, LIMITS.userName);
      setError(invalid);
      if (invalid !== null) return;
    }
    setProblem(null);
    setBusy(true);
    try {
      if (user === null) await create(chosen);
      else if (!named) await update({ name: chosen });
      const table = await getApi().joinTable(code);
      navigate(`/tables/${table.id}`, { replace: true });
    } catch (failure) {
      // The notice over the form says so, and the person joins under a new name.
      if (!noteSignedOut(failure, token)) setProblem(describeProblem(failure));
      setBusy(false);
    }
  };

  return (
    <form className={styles.form} onSubmit={(event) => void join(event)}>
      <SignedOutNotice invite />
      {problem !== null && (
        <Banner tone="warning" title={problem.title}>
          {problem.detail}
        </Banner>
      )}
      {named ? (
        <div>
          <Button type="submit" variant="primary" loading={busy}>
            {`Join as ${user.name}`}
          </Button>
        </div>
      ) : (
        <Field label="Your name" hint="Your friends see this name." error={error ?? undefined} announceError>
          <div className={styles.nameRow}>
            <TextInput
              value={name}
              autoFocus={focusName}
              autoComplete="nickname"
              maxLength={LIMITS.userName}
              onChange={(event) => {
                setName(event.target.value);
                setError(null);
              }}
            />
            <Button type="submit" variant="primary" loading={busy}>
              Join
            </Button>
          </div>
        </Field>
      )}
    </form>
  );
}

/**
 * What a friend sees on opening the invite link of a game with no referee: the adventure, who is in, and where the party is.
 * They join, or ask to come back as someone who is in the game already.
 */
export function InvitedGame({ code, lookup, game }: { code: string; lookup: RejoinLookup; game: Invited }) {
  const [asking, setAsking] = useState(false);
  // A person who asked to come back and stopped is at the buttons under the form, so the form leaves their focus alone.
  const [asked, setAsked] = useState(false);
  if (asking && !asked) setAsked(true);
  const partyId = useId();
  const people = withNames(game.people.map((person) => person.name));
  const description = game.adventure?.description.trim() ?? '';
  return (
    <>
      <Card padding="lg" className={styles.invite}>
        <Cover
          name={lookup.table_name}
          line={(game.adventure && partyRecommendation(game.adventure)) ?? undefined}
          sizeLine={game.adventure ? sizeLine(game.adventure) : undefined}
          credit={game.adventure?.author.trim() || undefined}
          size="lg"
          headingLevel={1}
        />
        <div className={styles.inviteText}>
          <div className={styles.inviteHead}>
            <p className={styles.invitePeople}>
              <span className={styles.inviteAvatars}>
                {game.people.slice(0, AVATARS).map(({ name, color }, index) => (
                  <Avatar key={index} name={name} color={color} size="sm" decorative />
                ))}
              </span>
              {people}
              <WhereBadge game={game} />
            </p>
          </div>
          {game.adventure?.name && game.adventure.name !== lookup.table_name && (
            <strong>{game.adventure.name}</strong>
          )}
          {description !== '' && <p className={styles.inviteLede}>{description}</p>}
          {game.party.length > 0 && (
            <section className={styles.inviteParty} aria-labelledby={partyId}>
              <h2 id={partyId} className={styles.inviteKicker}>
                Party
              </h2>
              <ul className={styles.inviteMembers}>
                {game.party.map((member, index) => (
                  <li key={index}>
                    <TokenPortrait
                      name={member.name}
                      characterClass={tokenClass(member.class_id)}
                      // A character's color in the game is their player's, and a visitor isn't told who plays whom.
                      color="var(--color-border-strong)"
                      size={32}
                      decorative
                    />
                    <span className={styles.inviteMember}>
                      <strong>{member.name}</strong> <span>{member.class_name}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div className={styles.inviteJoin}>
            {!asking && <JoinForm code={code} focusName={!asked} />}
            {lookup.members.length > 0 && (
              <Rejoin inviteCode={code} members={lookup.members} game onActiveChange={setAsking} />
            )}
          </div>
          {game.adventure !== null && <WhyGo hooks={game.adventure.hooks} className={styles.inviteAbout} />}
          {game.adventure !== null && <About adventure={game.adventure} className={styles.inviteAbout} />}
        </div>
      </Card>
    </>
  );
}
