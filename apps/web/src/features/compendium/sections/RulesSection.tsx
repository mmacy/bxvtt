import { EntryLink } from '../Parts';
import { RULE_PAGES } from '../rulesText';
import styles from '../sections.module.css';
import { SectionShell } from './common';

/** The pages of rules prose, which no catalog holds. */
export function RulesSection() {
  return (
    <SectionShell section="rules">
      <ul className={styles.nameGrid}>
        {RULE_PAGES.map((page) => (
          <li key={page.id}>
            <EntryLink kind="rules" id={page.id} tone="quiet">
              {page.title}
            </EntryLink>
          </li>
        ))}
      </ul>
    </SectionShell>
  );
}
