/** The adventure module's contents: every page in order, levels under their dungeon, and the roster's names. */
import { forwardRef, useId } from 'react';
import type { AdventureBookPlace } from '@/app';
import { cx } from '@/ui';
import { entryId, type Book, type BookPage } from './model';
import { text } from './offered';
import styles from './book.module.css';

interface ContentsProps {
  book: Book;
  place: AdventureBookPlace;
  onGo: (place: AdventureBookPlace) => void;
  /** Draws the contents as a sheet over the page, for a narrow module. */
  sheet?: boolean;
  id?: string;
}

function PageLink({
  page,
  current,
  onGo,
}: {
  page: BookPage;
  current: boolean;
  onGo: ContentsProps['onGo'];
}) {
  return (
    <a
      href={`#${page.id}`}
      aria-current={current ? 'page' : undefined}
      onClick={(event) => {
        event.preventDefault();
        onGo({ page: page.id });
      }}
    >
      {page.label}
      {page.count !== null && (
        <>
          {' '}
          <span className={styles.tocNumber}>{page.count}</span>
        </>
      )}
      {page.secondary !== null && (
        <>
          {' '}
          <span className={styles.tocSecondary}>{page.secondary}</span>
        </>
      )}
    </a>
  );
}

export const Contents = forwardRef<HTMLElement, ContentsProps>(function Contents(
  { book, place, onGo, sheet = false, id },
  ref,
) {
  const titleId = useId();
  const items = [];
  for (let index = 0; index < book.pages.length; index += 1) {
    const page = book.pages[index];
    if (page === undefined || page.nested) continue;
    const current = page.id === place.page;
    // A dungeon's levels follow it in the page order.
    const levels: BookPage[] = [];
    for (
      let next = book.pages[index + 1];
      next?.nested === true;
      next = book.pages[index + 1 + levels.length]
    ) {
      levels.push(next);
    }
    items.push(
      <li key={page.id}>
        <PageLink page={page} current={current} onGo={onGo} />
        {page.kind === 'roster' && current && (
          <ul>
            {page.roster.map((person, at) => (
              <li key={`${person.id}-${at}`}>
                <a
                  href={`#${entryId.roster(person)}`}
                  onClick={(event) => {
                    event.preventDefault();
                    onGo({ page: page.id, entry: entryId.roster(person) });
                  }}
                >
                  {text(person.name)}
                </a>
              </li>
            ))}
          </ul>
        )}
        {levels.length > 0 && (
          <ul>
            {levels.map((level) => (
              <li key={level.id}>
                <PageLink page={level} current={level.id === place.page} onGo={onGo} />
              </li>
            ))}
          </ul>
        )}
      </li>,
    );
  }
  return (
    <nav
      ref={ref}
      id={id}
      aria-labelledby={titleId}
      className={cx(styles.contents, sheet && styles.contentsSheet)}
      data-testid="adventure-module-contents"
      data-keep-scroll=""
    >
      <p id={titleId} className={styles.contentsTitle}>
        Contents
      </p>
      <ul className={styles.toc}>{items}</ul>
    </nav>
  );
});
