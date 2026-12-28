import type { CampaignState } from '@bxvtt/shared/protocol';
import { useState } from 'react';
import { Banner, Button } from '@/ui';
import { describeProblem, underTitle, useNoReferee, useIsReferee, useTableStoreApi } from '@/app';
import { useCampaignOrder, useDeparture } from './useCampaign';
import styles from './campaign.module.css';

type Act = NonNullable<CampaignState['act']>;
export function actTitle({ kind, title, departure_only }: Act) {
  switch (kind) {
    case 'carry_on':
      return 'Carrying on';
    case 'undo':
      return title ? `Undoing the visit to ${title}` : 'Undoing this visit';
    case 'visit':
      return title ? `Visit to ${title}` : 'Starting a visit';
    default:
      return title ? `${departure_only ? 'Leaving' : 'Going on to'} ${title}` : 'Going on';
  }
}

export function FailedAct({ state, act }: { state: CampaignState; act: Act }) {
  const referee = useIsReferee();
  const noReferee = useNoReferee();
  const { retry } = useCampaignOrder(state);
  const { away } = useDeparture();
  const store = useTableStoreApi();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const resume = async () => {
    setBusy(true);
    try {
      store.getState().receiveTable(await retry(act.id, act.attempt));
    } catch (e) {
      setError(underTitle(describeProblem(e)));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={styles.failure}>
      <Banner
        tone="warning"
        announce="status"
        title={actTitle(act)}
        actions={
          (noReferee || (referee && act.may_retry)) && (
            <Button
              loading={busy}
              disabled={!act.may_retry}
              disabledReason={
                act.may_retry
                  ? null
                  : away
                    ? 'You stepped away.'
                    : 'You have no living character in the party.'
              }
              onClick={() => void resume()}
            >
              Try again
            </Button>
          )
        }
      >
        {busy ? 'Loading' : error || act.cause || 'The result is unknown.'}
      </Banner>
    </div>
  );
}
