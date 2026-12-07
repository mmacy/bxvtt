/**
 * The adventure module's drawer, at every width: beside the map on a wide screen, and over the whole screen on a
 * phone. It shows the module once its adventure has loaded, a skeleton while it loads, and a banner when it fails.
 */
import { useRef, useState } from 'react';
import type { AdventureBookFocus, AdventureBookPlace, AdventureKeyTarget, ProblemMessage } from '@/app';
import { Banner, Button, Drawer, Icon, IconButton, SearchInput, Skeleton, useMediaQuery } from '@/ui';
import type { RefereeData } from '../useReferee';
import { BookView } from './Book';
import { headingId, type Book } from './model';
import { ADVENTURE_MODULE_ICON } from './icon';
import styles from './book.module.css';

export interface BookDrawerProps {
  open: boolean;
  onClose: () => void;
  /** The module, or `null` while its adventure loads or after it failed to load. */
  book: Book | null;
  /** The adventure's name, for the header while the module loads. */
  name: string;
  error: ProblemMessage | null;
  onRetry: () => void;
  data: RefereeData;
  start: AdventureBookPlace;
  startScroll?: number;
  focus: AdventureBookFocus;
  request?: { place: AdventureBookPlace | null; count: number };
  onPlace?: (place: AdventureBookPlace, scroll: number) => void;
  onShowInKey?: (target: AdventureKeyTarget) => void;
  /** Runs as the drawer closes, before focus returns to the opener. See the kit's `Drawer`. */
  onCloseAutoFocus?: (event: Event) => void;
}

/** The header and body the module shows before it has its pages. */
function Waiting({
  name,
  error,
  onRetry,
}: {
  name: string;
  error: ProblemMessage | null;
  onRetry: () => void;
}) {
  return (
    <div className={styles.book}>
      <div className={styles.head}>
        <div className={styles.running}>
          <Icon name={ADVENTURE_MODULE_ICON} size={18} className={styles.runningIcon} />
          <p className={styles.runningText}>{name}</p>
        </div>
        {/* The tools show as they will once the pages arrive, unavailable until then (4.6). */}
        <div className={styles.tools}>
          <IconButton icon="arrow-left" label="Back" variant="ghost" disabled />
          <IconButton icon="arrow-right" label="Forward" variant="ghost" disabled />
          <SearchInput
            wrapperClassName={styles.search}
            className={styles.searchInput}
            placeholder="Find in this adventure"
            aria-label="Find in the adventure module"
            value=""
            onValueChange={() => undefined}
            disabled
          />
        </div>
      </div>
      {error !== null ? (
        <div className={styles.problem}>
          <Banner
            tone="danger"
            title="Couldn't load the adventure module"
            actions={
              <Button size="sm" onClick={onRetry}>
                Try again
              </Button>
            }
          >
            {error.detail}
          </Banner>
        </div>
      ) : (
        <div className={styles.page} role="status" aria-label="Loading the adventure module">
          <div className={styles.skeleton}>
            <Skeleton width="40%" height="var(--text-3xl)" />
            <Skeleton lines={4} />
            <Skeleton lines={6} />
          </div>
        </div>
      )}
    </div>
  );
}

export function BookDrawer({
  open,
  onClose,
  book,
  name,
  error,
  onRetry,
  data,
  start,
  startScroll,
  focus,
  request,
  onPlace,
  onShowInKey,
  onCloseAutoFocus,
}: BookDrawerProps) {
  const phone = useMediaQuery('(max-width: 639px)');
  const inputRef = useRef<HTMLInputElement>(null);
  // A module that opens before its adventure loads takes focus when its pages arrive.
  const [waited, setWaited] = useState(false);
  if (open && book === null && !waited) setWaited(true);
  else if (!open && waited) setWaited(false);
  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Adventure module"
      closeLabel="Close the adventure module"
      onCloseAutoFocus={onCloseAutoFocus}
      hideTitle
      flush
      dimmed={false}
      width={phone ? '100vw' : 'min(900px, 92vw)'}
      initialFocus={
        book === null
          ? undefined
          : focus === 'heading'
            ? { selector: `#${headingId(start.page, start.entry)}` }
            : inputRef
      }
      className={styles.drawer}
    >
      {book === null ? (
        <Waiting name={name} error={error} onRetry={onRetry} />
      ) : (
        <BookView
          book={book}
          data={data}
          start={start}
          startScroll={startScroll}
          focus={focus}
          request={request}
          inputRef={inputRef}
          claimFocus={waited}
          onPlace={onPlace}
          onShowInKey={onShowInKey}
        />
      )}
    </Drawer>
  );
}
