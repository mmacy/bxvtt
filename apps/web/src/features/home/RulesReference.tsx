import { Suspense, lazy, useState } from 'react';
import { NoTableProvider, formatShortcut, useAction, useShortcut, useTableUi } from '@/app';
import { Button, useMediaQuery } from '@/ui';
import styles from './home.module.css';

// The compendium is large, so it loads the first time someone opens it.
const Compendium = lazy(() =>
  import('@/features/compendium').then((module) => ({ default: module.Compendium })),
);
export interface RulesReferenceProps {
  /** Set it on a screen outside any table, such as the home page, so the compendium has a table to read. */
  away?: boolean;
}

/**
 * The page header's "Rules reference" button, with the compendium it opens and the `B` shortcut. The first
 * page, an adventure's page, the party step, and the lobby render it, and a visitor with no profile can open it too. The
 * play screen has its own in the tool rail and the table menu.
 */
export function RulesReference({ away = false }: RulesReferenceProps) {
  const open = useTableUi((s) => s.compendiumOpen);
  const entry = useTableUi((s) => s.compendiumEntry);
  const setOpen = useTableUi((s) => s.setCompendiumOpen);
  const openCompendium = useTableUi((s) => s.openCompendium);
  const toggle = useTableUi((s) => s.toggleCompendium);
  const iconOnly = useMediaQuery('(max-width: 480px)');
  // The compendium loads every catalog shortly after it mounts, so it mounts on first use.
  const [used, setUsed] = useState(open);
  if (open && !used) setUsed(true);

  useShortcut({ id: 'page.compendium', keys: 'b', label: 'Rules reference', run: toggle });
  useAction({
    id: 'page.compendium',
    label: 'Rules reference',
    icon: 'book',
    shortcut: 'b',
    run: () => openCompendium(),
  });

  const book = used ? (
    <Suspense fallback={null}>
      <Compendium open={open} onOpenChange={setOpen} entry={entry} />
    </Suspense>
  ) : null;
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        icon="book"
        shortcut={formatShortcut('b')}
        className={styles.rulesButton}
        tooltip={iconOnly ? 'Rules reference' : undefined}
        onClick={() => openCompendium()}
      >
        {/* At phone width the header shows the book alone, and the name stays for assistive technology. */}
        <span className={styles.narrowHidden}>Rules reference</span>
      </Button>
      {away ? <NoTableProvider>{book}</NoTableProvider> : book}
    </>
  );
}
