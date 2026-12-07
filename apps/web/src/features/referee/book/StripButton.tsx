/**
 * The referee panel's button for the adventure module, which sits in the status strip before the button that
 * centres the map on the party. It shows only while the game's adventure has a module, or is still loading.
 */
import { useMemo, type ReactNode } from 'react';
import { useAdventureBook } from '@/app';
import { IconButton } from '@/ui';
import type { RefereeData } from '../useReferee';
import { ADVENTURE_MODULE_ICON } from './icon';
import { adventureHasBook } from './offered';
import styles from './book.module.css';

export function StripTools({ data, children }: { data: RefereeData; children?: ReactNode }) {
  const open = useAdventureBook((s) => s.open && s.screen === 'play');
  const toggleInPlay = useAdventureBook((s) => s.toggleInPlay);
  const hasBook = useMemo(() => adventureHasBook(data.adventure), [data.adventure]);
  const offered = data.adventureLoading || data.adventureError !== null || hasBook;
  if (!offered && !children) return null;
  return (
    <span className={styles.stripTools}>
      {offered && (
        <IconButton
          icon={ADVENTURE_MODULE_ICON}
          label="Adventure module"
          tooltip="Adventure module"
          shortcut={['Shift', 'M']}
          pressed={open}
          size="sm"
          variant="ghost"
          onClick={toggleInPlay}
        />
      )}
      {children}
    </span>
  );
}
