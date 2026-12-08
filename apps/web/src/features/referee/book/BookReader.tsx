/**
 * What the adventure module shows, in the pane or the drawer: its pages once the adventure has loaded, a skeleton
 * while it loads, and a banner when it fails.
 */
import type { RefObject } from 'react';
import type { AdventureBookFocus, AdventureBookPlace, AdventureKeyTarget, ProblemMessage } from '@/app';
import { Banner, Button, IconButton, SearchInput, Skeleton, cx } from '@/ui';
import type { RefereeData } from '../useReferee';
import { BookView } from './Book';
import { BookRunning, type BookChrome } from './Running';
import type { Book } from './model';
import styles from './book.module.css';

export interface BookReaderProps {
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
  inputRef: RefObject<HTMLInputElement | null>;
  chrome: BookChrome;
  onPlace?: (place: AdventureBookPlace, scroll: number) => void;
  onShowInKey?: (target: AdventureKeyTarget) => void;
}

/** The header and body the module shows before it has its pages. */
function Waiting({
  name,
  error,
  onRetry,
  chrome,
}: {
  name: string;
  error: ProblemMessage | null;
  onRetry: () => void;
  chrome: BookChrome;
}) {
  return (
    <div className={styles.book}>
      <div className={cx(styles.head, chrome.form === 'pane' && styles.paneHead)}>
        <BookRunning title={name} chrome={chrome} />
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

export function BookReader({
  book,
  name,
  error,
  onRetry,
  data,
  start,
  startScroll,
  focus,
  request,
  inputRef,
  chrome,
  onPlace,
  onShowInKey,
}: BookReaderProps) {
  if (book === null) return <Waiting name={name} error={error} onRetry={onRetry} chrome={chrome} />;
  return (
    <BookView
      book={book}
      data={data}
      start={start}
      startScroll={startScroll}
      focus={focus}
      request={request}
      inputRef={inputRef}
      // The pane has no dialog to place focus, and the drawer's placement can come before the pages do.
      claimFocus
      chrome={chrome}
      onPlace={onPlace}
      onShowInKey={onShowInKey}
    />
  );
}
