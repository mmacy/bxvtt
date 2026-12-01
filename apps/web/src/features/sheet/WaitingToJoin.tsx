import type { MemberView } from '@bxvtt/shared/bxapi';
import type { RosterEntry } from '@bxvtt/shared/protocol';
import { classLabel } from '@bxvtt/shared/text';
import { useState, type ReactNode } from 'react';
import {
  YoursBadge,
  tokenClass,
  useCanSend,
  useGameMode,
  useFocusRescue,
  useIsReferee,
  useMembers,
  useMyCharacters,
  useMySeats,
  useRefereeLens,
  useTableDetail,
  useTableUser,
} from '@/app';
import {
  Avatar,
  Banner,
  Button,
  Dialog,
  EmptyState,
  RadioGroup,
  SectionLabel,
  Skeleton,
  TokenPortrait,
  toast,
} from '@/ui';
import { CharacterWizard } from '@/features/wizard';
import {
  addUnavailableReason,
  hasNoLivingCharacter,
  leftEntries,
  useJoinGame,
  waitingEntries,
} from './joinGame';
import party from './party.module.css';
import styles from './waiting.module.css';

interface WaitingToJoinProps {
  /**
   * The party the panel shows: the one it holds while a battle plays back, so a death shows when the board shows it.
   */
  party: readonly Pick<MemberView, 'id' | 'conditions'>[];
  /** The mode the panel shows, which lags the game's while a battle's last round plays back. */
  mode: string | null;
}

/**
 * The characters that wait to join the running game, and the ones a referee removed from it, at the top of the
 * party panel. A player with no living character offers one here, its owner withdraws it, and the referee adds it
 * to the party or declines it. A character whose member left the game is listed apart, and the referee adds it
 * back or removes it. The sections stay out of the way when nobody waits and the viewer has a character to play.
 *
 * @param party - The party the panel shows.
 * @param mode - The mode the panel shows.
 */
export function WaitingToJoin({ party, mode }: WaitingToJoinProps) {
  const table = useTableDetail();
  const liveMode = useGameMode();
  const me = useTableUser();
  const referee = useIsReferee();
  const lens = useRefereeLens();
  const mySeats = useMySeats();
  const addPermission = useCanSend('add_member');
  const { offer, remove, add } = useJoinGame();
  const rescue = useFocusRescue();
  const [offering, setOffering] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<{ name: string; sentence: string } | null>(null);

  if (table === null || mode === null) return <div ref={rescue} className={styles.host} />;
  const waiting = waitingEntries(table.roster);
  const left = leftEntries(table.roster);
  // A referee plays through the party panel's other controls. Everyone else with nobody left to play can offer.
  const canOffer = !referee && hasNoLivingCharacter(mySeats, party);
  const ended = mode === 'game_over' || mode === 'victory';
  // The button waits for the board too: the game's mode can move on while the battle that ended it plays back.
  const addDisabled = !addPermission.allowed || mode !== liveMode;
  const hasOwnRow = [...waiting, ...left].some((entry) => entry.owner_user_id === me?.id);

  const addToParty = async (entry: RosterEntry) => {
    setBusy(entry.id);
    setRefusal(null);
    const outcome = await add(entry);
    if (outcome.status === 'refused') setRefusal({ name: entry.name, sentence: outcome.sentence });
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
          disabledReason={addUnavailableReason(mode)}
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
          aria-label={`Add back for ${entry.name}`}
          loading={busy === entry.id}
          disabled={addDisabled}
          disabledReason={addUnavailableReason(mode)}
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
    ) : yours ? (
      withdraw(entry)
    ) : null;

  // After the game ends nobody can add a character, so the section shows only to list the characters already waiting.
  const showWaiting = waiting.length > 0 || (canOffer && !ended);
  const showLeft = left.length > 0;
  const banner =
    refusal !== null ? (
      <Banner tone="warning" title={`Couldn't add ${refusal.name}`} onDismiss={() => setRefusal(null)}>
        {refusal.sentence}
      </Banner>
    ) : null;

  return (
    <div ref={rescue} className={styles.host}>
      {showWaiting && (
        <section className={styles.section}>
          <SectionLabel
            actions={
              canOffer ? (
                <Button
                  size="sm"
                  variant="secondary"
                  icon="plus"
                  disabled={ended}
                  disabledReason="The game has ended."
                  onClick={() => setOffering(true)}
                >
                  Offer a character
                </Button>
              ) : undefined
            }
          >
            Waiting to join
          </SectionLabel>
          {banner}
          {canOffer && !hasOwnRow && !ended && (
            <p className={styles.empty}>
              You have no living character in this game. Offer one and the referee can add it.
            </p>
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
      {canOffer && (
        <OfferDialog
          open={offering}
          onClose={() => setOffering(false)}
          onOffer={async (characterId) => {
            const outcome = await offer(characterId);
            if (outcome.status === 'failed') toast.error(outcome.title, { description: outcome.detail });
            return outcome.status === 'done';
          }}
        />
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
  const members = useMembers();
  if (entries.length === 0) return null;
  return (
    <ul className={styles.list} aria-label={label}>
      {entries.map((entry) => {
        const owner = members.find((m) => m.user_id === entry.owner_user_id);
        const yours = entry.owner_user_id === me?.id;
        return (
          <li key={entry.id} className={styles.row}>
            <TokenPortrait
              name={entry.name}
              characterClass={tokenClass(entry.class_id)}
              color={owner?.color}
              size={40}
              decorative
            />
            <span className={styles.body}>
              <span className={party.topLine}>
                <span className={party.name}>{entry.name}</span>
                {yours ? (
                  <span className={party.controller}>
                    <YoursBadge />
                  </span>
                ) : owner ? (
                  <span className={party.controller}>
                    <Avatar name={owner.name} color={owner.color} size="xs" decorative />
                    <span className={party.controllerName}>{owner.name}</span>
                  </span>
                ) : null}
              </span>
              <span className={party.meta}>
                Level {entry.level} {classLabel(entry.class_id)}
              </span>
            </span>
            <span className={styles.actions}>{buttons(entry, yours)}</span>
          </li>
        );
      })}
    </ul>
  );
}

interface OfferDialogProps {
  open: boolean;
  onClose: () => void;
  /** Offers the character. Resolves to whether the offer went through. */
  onOffer: (characterId: string) => Promise<boolean>;
}

/** The player's stored characters that aren't on the roster, to offer one to the referee. */
function OfferDialog({ open, onClose, onOffer }: OfferDialogProps) {
  const table = useTableDetail();
  const { items, error, refresh } = useMyCharacters();
  const [chosen, setChosen] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [creating, setCreating] = useState(false);
  const onRoster = new Set((table?.roster ?? []).map((entry) => entry.character_id));
  const available = (items ?? []).filter((character) => !onRoster.has(character.id));
  const choice = available.some((character) => character.id === chosen) ? chosen : null;

  const send = async (characterId: string) => {
    setSending(true);
    const ok = await onOffer(characterId);
    setSending(false);
    if (ok) {
      setChosen(null);
      onClose();
    }
  };

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
        size="md"
        title="Offer a character"
        description="Choose a character to bring into this game. The referee decides when to add them."
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            {available.length > 0 && (
              <Button
                variant="primary"
                loading={sending}
                disabled={choice === null}
                disabledReason="Choose a character to offer."
                onClick={() => choice !== null && void send(choice)}
              >
                Offer
              </Button>
            )}
          </>
        }
      >
        {items === null && error !== null ? (
          <Banner
            tone="warning"
            title="Couldn't load your characters"
            actions={
              <Button size="sm" variant="secondary" onClick={() => void refresh()}>
                Try again
              </Button>
            }
          >
            {error.detail}
          </Banner>
        ) : items === null ? (
          <Skeleton shape="block" height={72} />
        ) : available.length === 0 ? (
          <EmptyState
            size="compact"
            icon="users"
            title="You have no other characters"
            action={
              <Button
                size="sm"
                variant="secondary"
                icon="plus"
                onClick={() => {
                  onClose();
                  setCreating(true);
                }}
              >
                Create a character
              </Button>
            }
          />
        ) : (
          <div className={styles.choices}>
            <RadioGroup
              aria-label="Characters to offer"
              value={choice ?? ''}
              onValueChange={setChosen}
              options={available.map((character) => ({
                value: character.id,
                label: character.name,
                description: `Level ${character.level} ${classLabel(character.class_id)}`,
              }))}
            />
          </div>
        )}
      </Dialog>
      <CharacterWizard
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(character) => {
          void refresh();
          void onOffer(character.id);
        }}
      />
    </>
  );
}
