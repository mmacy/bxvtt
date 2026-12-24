import { useParty, usePlayerView } from '@/app';
import { Banner, Button } from '@/ui';
import { usePartyAccess, useTownServices } from './hooks';
import { retainersInService, settleSummary, waitingToSettle } from './hiring';
import { useTownUi } from './townUi';

/**
 * The reminder at the top of the square while retainers wait for the party to settle up. It opens their page. In a town with
 * no hiring hall, whose card would open that page, it also shows while the party still owes someone it has settled up with.
 */
export function SettleBanner() {
  const party = useParty();
  const { hire } = useTownServices();
  const canPay = usePlayerView()?.town_settle_rejections?.length === 0;
  const waiting = waitingToSettle(party);
  const owed =
    hire || !canPay ? [] : retainersInService(party).filter((member) => member.retainer.owed_cp > 0);
  const listed = waiting.length > 0 ? waiting : owed;
  const access = usePartyAccess('settle_retainers');
  const setSection = useTownUi((s) => s.setSection);
  if (listed.length === 0) return null;
  const open = () => setSection('retainers');
  return (
    <Banner
      tone="warning"
      announce="none"
      icon="coins"
      title={waiting.length > 0 ? 'Settle up before you leave town' : undefined}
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
      {settleSummary(listed)}
    </Banner>
  );
}
