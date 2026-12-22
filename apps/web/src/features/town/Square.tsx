import { ActivityPanel, BusinessPanel, ChecklistPanel, ServicesPanel } from './Glance';
import { RoadPanel } from './Road';
import { SettleBanner } from './SettleBanner';
import { SpellBanner, hasSpellAdvice, useSpellAdvice } from './SpellAdvice';
import styles from './TownStage.module.css';

/**
 * The town square: the places in town and the ready checklist, then the road out, the party's business, and what
 * the table just did. In one column, the order reads shop, check readiness, leave.
 */
export function Square() {
  // The banner states the spell advice, so the checklist below names it without repeating it.
  const spellBanner = hasSpellAdvice(useSpellAdvice());
  return (
    <div className={styles.squareWrap}>
      <SettleBanner />
      <SpellBanner />
      <div className={styles.square}>
        <div className={styles.column}>
          <ServicesPanel />
          <ChecklistPanel spellBanner={spellBanner} />
        </div>
        <div className={styles.column}>
          <RoadPanel />
          <BusinessPanel />
          <ActivityPanel />
        </div>
      </div>
    </div>
  );
}
