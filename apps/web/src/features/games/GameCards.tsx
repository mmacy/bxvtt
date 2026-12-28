import { formatClockReading } from '@bxvtt/shared/text';
import { Link as RouterLink } from 'react-router-dom';
import { tokenClass, useIdentity } from '@/app';
import { Avatar, Badge, Button, Card, Cover, Icon, TokenPortrait, cx } from '@/ui';
import { GameMenu } from './GameMenu';
import { friendsIn, gameBadge, playedText, withPeople, type Game } from './games';
import styles from './games.module.css';

function GameBadge({ game }: { game: Game }) {
  const { label, tone } = gameBadge(game);
  return <Badge tone={tone}>{label}</Badge>;
}

/** The party as a row of tokens. A screen reader reads each name, and "Garrick, dead" for the dead. */
function PartyTokens({ party, size }: { party: Game['card']['party']; size: 24 | 32 }) {
  if (party.length === 0) return null;
  return (
    <ul className={styles.tokens} aria-label="Party">
      {party.map((member, index) => (
        <li key={index}>
          <TokenPortrait
            name={member.name}
            characterClass={tokenClass(member.class_id)}
            size={size}
            state={member.dead ? 'dead' : 'normal'}
            decorative
          />
          <span className="visually-hidden-inline">
            {member.name}
            {member.dead && ', dead'}
          </span>
        </li>
      ))}
    </ul>
  );
}

export interface GameProps {
  game: Game;
  /** Called after the game is gone from the person's games. */
  onGone: () => void;
}

/** The game that the person played last, as the large card of the first page. */
export function NewestGame({ game, onGone }: GameProps) {
  const userId = useIdentity((s) => s.user?.id);
  const { card } = game;
  const people = withPeople(card.people, userId);
  const titleId = `game-${game.id}`;
  return (
    <Card padding="none" className={styles.newest} role="article" aria-labelledby={titleId}>
      <Cover name={game.name} nameId={titleId} headingLevel={2} />
      <div className={styles.newestBody}>
        {game.adventure_name && game.adventure_name !== game.name && <strong>{game.adventure_name}</strong>}
        <div className={styles.facts}>
          <GameBadge game={game} />
          {card.place !== null && <strong className={styles.place}>{card.place}</strong>}
          {card.clock_rounds !== null && (
            <span className={styles.fact}>
              <Icon name="clock" size={14} />
              {formatClockReading(card.clock_rounds, { startHour: card.start_hour })}
            </span>
          )}
        </div>
        <PartyTokens party={card.party} size={32} />
        {people !== null && (
          <p className={styles.facts}>
            <span className={styles.avatars}>
              {friendsIn(card.people, userId).map((person) => (
                <Avatar key={person.user_id} name={person.name} color={person.color} size="sm" decorative />
              ))}
            </span>
            {people}
          </p>
        )}
        <div className={styles.newestFoot}>
          <Button asChild variant="primary" size="lg">
            <RouterLink to={`/tables/${game.id}`} aria-label={`Continue ${game.name}`}>
              <Icon name="play" size={18} />
              Continue
            </RouterLink>
          </Button>
          {card.last_played_at !== null && <p className={styles.played}>{playedText(card.last_played_at)}</p>}
          <span className={styles.menu}>
            <GameMenu game={game} size="md" onGone={onGone} />
          </span>
        </div>
      </div>
    </Card>
  );
}

/** One of the person's other games, or a finished one, in a row. A finished game opens on what its party did. */
export function GameRow({ game, onGone }: GameProps) {
  const userId = useIdentity((s) => s.user?.id);
  const { card } = game;
  const people = withPeople(card.people, userId);
  const facts = [
    game.phase === 'finished' ? null : card.place,
    people,
    card.last_played_at === null ? null : playedText(card.last_played_at),
  ].filter((fact) => fact !== null);
  const finished = game.phase === 'finished';
  return (
    <Card padding="none" className={styles.row}>
      <span className={styles.rowText}>
        <span className={styles.rowName}>{game.name}</span>
        {game.adventure_name && game.adventure_name !== game.name && (
          <span className={styles.rowMeta}>{game.adventure_name}</span>
        )}
        {facts.length > 0 && (
          <span className={styles.rowMeta}>
            {facts.map((fact, index) => (
              // The comma ends the fact before it, because the browser puts a space between flex items.
              <span key={fact}>
                {fact}
                {index < facts.length - 1 && <span className="visually-hidden-inline">,</span>}
              </span>
            ))}
          </span>
        )}
        {!finished && <PartyTokens party={card.party} size={24} />}
      </span>
      <span className={styles.rowActions}>
        <GameBadge game={game} />
        <Button asChild variant="secondary" size="sm">
          <RouterLink
            to={`/tables/${game.id}`}
            aria-label={finished ? `Open ${game.name}` : `Continue ${game.name}`}
          >
            {finished ? 'Open' : 'Continue'}
          </RouterLink>
        </Button>
        <GameMenu game={game} onGone={onGone} />
      </span>
    </Card>
  );
}

/** Games in rows. */
export function GameRows({
  games,
  onGone,
  className,
}: {
  games: readonly Game[];
  onGone: () => void;
  className?: string;
}) {
  return (
    <ul className={cx(styles.rows, className)}>
      {games.map((game) => (
        <li key={game.id}>
          <GameRow game={game} onGone={onGone} />
        </li>
      ))}
    </ul>
  );
}
