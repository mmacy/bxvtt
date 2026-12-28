import { useRulePages } from '../catalogs';
import { EntryLink } from '../Parts';
import type { RulePage } from '../rulesText';
import styles from '../sections.module.css';
import { SectionShell } from './common';

/** The pages of rules prose, which no catalog holds, and those of the wilderness under their own heading. */
export function RulesSection() {
  const { pages } = useRulePages();
  const groups = [...new Set(pages.flatMap((page) => page.group ?? []))];
  return (
    <SectionShell section="rules">
      <PageList pages={pages.filter((page) => page.group === undefined)} />
      {groups.map((group) => (
        <section key={group} className={styles.group} aria-label={group}>
          <h3 className={styles.groupTitle}>{group}</h3>
          <PageList pages={pages.filter((page) => page.group === group)} />
        </section>
      ))}
    </SectionShell>
  );
}

function PageList({ pages }: { pages: readonly RulePage[] }) {
  return (
    <ul className={styles.nameGrid}>
      {pages.map((page) => (
        <li key={page.id}>
          <EntryLink kind="rules" id={page.id} tone="quiet">
            {page.title}
          </EntryLink>
        </li>
      ))}
    </ul>
  );
}
