/** The find's results: a list the find field controls, each row a page or an entry with its text around the match. */
import { MarkedText } from '../sections/TextMarks';
import type { FindAnswer, FindResult } from './find';
import styles from './book.module.css';

export const RESULTS_ID = 'adventure-module-results';

/** The ID of a result's row, which the find field names as its active descendant. */
export function resultId(index: number): string {
  return `${RESULTS_ID}-${index}`;
}

/** What the count line says: "12 results", "1 result", or that nothing matched. */
export function countText(answer: FindAnswer, query: string): string {
  if (answer.total === 0) return `No results for “${query.trim()}”`;
  return answer.total === 1 ? '1 result' : `${answer.total} results`;
}

interface ResultsProps {
  answer: FindAnswer;
  query: string;
  terms: readonly string[];
  active: number;
  onHover: (index: number) => void;
  onChoose: (result: FindResult) => void;
}

export function Results({ answer, query, terms, active, onHover, onChoose }: ResultsProps) {
  if (answer.total === 0) {
    return <p className={styles.none}>{countText(answer, query)}</p>;
  }
  return (
    <div className={styles.results}>
      <p className={styles.count}>
        <b>{answer.total}</b> {answer.total === 1 ? 'result' : 'results'}
      </p>
      <div id={RESULTS_ID} role="listbox" aria-label="Results" className={styles.resultList}>
        {answer.results.map((result, index) => (
          <div
            key={result.entry.key}
            id={resultId(index)}
            role="option"
            aria-selected={index === active}
            className={styles.result}
            onMouseMove={() => {
              if (index !== active) onHover(index);
            }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onChoose(result)}
          >
            {result.entry.pageLabel !== null && (
              <span className={styles.resultPage}>{result.entry.pageLabel}</span>
            )}
            <span className={styles.resultTitle}>
              <MarkedText text={result.entry.title} highlight={terms} />
              {result.entry.secondary !== null && (
                <span className={styles.resultSecondary}>{result.entry.secondary}</span>
              )}
            </span>
            {result.snippet !== '' && (
              <span className={styles.snippet}>
                <MarkedText text={result.snippet} highlight={terms} />
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
