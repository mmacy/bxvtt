import { isProblem } from '@bxvtt/shared/client';
import type { MovedPlace } from '@bxvtt/shared/protocol';
import { useEffect, useState, type ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { describeProblem, getApi, reportError, underTitle } from '@/app';
import { Banner, Button, EmptyState, Spinner } from '@/ui';
import styles from './home.module.css';

/** What a person is told in the browser whose place in a game moved to another one. */
const movedText = (name: string) => `Someone in another browser has your place in ${name}.`;

/**
 * The two answers to a moved place.
 *
 * @param tableId - The game.
 * @param onTakenBack - Called once the place is back.
 * @param onSettled - Called when there's nothing to answer anymore: the person accepted the move, or it was undone.
 */
function useAnswers(tableId: string, onTakenBack: () => void, onSettled: () => void): ReactNode {
  const [sending, setSending] = useState<'take' | 'accept' | null>(null);
  const answer = async (which: 'take' | 'accept') => {
    setSending(which);
    try {
      if (which === 'take') {
        await getApi().takePlaceBack(tableId);
        onTakenBack();
      } else {
        await getApi().acceptMovedPlace(tableId);
        onSettled();
      }
    } catch (error) {
      if (which === 'take' || !isProblem(error, 'not_found')) reportError(error);
      if (isProblem(error, 'not_found')) onSettled();
    } finally {
      setSending(null);
    }
  };
  return (
    <>
      <Button
        size="sm"
        variant="primary"
        loading={sending === 'take'}
        disabled={sending === 'accept'}
        onClick={() => void answer('take')}
      >
        Take it back
      </Button>
      <Button
        size="sm"
        variant="secondary"
        loading={sending === 'accept'}
        disabled={sending === 'take'}
        onClick={() => void answer('accept')}
      >
        That was me
      </Button>
    </>
  );
}

/** The notice in place of a game's row on home. It stays until the person answers it. */
export function MovedPlaceRow({ place, onAnswered }: { place: MovedPlace; onAnswered: () => void }) {
  const actions = useAnswers(place.table_id, onAnswered, onAnswered);
  return <Banner tone="info" icon="users" title={movedText(place.name)} actions={actions} />;
}

/** What the page of a game or a table shows to a person who isn't in it. */
export function NotInGame() {
  return (
    <EmptyState
      icon="lock"
      title="You aren't in this game"
      titleAs="h1"
      description="This game doesn't exist, or you aren't in it. Open its invite link to join."
      action={
        <Button asChild variant="primary">
          <RouterLink to="/">Home</RouterLink>
        </Button>
      }
    />
  );
}

export interface MovedPlaceScreenProps {
  tableId: string;
  /** The game's name, when the page had the game open. */
  name?: string;
  /** Called once the place is back, to open the game again. */
  onTakenBack: () => void;
  /** Called when the person said that the move was right. */
  onSettled: () => void;
}

/**
 * The notice in place of a game's screen. A person who already said that the move was right isn't asked again: for them it's a
 * game they aren't in.
 */
export function MovedPlaceScreen({ tableId, name, onTakenBack, onSettled }: MovedPlaceScreenProps) {
  const [found, setFound] = useState<{ name: string | null } | { error: string } | null>(
    name === undefined ? null : { name },
  );
  const loaded = found !== null;
  useEffect(() => {
    if (loaded) return;
    let cancelled = false;
    getApi()
      .listTables()
      .then(
        ({ moved = [] }) =>
          !cancelled && setFound({ name: moved.find((place) => place.table_id === tableId)?.name ?? null }),
        (error: unknown) =>
          !cancelled && setFound({ error: underTitle(describeProblem(error, { retryControl: true })) }),
      );
    return () => {
      cancelled = true;
    };
  }, [loaded, tableId]);
  const actions = useAnswers(tableId, onTakenBack, onSettled);
  if (found === null) return <Spinner size={24} label="Checking the game" />;
  if ('error' in found)
    return (
      <Banner
        tone="warning"
        title="Couldn't load your games"
        actions={
          <Button size="sm" variant="secondary" onClick={() => setFound(null)}>
            Try again
          </Button>
        }
      >
        {found.error}
      </Banner>
    );
  if (found.name === null) return <NotInGame />;
  return (
    <EmptyState
      icon="users"
      title={movedText(found.name)}
      titleAs="h1"
      action={<div className={styles.formActions}>{actions}</div>}
    />
  );
}
