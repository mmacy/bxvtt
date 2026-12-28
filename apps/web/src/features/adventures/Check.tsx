import type { AdventureCheck } from '@bxvtt/shared/protocol';
import { Badge } from '@/ui';
import styles from './adventures.module.css';

const BADGES = {
  unfinishable: { label: 'Unfinishable', tone: 'danger' },
  not_checked: { label: 'Not checked', tone: 'warning' },
  some_gaps: { label: 'Some gaps', tone: 'warning' },
} as const;

/** The highest priority verdict for play with no referee. */
export function CheckBadge({ verdict }: { verdict: AdventureCheck['verdict'] }) {
  const { label, tone } = BADGES[verdict];
  return <Badge tone={tone}>{label}</Badge>;
}

function sentences(check: AdventureCheck): string | null {
  if (check.verdict === 'unfinishable') return null;
  const { needs_referee: count } = check;
  const lines = [];
  if (check.verdict === 'not_checked') {
    lines.push('The adventure is too large to check in full.');
  }
  if (count > 0) {
    lines.push(count === 1 ? '1 thing needs a referee.' : `${count} things need a referee.`);
  }
  return lines.join(' ');
}

/** The badge with its reason, for the adventure's page. */
export function Check({ check }: { check: AdventureCheck }) {
  const reason = sentences(check);
  return (
    <div className={styles.check}>
      <CheckBadge verdict={check.verdict} />
      {reason && <p>{reason}</p>}
    </div>
  );
}
