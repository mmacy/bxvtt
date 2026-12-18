import type { SaveEntry } from '@bxvtt/shared/protocol';
import { formatElapsedIn, formatGameClock } from '@bxvtt/shared/text';
import { useEffect, useState } from 'react';
import { getApi, useIsReferee, useTableId, useTableUi } from '@/app';
import { Button } from '@/ui';
import styles from './lobby.module.css';

/**
 * The table's saves, loaded when the lobby opens and again after the saves dialog closes. The lobby renders the
 * dialog, which this panel and the table menu both open.
 */
function useSaveList(): SaveEntry[] | null {
  const tableId = useTableId();
  const dialogOpen = useTableUi((s) => s.savesOpen);
  const [saves, setSaves] = useState<SaveEntry[] | null>(null);
  useEffect(() => {
    if (dialogOpen) return;
    let cancelled = false;
    getApi()
      .listSaves(tableId)
      .then(
        (list) => !cancelled && setSaves(list.items),
        // The lobby works without the list: it just doesn't offer to continue.
        () => !cancelled && setSaves([]),
      );
    return () => {
      cancelled = true;
    };
  }, [tableId, dialogOpen]);
  return saves;
}

function saveCount(count: number): string {
  return count === 1 ? 'one save' : `${count} saves`;
}

/**
 * Continuing an earlier game from the lobby. A referee sees how many saves the table has, the newest one, and a
 * button that opens the saves dialog to restore one. A player sees that saves exist and that the referee can
 * continue from one. It shows nothing while the table has no saves.
 */
export function LobbySaves() {
  const referee = useIsReferee();
  const saves = useSaveList();
  const openSaves = useTableUi((s) => s.setSavesOpen);
  if (saves === null || saves.length === 0) return null;
  const newest = saves[0];
  if (!referee) {
    return (
      <p className={styles.note}>
        This table has {saveCount(saves.length)} from earlier games. Starting a new game resets characters to
        their initial sheets, while restoring a save keeps their earned experience, treasure, and injuries.
        Ask the referee to continue from a save if you want to pick up where you left off.
      </p>
    );
  }
  return (
    <div className={styles.continue}>
      <p className={styles.note}>
        This table has {saveCount(saves.length)} from earlier games
        {newest
          ? `, newest ${
              newest.start_hour === null || newest.start_hour === undefined
                ? formatElapsedIn(newest.clock.rounds)
                : `at ${formatGameClock(newest.clock.rounds, { startHour: newest.start_hour })}`
            }`
          : ''}
        . Starting a new game resets characters to their initial sheets. Continue from a save to keep your
        party's earned experience, treasure, and injuries.
      </p>
      <Button variant="secondary" icon="undo" onClick={() => openSaves(true)}>
        Continue from a save
      </Button>
    </div>
  );
}
