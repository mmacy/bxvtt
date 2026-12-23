import { useState } from 'react';
import {
  getApi,
  partyFullReason,
  useAlone,
  useApiAction,
  useCurrentUser,
  useGame,
  useMyCharacters,
  useTableDetail,
  useTableId,
  useTableStoreApi,
  useTextContext,
} from '@/app';
import { StoredCharacters } from '@/features/party/StoredCharacters';
import { CharacterWizard, hasDraft } from '@/features/wizard';
import { describeRejectionsText } from '@bxvtt/shared/text';
import { Button, Dialog, toast } from '@/ui';
import { focusWhenSettled, memberRowButton } from './focusAfter';
import { hasNoLivingCharacter, useJoinGame, type AddTarget } from './joinGame';
import styles from './waiting.module.css';

/** Whether the viewer plays nobody alive in a game that they share with friends. */
export function useNeedsCharacter(
  mySeats: readonly string[],
  party: Parameters<typeof hasNoLivingCharacter>[1],
): boolean {
  const alone = useAlone();
  return !alone && hasNoLivingCharacter(mySeats, party);
}

/** The card for a person with no character, at the top of the party panel: a button in town, and when to come back anywhere else. */
export function NoCharacterCard({ mode }: { mode: string }) {
  return (
    <section className={styles.ownCard} aria-label="Your characters">
      <p className={styles.empty}>
        {mode === 'town'
          ? 'You have no character in the party.'
          : 'You can add a character when the party is back in town.'}
      </p>
      {mode === 'town' && <AddOwnCharacter primary />}
    </section>
  );
}

/**
 * **Add a character** in the town of a game with no referee, and the dialog with its three ways: a character the game
 * rolls, ones the person made earlier, and a new one. Focus moves to the new member's name after an add.
 *
 * @param primary - Whether the button is the panel's main one, for a person with no character.
 */
export function AddOwnCharacter({ primary = false }: { primary?: boolean }) {
  const tableId = useTableId();
  const store = useTableStoreApi();
  const table = useTableDetail();
  const game = useGame();
  const ctx = useTextContext();
  const userId = useCurrentUser()?.id ?? null;
  const { items: stored, refresh } = useMyCharacters();
  const { add } = useJoinGame();
  const { run, pending } = useApiAction();
  const [open, setOpen] = useState<'ways' | 'stored' | 'wizard' | null>(null);
  const [unfinished, setUnfinished] = useState(() => hasDraft(userId, tableId));
  // A character who left the game stays on the roster, and their owner can bring them back.
  const inParty = new Set(
    (table?.roster ?? []).filter((entry) => entry.left_game !== true).map((entry) => entry.character_id),
  );
  const available = (stored ?? []).filter((character) => !inParty.has(character.id));
  const full = game === null ? null : partyFullReason(game);

  const showNew = (memberId: string | null) => {
    if (memberId !== null) focusWhenSettled(() => memberRowButton(memberId));
  };

  const bring = async (target: AddTarget): Promise<boolean> => {
    const outcome = await add(target);
    if (outcome.status === 'refused') {
      toast.error(`Couldn't add ${target.name} to the party`, { description: outcome.sentence });
      return false;
    }
    showNew(outcome.memberId);
    return true;
  };

  const roll = async () => {
    const answer = await run(() => getApi().rollGameMember(tableId, {}), { display: 'inline' });
    if (!answer.ok) {
      toast.error(answer.problem.title, { description: answer.problem.detail });
      return;
    }
    const result = answer.value;
    store.getState().receiveGame(result.game);
    if (!result.accepted) {
      toast.warning(describeRejectionsText(result.rejections, ctx));
      return;
    }
    const joined = result.events.find((event) => event.event_type === 'member_added');
    setOpen(null);
    showNew(joined !== undefined && 'character_id' in joined ? joined.character_id : null);
  };

  return (
    <>
      <div>
        <Button
          size="sm"
          variant={primary ? 'primary' : 'ghost'}
          icon="plus"
          disabled={full !== null}
          disabledReason={full}
          onClick={() => setOpen('ways')}
        >
          Add a character
        </Button>
      </div>
      <Dialog
        open={open === 'ways'}
        onOpenChange={(next) => !next && setOpen(null)}
        title="Add a character"
        size="sm"
      >
        <div className={styles.ways}>
          <Button variant="primary" icon="dice" loading={pending} onClick={() => void roll()}>
            Roll a character
          </Button>
          {available.length > 0 && (
            <Button icon="user" disabled={pending} onClick={() => setOpen('stored')}>
              Use your characters
            </Button>
          )}
          <Button icon="edit" disabled={pending} onClick={() => setOpen('wizard')}>
            {unfinished ? 'Resume character' : 'Make a character'}
          </Button>
        </div>
      </Dialog>
      {open === 'stored' && (
        <StoredCharacters
          characters={available}
          onAdd={(character) => bring({ character_id: character.id, name: character.name })}
          onClose={() => setOpen(null)}
        />
      )}
      <CharacterWizard
        open={open === 'wizard'}
        onClose={() => {
          setOpen(null);
          setUnfinished(hasDraft(userId, tableId));
        }}
        onCreated={(character) => {
          setUnfinished(hasDraft(userId, tableId));
          void refresh();
          void bring({ character_id: character.id, name: character.name });
        }}
      />
    </>
  );
}
