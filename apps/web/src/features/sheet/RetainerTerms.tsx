import type { MemberView } from '@bxvtt/shared/bxapi';
import { capitalizeFirst, formatCopper, shareShort, wagePhrase } from '@bxvtt/shared/text';
import styles from './people.module.css';

/**
 * What a retainer works for and what the party owes them, as one line of labels and values. Everyone at the table sees
 * the terms, as the player view shows them to everyone.
 */
export function RetainerTerms({ terms }: { terms: NonNullable<MemberView['retainer']> }) {
  const rows: Array<[label: string, value: string]> = [
    ['Wage', capitalizeFirst(wagePhrase(terms.wage_cp_per_day))],
    ['Treasure', capitalizeFirst(shareShort(terms.treasure_share_pct))],
  ];
  if (terms.owed_cp > 0) rows.push(['Owed', formatCopper(terms.owed_cp)]);
  return (
    <dl className={styles.terms} aria-label="Terms">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
