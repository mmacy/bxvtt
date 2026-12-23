import type { TableDetail } from '@bxvtt/shared/protocol';
import { Link as RouterLink } from 'react-router-dom';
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
              ? "The game service can't read this game. Ask the server host to recover it. The server's log says where it is."
              : 'The game service no longer has this game. Ask the server host to check the game service.'
          }
          action={
            <div className={styles.missingActions}>
              <Button variant="primary" icon="undo" onClick={() => setSavesOpen(true)}>
                Restore a save
              </Button>
              <Button asChild variant="ghost">
                <RouterLink to="/">Home</RouterLink>
              </Button>
            </div>
          }
        />
      </div>
      <SavesDialog open={savesOpen} onOpenChange={setSavesOpen} />
    </CantLoadPage>
  );
}
