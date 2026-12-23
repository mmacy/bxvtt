import { Banner } from '@/ui';
import type { AdventureProblem } from './addProblems';

/** Says why an adventure wasn't added, a dungeon wasn't rolled, or a game didn't start. */
export function ProblemBanner({ problem, onDismiss }: { problem: AdventureProblem; onDismiss?: () => void }) {
  return (
    <Banner tone="warning" title={problem.title} onDismiss={onDismiss} dismissLabel="Close">
      {problem.text}
      {problem.forAuthor && (
        <>
          <br />
          To see each problem, add the file at a table you referee.
        </>
      )}
    </Banner>
  );
}
