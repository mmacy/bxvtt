import { classLabel } from '@bxvtt/shared/text';
import { useState } from 'react';
import {
  isEndedMode,
  partyFullReason,
  useForgetWithGame,
  useGame,
  useIsReferee,
  useMyCharacters,
  useTableDetail,
  useTableStoreApi,
} from '@/app';
import { Banner, Button, Dialog, EmptyState, RadioGroup, Skeleton, toast } from '@/ui';
import { CharacterWizard } from '@/features/wizard';
import { addUnavailableReason, addsAtOnce, useJoinGame, type AddTarget } from './joinGame';
import { focusWhenSettled, memberRowButton } from './focusAfter';
import styles from './waiting.module.css';

/** The modes in which a referee adds a character. bxapi's `add_member` names the same three. */
const ADD_MODES = ['town', 'exploring', 'traveling'];

/** The words of the add and the offer, from the design spec. */
const WORDS = {
  add: {
    label: 'Add a character',
    description: undefined,
    confirm: 'Add to party',
    choose: 'Choose a character to add.',
    list: 'Characters to add',
  },
  offer: {
    label: 'Offer a character',
    description: 'The referee decides when to add them.',
    confirm: 'Offer',
    choose: 'Choose a character to offer.',
    list: 'Characters to offer',
  },
} as const;

interface AddCharacterProps {
  /** The mode the panel shows, which lags the game's while a battle's last round plays back. */
  mode: string;
}

/**
 * The button under the marching order that brings one of the viewer's own characters into the game. A referee
 * adds it at once in town and while exploring, and a player adds it in town. In any other mode a player offers it,
 * and it waits for the referee under **Waiting to join**. Focus moves to the new member's name after an add.
 *
 * A character that the viewer creates from the dialog joins without another question, unless a restored save took the
 * game's place meanwhile. The wizard keeps what they made, and the dialog then asks which character to bring.
 *
 * @param mode - The mode the panel shows.
 */
export function AddCharacter({ mode }: AddCharacterProps) {
  const referee = useIsReferee();
  const game = useGame();
  const liveMode = game?.mode ?? null;
  const { offer, add } = useJoinGame();
  const [open, setOpen] = useState(false);
  const [refusal, setRefusal] = useState<{ name: string; sentence: string } | null>(null);
  const adds = addsAtOnce(referee, mode);
  const words = adds ? WORDS.add : WORDS.offer;
  const ended = isEndedMode(mode);
  // A referee's add waits for the board too: the game's mode can move on while the battle that ended it plays back.
  const refereeBlocked = referee && (!ADD_MODES.includes(mode) || mode !== liveMode);
  // An offer adds nobody, so a full party doesn't stop it.
  const full = adds && game !== null ? partyFullReason(game) : null;
  const reason = ended ? 'The game has ended.' : refereeBlocked ? addUnavailableReason(mode) : full;

  /** Adds or offers the character. Resolves to whether it went through. */
  const bring = async (target: AddTarget): Promise<boolean> => {
    setRefusal(null);
    if (!adds) {
      const outcome = await offer(target.character_id);
      if (outcome.status === 'failed') toast.error(outcome.title, { description: outcome.detail });
      return outcome.status === 'done';
    }
    const outcome = await add(target);
    if (outcome.status === 'refused') {
      setRefusal({ name: target.name, sentence: outcome.sentence });
      return false;
    }
    const { memberId } = outcome;
    if (memberId !== null) focusWhenSettled(() => memberRowButton(memberId));
    return true;
  };

  return (
    <>
      <div>
        <Button
          size="sm"
          variant="ghost"
          icon="plus"
          disabled={reason !== null}
          disabledReason={reason}
          onClick={() => {
            setRefusal(null);
            setOpen(true);
          }}
        >
          {words.label}
        </Button>
      </div>
      <ChoiceDialog
        open={open}
        words={words}
        refusal={refusal}
        onDismissRefusal={() => setRefusal(null)}
        onClose={() => setOpen(false)}
        onChoose={bring}
        onCreated={(target) => {
          void bring(target).then((ok) => {
            // The dialog closed for the wizard, so it opens again to show a refused add in its banner.
            if (!ok && adds) setOpen(true);
          });
        }}
        onCreatedForAnother={() => {
          setRefusal(null);
          setOpen(true);
        }}
      />
    </>
  );
}

interface ChoiceDialogProps {
  open: boolean;
  words: (typeof WORDS)[keyof typeof WORDS];
  refusal: { name: string; sentence: string } | null;
  onDismissRefusal: () => void;
  onClose: () => void;
  /** Adds or offers the character. Resolves to whether it went through. */
  onChoose: (target: AddTarget) => Promise<boolean>;
  /** Adds or offers a character that the viewer created from the dialog. */
  onCreated: (target: AddTarget) => void;
  /** Asks for a choice, because the game that the viewer created a character for has given way to another. */
  onCreatedForAnother: () => void;
}

/** The viewer's stored characters that aren't on the roster, to add or offer one. */
function ChoiceDialog({
  open,
  words,
  refusal,
  onDismissRefusal,
  onClose,
  onChoose,
  onCreated,
  onCreatedForAnother,
}: ChoiceDialogProps) {
  const store = useTableStoreApi();
  const session = useGame()?.session_id ?? null;
  const table = useTableDetail();
  const { items, error, refresh } = useMyCharacters();
  const [chosen, setChosen] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  // The game that the viewer opened the wizard in, or `null` while it's closed.
  const [creatingFor, setCreatingFor] = useState<string | null>(null);
  useForgetWithGame(() => setChosen(null));
  const onRoster = new Set((table?.roster ?? []).map((entry) => entry.character_id));
  const available = (items ?? []).filter((character) => !onRoster.has(character.id));
  const choice = available.find((character) => character.id === chosen) ?? null;

  const createButton = (
    <Button
      size="sm"
      variant="secondary"
      icon="plus"
      onClick={() => {
        onClose();
        setCreatingFor(session);
      }}
    >
      Create a character
    </Button>
  );

  const send = async () => {
    if (choice === null) return;
    setSending(true);
    const ok = await onChoose({ character_id: choice.id, name: choice.name });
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
        title={words.label}
        description={words.description}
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
                disabledReason={words.choose}
                onClick={() => void send()}
              >
                {words.confirm}
              </Button>
            )}
          </>
        }
      >
        {refusal !== null && (
          <Banner tone="warning" title={`Couldn't add ${refusal.name}`} onDismiss={onDismissRefusal}>
            {refusal.sentence}
          </Banner>
        )}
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
            action={createButton}
          />
        ) : (
          <div className={styles.chooser}>
            <div className={styles.choices}>
              <RadioGroup
                aria-label={words.list}
                value={choice?.id ?? ''}
                onValueChange={setChosen}
                options={available.map((character) => ({
                  value: character.id,
                  label: character.name,
                  description: `Level ${character.level} ${classLabel(character.class_id)}`,
                }))}
              />
            </div>
            {/* A player with stored characters can still roll a new one, such as to replace a fallen member. */}
            <div>{createButton}</div>
          </div>
        )}
      </Dialog>
      <CharacterWizard
        open={creatingFor !== null}
        onClose={() => setCreatingFor(null)}
        onCreated={(character) => {
          void refresh();
          // The restore can come while the server stores the character, after this handler was made.
          if (creatingFor === (store.getState().game?.session_id ?? null))
            onCreated({ character_id: character.id, name: character.name });
          else onCreatedForAnother();
        }}
      />
    </>
  );
}
