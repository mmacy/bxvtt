import { useFocusRescue } from '@/app';
import { ChecklistPanel, ServicesPanel } from './Glance';
import type { Homecoming } from './homecoming';
import { OverloadNotice } from './OverloadNotice';
import { ReturnCard } from './ReturnCard';
import { SettleBanner } from './SettleBanner';
import { SpellBanner, hasSpellAdvice, useSpellAdvice } from './SpellAdvice';
import styles from './TownStage.module.css';

/**
 * The town square, in one column: what the party's return brought, what keeps the party in town, the places in town, and
 * the ready checklist.
 *
 * @param homecoming - The party's last return, while its card is open.
 */
export function Square({
  homecoming,
  onCloseReturn,
}: {
  homecoming: Homecoming | null;
  onCloseReturn: () => void;
}) {
  // The banner states the spell advice, so the checklist below names it without repeating it.
  const spellBanner = hasSpellAdvice(useSpellAdvice());
  // A card or a banner that goes with the focus in it hands the focus on.
  const rescue = useFocusRescue();
  return (
    <div ref={rescue} className={styles.square}>
      {homecoming !== null && <ReturnCard homecoming={homecoming} onClose={onCloseReturn} />}
      <OverloadNotice />
      <SettleBanner />
      <SpellBanner />
      <ServicesPanel />
      <ChecklistPanel spellBanner={spellBanner} />
    </div>
  );
}
