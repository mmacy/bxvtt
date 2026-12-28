import type { MemberView } from '@bxvtt/shared/bxapi';
import type { RosterEntry } from '@bxvtt/shared/protocol';
import { classLabel } from '@bxvtt/shared/text';
import { useState, type ReactNode } from 'react';
import {
  isEndedMode,
  partyFullReason,
  tokenClass,
  useCanSend,
  useGame,
  useFocusRescue,
  useIsReferee,
  useMembers,
  useMySeats,
  useRefereeLens,
  useTableDetail,
  useTableUser,
} from '@/app';
import { Avatar, Badge, Banner, Button, Icon, LinkButton, SectionLabel, TokenPortrait, toast } from '@/ui';
import { focusWhenSettled, memberRowButton } from './focusAfter';
import {
  addUnavailableReason,
  hasNoLivingCharacter,
  leftEntries,
  useJoinGame,
  waitingEntries,
} from './joinGame';
import { promoteLabel, useOfferedPromotions } from './Promote';
import party from './party.module.css';
import styles from './waiting.module.css';

interface WaitingToJoinProps {
  /**
   * The party the panel shows: the one it holds while a battle plays back, so a death shows when the board shows it.
   */
  party: readonly Pick<MemberView, 'id' | 'conditions'>[];
  /** The mode the panel shows, which lags the game's while a battle's last round plays back. */
  mode: string | null;
  /** Opens the dialog in which the viewer goes on as a retainer. */
  onPlayAs: (memberId: string) => void;
}

/**
 * The characters that wait to join the running game, and the ones that left it, at the top of the party panel. The
 * owner withdraws a waiting character, and the referee adds it to the party or declines it. A character whose member
 * left the game is listed apart: the referee adds it back or removes it, and in town its owner adds it back too. A
 * player with no living character sees the retainers they can go on as, or why there is nothing to play. The button that adds or offers a character is
 * under the marching order. The sections stay out of the way when nobody waits and the viewer has a character to
 * play.
 *
 * @param party - The party the panel shows.
 * @param mode - The mode the panel shows.
 * @param onPlayAs - Opens the dialog in which the viewer goes on as a retainer.
 */
export function WaitingToJoin({ party, mode, onPlayAs }: WaitingToJoinProps) {
  const table = useTableDetail();
  const game = useGame();
  const liveMode = game?.mode ?? null;
  const me = useTableUser();
  const referee = useIsReferee();
  const lens = useRefereeLens();
  const mySeats = useMySeats();
  const addPermission = useCanSend('add_member');
  const { remove, add } = useJoinGame();
  const rescue = useFocusRescue();
  const promotions = useOfferedPromotions();
  const [busy, setBusy] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<{ name: string; sentence: string } | null>(null);

  if (table === null || mode === null) return <div ref={rescue} className={styles.host} />;
  // In a game with no referee nobody waits for one, and a character who left the party doesn't come back.
  const roster = table.kind === 'no_referee' ? [] : table.roster;
  const waiting = waitingEntries(roster);
  const left = leftEntries(roster);
  // A referee plays through the party panel's other controls. A player with nobody left to play hears why.
  const nobodyToPlay = !referee && hasNoLivingCharacter(mySeats, party);
  const ended = isEndedMode(mode);
  // In town, an owner adds back a character that left, as they add any of their own characters there.
  const ownerAddsBack = mode === 'town' && mode === liveMode;
  // The button waits for the board too: the game's mode can move on while the battle that ended it plays back.
  const addDisabled = !addPermission.allowed || mode !== liveMode;
  const full = game === null ? null : partyFullReason(game);
  // A mode in which nobody can be added is the reason even when the party is full.
  const addReason =
    full !== null && mode === liveMode && addPermission.reason === full ? full : addUnavailableReason(mode);
  const hasOwnRow = [...waiting, ...left].some((entry) => entry.owner_user_id === me?.id);

  const addToParty = async (entry: RosterEntry) => {
    setBusy(entry.id);
    setRefusal(null);
    const outcome = await add(entry);
    if (outcome.status === 'refused') setRefusal({ name: entry.name, sentence: outcome.sentence });
    if (outcome.status === 'added' && outcome.memberId !== null) {
      const { memberId } = outcome;
      focusWhenSettled(() => memberRowButton(memberId));
    }
    setBusy(null);
  };

  const takeOff = async (entry: RosterEntry) => {
    setBusy(entry.id);
    const outcome = await remove(entry);
    if (outcome.status === 'failed') toast.error(outcome.title, { description: outcome.detail });
    setBusy(null);
  };

  const withdraw = (entry: RosterEntry) => (
    <Button
      size="sm"
      variant="ghost"
      aria-label={`Withdraw ${entry.name}`}
      disabled={busy === entry.id}
      onClick={() => void takeOff(entry)}
    >
      Withdraw
    </Button>
  );

  const waitingButtons = (entry: RosterEntry, yours: boolean) =>
    lens ? (
      <>
        <Button
          size="sm"
          variant="primary"
          aria-label={`Add to party for ${entry.name}`}
          loading={busy === entry.id}
          disabled={addDisabled}
          disabledReason={addReason}
          onClick={() => void addToParty(entry)}
        >
          Add to party
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label={`Decline ${entry.name}`}
          disabled={busy === entry.id}
          onClick={() => void takeOff(entry)}
        >
          Decline
        </Button>
      </>
    ) : yours ? (
      withdraw(entry)
    ) : null;

  const leftButtons = (entry: RosterEntry, yours: boolean) =>
    lens ? (
      <>
        <Button
          size="sm"
          variant="secondary"
          aria-label={`Add back ${entry.name}`}
          loading={busy === entry.id}
          disabled={addDisabled}
          disabledReason={addReason}
          onClick={() => void addToParty(entry)}
        >
          Add back
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label={`Remove ${entry.name}`}
          disabled={busy === entry.id}
          onClick={() => void takeOff(entry)}
        >
          Remove
        </Button>
      </>
    ) : yours && ownerAddsBack ? (
      <>
        <Button
          size="sm"
          variant="secondary"
          aria-label={`Add back ${entry.name}`}
          loading={busy === entry.id}
          disabled={full !== null}
          disabledReason={full}
          onClick={() => void addToParty(entry)}
        >
          Add back
        </Button>
        {withdraw(entry)}
      </>
    ) : yours ? (
      withdraw(entry)
    ) : null;

  // After the game ends nobody can add a character, so the section shows only to list the characters already waiting.
  const playable =
    nobodyToPlay && !ended ? [...promotions.values()].filter((promotion) => promotion.forViewer) : [];
  const nothingToPlay = table.kind !== 'no_referee' && nobodyToPlay && !ended && playable.length === 0;
  const showWaiting = waiting.length > 0 || nothingToPlay;
  const showLeft = left.length > 0;
  const banner =
    refusal !== null ? (
      <Banner tone="warning" title={`Couldn't add ${refusal.name}`} onDismiss={() => setRefusal(null)}>
        {refusal.sentence}
      </Banner>
    ) : null;

  return (
    <div ref={rescue} className={styles.host}>
      {playable.length > 0 && (
        <section className={styles.section}>
          <SectionLabel>Play as a retainer</SectionLabel>
          {playable.map((promotion) => (
            <LinkButton
              key={promotion.retainer.id}
              tone="inline"
              className={styles.playAs}
              onClick={() => onPlayAs(promotion.retainer.id)}
            >
              <Icon name="user" size={12} />
              {promoteLabel(promotion)}
            </LinkButton>
          ))}
        </section>
      )}
      {showWaiting && (
        <section className={styles.section}>
          <SectionLabel>Waiting to join</SectionLabel>
          {banner}
          {nothingToPlay && !hasOwnRow && (
            <p className={styles.empty}>You have no living character in the party.</p>
          )}
          <EntryList label="Waiting to join" entries={waiting} buttons={waitingButtons} />
        </section>
      )}
      {showLeft && (
        <section className={styles.section}>
          <SectionLabel>Left the party</SectionLabel>
          {!showWaiting && banner}
          <EntryList label="Left the party" entries={left} buttons={leftButtons} />
        </section>
      )}
    </div>
  );
}

interface EntryListProps {
  label: string;
  entries: readonly RosterEntry[];
  buttons: (entry: RosterEntry, yours: boolean) => ReactNode;
}

/** The rows of one list: each character's token, name, class, and owner, and the buttons for the viewer. */
function EntryList({ label, entries, buttons }: EntryListProps) {
  const me = useTableUser();
  if (entries.length === 0) return null;
  return (
    <ul className={styles.list} aria-label={label}>
      {entries.map((entry) => (
        <li key={entry.id} className={styles.row}>
          <WaitingPerson
            name={entry.name}
            classId={entry.class_id}
            userId={entry.owner_user_id}
            line={`Level ${entry.level} ${classLabel(entry.class_id)}`}
          />
          <span className={styles.actions}>{buttons(entry, entry.owner_user_id === me?.id)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Someone outside the party on a row of their own: the token, the name, whose they are, and a line about them. */
export function WaitingPerson({
  name,
  classId,
  userId,
  line,
  children,
}: {
  name: string;
  classId: string;
  /** Who plays them, or `null` for nobody. */
  userId: string | null;
  line: string;
  children?: ReactNode;
}) {
  const me = useTableUser();
  const owner = useMembers().find((member) => member.user_id === userId);
  return (
    <>
      <TokenPortrait
        name={name}
        characterClass={tokenClass(classId)}
        color={owner?.color}
        size={40}
        decorative
      />
      <span className={styles.body}>
        <span className={party.topLine}>
          <span className={party.name}>{name}</span>
          {userId !== null && userId === me?.id ? (
            <span className={styles.owner}>
              <Badge tone="neutral" appearance="outline">
                Yours
              </Badge>
            </span>
          ) : owner ? (
            <span className={styles.owner}>
              <Avatar name={owner.name} color={owner.color} size="xs" decorative />
              <span className={styles.ownerName}>{owner.name}</span>
            </span>
          ) : null}
        </span>
        <span className={party.meta}>{line}</span>
        {children}
      </span>
    </>
  );
}
