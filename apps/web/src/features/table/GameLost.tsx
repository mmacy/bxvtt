import type { TableDetail } from '@bxvtt/shared/protocol';
import { Link as RouterLink } from 'react-router-dom';
import { useState } from 'react';
import { useDeparture } from '@/features/campaign/useCampaign';
import { UndoVisit } from '@/features/campaign/UndoVisit';
import { useTableUi } from '@/app';
import { AwayBar } from '@/features/friends';
import { SavesDialog } from '@/features/referee';
import { Button, EmptyState } from '@/ui';
import { ConnectionBanner } from './ConnectionBanner';
import { CantLoadPage } from './GameMissing';
import { RejoinPrompt } from './RejoinPrompt';
import styles from './table.module.css';

/**
 * The screen for a game with no referee that the game service no longer has, or has and can't read. The people in it stay
 * connected, so they can agree on a save here, and the game opens for everyone when one of them restores it.
 *
 * @param props.table - The game's table.
 */
export function GameLost({ table }: { table: TableDetail }) {
  const [undo, setUndo] = useState(false);
  const { state, pending, undoReason } = useDeparture();
  const current = state?.visit?.losses.some((l) => l.code === 'saves' || l.code === 'autosaves');
  const savesOpen = useTableUi((s) => s.savesOpen);
  const setSavesOpen = useTableUi((s) => s.setSavesOpen);
  return (
    <CantLoadPage>
      <ConnectionBanner />
      <AwayBar />
      <RejoinPrompt />
      <div className={styles.centered}>
        <EmptyState
          icon="warning"
          titleAs="h1"
          className={styles.missingState}
          title={`${table.name} can't be loaded`}
          description={
            table.game?.unreadable === true
              ? state?.lasting
                ? "The game service can't read this game. Ask the server host to recover it."
                : "The game service can't read this game. Ask the server host to recover it. The server's log says where it is."
              : 'The game service no longer has this game. Ask the server host to check the game service.'
          }
          action={
            <div className={styles.missingActions}>
              <Button
                variant="primary"
                icon="undo"
                disabled={!!pending && !!current}
                disabledReason={current ? pending : null}
                onClick={() => setSavesOpen(true)}
              >
                {state?.lasting && !current ? 'Saves' : 'Restore a save'}
              </Button>
              {state?.visit?.may_undo && state.question?.kind !== 'undo' && (
                <Button disabled={!!undoReason} disabledReason={undoReason} onClick={() => setUndo(true)}>
                  Undo visit
                </Button>
              )}
              <Button asChild variant="ghost">
                <RouterLink to="/">Home</RouterLink>
              </Button>
            </div>
          }
        />
      </div>
      {undo && state && <UndoVisit state={state} close={() => setUndo(false)} />}
      <SavesDialog open={savesOpen} onOpenChange={setSavesOpen} />
    </CantLoadPage>
  );
}
