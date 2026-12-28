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
export function useSaveList(): SaveEntry[] | null {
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

const WHAT_A_SAVE_KEEPS =
  'A new game returns characters to the sheets they were made with. A save keeps their experience, treasure, and injuries.';

/**
 * Continuing an earlier game from the lobby. A referee sees how many saves the table has, the newest one, and a
 * button that opens the saves dialog to restore one. A player sees that saves exist. It shows nothing while the table has no saves.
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
        This table has {saveCount(saves.length)}. {WHAT_A_SAVE_KEEPS}
      </p>
    );
  }
  return (
    <div className={styles.continue}>
      <p className={styles.note}>
        This table has {saveCount(saves.length)}
        {newest
          ? `, newest ${
              newest.start_hour === null || newest.start_hour === undefined
                ? formatElapsedIn(newest.clock.rounds)
                : `at ${formatGameClock(newest.clock.rounds, { startHour: newest.start_hour })}`
            }`
          : ''}
        . {WHAT_A_SAVE_KEEPS}
      </p>
      <Button variant="secondary" icon="undo" onClick={() => openSaves(true)}>
        Continue from a save
      </Button>
    </div>
  );
}
