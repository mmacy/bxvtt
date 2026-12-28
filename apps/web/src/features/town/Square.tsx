import { useFocusRescue } from '@/app';
import { ChecklistPanel, ServicesPanel } from './Glance';
import type { Homecoming } from './homecoming';
import { OverloadNotice } from './OverloadNotice';
import { ReturnCard } from './ReturnCard';
import { SettleBanner } from './SettleBanner';
import { SpellBanner } from './SpellAdvice';
import styles from './TownStage.module.css';

/** Nobody died on the way home, as one value that never changes. */
const NOBODY: readonly { id: string }[] = [];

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
  // A card or a banner that goes with the focus in it hands the focus on.
  const rescue = useFocusRescue();
  return (
    <div ref={rescue} className={styles.square}>
      {homecoming !== null && <ReturnCard homecoming={homecoming} onClose={onCloseReturn} />}
      <OverloadNotice />
      <SettleBanner />
      <SpellBanner />
      <ServicesPanel />
      <ChecklistPanel told={homecoming?.dead ?? NOBODY} />
    </div>
  );
}
