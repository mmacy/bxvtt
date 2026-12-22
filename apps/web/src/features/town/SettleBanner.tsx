import { useParty } from '@/app';
import { Banner, Button } from '@/ui';
import { usePartyAccess } from './hooks';
import { settleSummary, waitingToSettle } from './hiring';
import { useTownUi } from './townUi';

/** The reminder at the top of the square while retainers wait for the party to settle up. It opens their page. */
export function SettleBanner() {
  const waiting = waitingToSettle(useParty());
  const access = usePartyAccess('settle_retainers');
  const setSection = useTownUi((s) => s.setSection);
  if (waiting.length === 0) return null;
  const open = () => setSection('retainers', null, null);
  return (
    <Banner
      tone="warning"
      announce="none"
      icon="coins"
      title="Settle up before you leave town"
      actions={
        access.allowed ? (
          <Button size="sm" variant="primary" onClick={open}>
            Settle up
          </Button>
        ) : (
          <Button size="sm" variant="secondary" aria-label="View retainers" onClick={open}>
            View
          </Button>
        )
      }
    >
      {settleSummary(waiting)}
    </Banner>
  );
}
