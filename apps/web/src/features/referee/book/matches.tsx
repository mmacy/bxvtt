/**
 * The current match of the find on an open page. Each text on the page sits in a {@link MatchOwner} with an ID
 * unique on the page. The module reads the page's marks in order to count them, and names the current match by the
 * text it is in and its index among that text's matches. The text then draws that match as the current one itself,
 * through the kit's `Prose` and `Mark`.
 */
import { createContext, useContext, type ReactNode } from 'react';
import styles from './book.module.css';

/** The current match: the text it is in, and its index among that text's matches. */
export interface CurrentMatch {
  owner: string;
  index: number;
}

const CurrentMatchContext = createContext<CurrentMatch | null>(null);

export const CurrentMatchProvider = CurrentMatchContext.Provider;

/** The index of the current match among a text's matches, or `undefined` when the current match is elsewhere. */
export function useCurrentMatch(owner: string): number | undefined {
  const current = useContext(CurrentMatchContext);
  return current !== null && current.owner === owner ? current.index : undefined;
}

/** Marks the text inside it as one owner of matches. It draws no box of its own. */
export function MatchOwner({ id, children }: { id: string; children: ReactNode }) {
  return (
    <span data-match-owner={id} className={styles.owner}>
      {children}
    </span>
  );
}

/** A match drawn on the page: its first mark, and where it belongs. */
export interface DrawnMatch {
  mark: HTMLElement;
  owner: string;
  index: number;
}

/**
 * The matches drawn inside an element, in reading order. A match that a line break splits is drawn as two marks,
 * and the second has `data-continued`, so it counts once.
 */
export function drawnMatches(root: HTMLElement): DrawnMatch[] {
  const matches: DrawnMatch[] = [];
  const counts = new Map<string, number>();
  for (const mark of root.querySelectorAll<HTMLElement>('mark:not([data-continued])')) {
    const owner = mark.closest<HTMLElement>('[data-match-owner]')?.dataset['matchOwner'] ?? '';
    const index = counts.get(owner) ?? 0;
    counts.set(owner, index + 1);
    matches.push({ mark, owner, index });
  }
  return matches;
}
