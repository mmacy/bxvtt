/** The Retainers page: paying the people who came back, hiring more, and who works for whom. */
import { useFocusRescue, usePlayerView } from '@/app';
import { Banner } from '@/ui';
import { Applicants } from './Applicants';
import { Employers } from './Employers';
import { usePlaceTitle, useTownServices } from './hooks';
import { PlaceHeader } from './parts';
import { SettlePanel, useSettlement } from './SettlePanel';
import styles from './Retainers.module.css';

export function Retainers() {
  const view = usePlayerView();
  const title = usePlaceTitle('retainers');
  const services = useTownServices();
  const settlement = useSettlement();
  // Someone else can settle up while the focus is in the panel. It then moves to the next panel's heading.
  const rescue = useFocusRescue();
  if (view === null) return null;
  return (
    <div className={styles.page}>
      <PlaceHeader icon="users" title={title} dense />
      <div ref={rescue} className={styles.settleSlot} data-town-settle="">
        <SettlePanel settlement={settlement} />
      </div>
      <p className="visually-hidden" role="status">
        {settlement.announcement}
      </p>
      {services.hire && view.town_hiring_ill_will === true && (
        <Banner tone="warning" announce="none">
          {`People in ${view.town_name || 'town'} are less willing to work for the party.`}
        </Banner>
      )}
      <div className={styles.layout}>
        {services.hire && <Applicants />}
        <Employers settling={settlement.due} />
      </div>
    </div>
  );
}
