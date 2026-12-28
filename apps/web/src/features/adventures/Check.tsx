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

function sentences(check: AdventureCheck, mapped: boolean): string | null {
  if (check.verdict === 'unfinishable') {
    return mapped ? null : 'No party can complete a quest that ends this adventure.';
  }
  const { needs_referee: count } = check;
  const lines = [];
  if (check.verdict === 'not_checked') {
    lines.push('The adventure is too large to check in full.');
  }
  if (count > 0) {
    lines.push(count === 1 ? '1 thing needs a referee.' : `${count} things need a referee.`);
    if (!mapped) lines.push(count === 1 ? 'The game goes on without it.' : 'The game goes on without them.');
  }
  return lines.join(' ');
}

/** The badge with its reason, for the adventure's page. */
export function Check({ check, mapped }: { check: AdventureCheck; mapped: boolean }) {
  const reason = sentences(check, mapped);
  return (
    <div className={styles.check}>
      <CheckBadge verdict={check.verdict} />
      {reason && <p>{reason}</p>}
    </div>
  );
}
