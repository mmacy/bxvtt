import type { AdventureCheck } from '@bxvtt/shared/protocol';
import { Badge } from '@/ui';
import styles from './adventures.module.css';

const BADGES = {
  unfinishable: { label: 'Unfinishable', tone: 'danger' },
  not_checked: { label: 'Not checked', tone: 'warning' },
  some_gaps: { label: 'Some gaps', tone: 'warning' },
} as const;

/** The one badge of an adventure that something stands in the way of when it is played with no referee. */
export function CheckBadge({ verdict }: { verdict: AdventureCheck['verdict'] }) {
  const { label, tone } = BADGES[verdict];
  return <Badge tone={tone}>{label}</Badge>;
}

function sentences(check: AdventureCheck): string {
  if (check.verdict === 'unfinishable') return 'No party can complete a quest that ends this adventure.';
  const { needs_referee: count } = check;
  const gaps =
    count === 1
      ? '1 thing needs a referee. The game goes on without it.'
      : `${count} things need a referee. The game goes on without them.`;
  if (check.verdict === 'some_gaps') return gaps;
  const unchecked = 'This adventure is too large to tell whether a party can finish it.';
  return count === 0 ? unchecked : `${unchecked} ${gaps}`;
}

/** The badge with its reason, for the adventure's page. */
export function Check({ check }: { check: AdventureCheck }) {
  return (
    <div className={styles.check}>
      <CheckBadge verdict={check.verdict} />
      <p>{sentences(check)}</p>
    </div>
  );
}
