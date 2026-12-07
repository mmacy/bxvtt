import type { AdventureProblem } from '@bxvtt/shared/protocol';
import { useId, useState } from 'react';
import { FullMessage, LinkButton } from '@/ui';
import styles from './UploadBanner.module.css';

/** How many problems the list shows before the referee asks for the rest. */
export const PROBLEMS_SHOWN = 8;

export interface RefusedAdventureProps {
  /** The name of the file the referee chose. */
  fileName: string;
  /** The problems, each with its place, or none when the game service sent no list. */
  problems: AdventureProblem[];
  /** How many problems the list leaves out. */
  problemsMore: number;
  /** The game service's whole message, as it sent it. */
  engineDetail: string;
}

/** What the referee does about a refused file, with no count, because the list shows how many problems there are. */
function sentence(fileName: string, problems: number): string {
  if (problems === 0) return `Fix ${fileName}, or ask its author for a corrected copy.`;
  return problems === 1
    ? `${fileName} has a problem. Fix the file, or ask its author for a corrected copy.`
    : `${fileName} has problems. Fix the file, or ask its author for a corrected copy.`;
}

/**
 * The body of the banner for an adventure file that the game service refused: what to do, each problem with its
 * place, and the game service's whole message under "Full message". With no list of problems, the message is the
 * only detail, so it starts open.
 */
export function RefusedAdventure({ fileName, problems, problemsMore, engineDetail }: RefusedAdventureProps) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const long = problems.length > PROBLEMS_SHOWN;
  const shown = long && !open ? problems.slice(0, PROBLEMS_SHOWN) : problems;
  let toggle = problemsMore > 0 ? `Show first ${problems.length}` : `Show all ${problems.length}`;
  if (open) toggle = 'Show fewer';
  return (
    <>
      <p className={styles.sentence}>{sentence(fileName, problems.length + problemsMore)}</p>
      {problems.length > 0 && (
        <ol id={listId} aria-label="Problems" className={styles.list}>
          {shown.map((problem, index) => (
            <li key={index}>
              {problem.place !== null && <bdi className={styles.place}>{problem.place}</bdi>}
              {problem.place !== null && ': '}
              {problem.message}
            </li>
          ))}
        </ol>
      )}
      {problemsMore > 0 && (!long || open) && (
        <p className={styles.more}>
          {problemsMore === 1
            ? "1 more problem isn't listed."
            : `${problemsMore} more problems aren't listed.`}
        </p>
      )}
      {long && (
        <LinkButton
          className={styles.toggle}
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((value) => !value)}
        >
          {toggle}
        </LinkButton>
      )}
      <FullMessage message={engineDetail} defaultOpen={problems.length === 0} />
    </>
  );
}
