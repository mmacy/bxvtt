import type { CampaignState } from '@bxvtt/shared/protocol';
import { useRef, useState } from 'react';
import { describeProblem, underTitle, useTableStoreApi } from '@/app';
import { Button, Dialog } from '@/ui';
import { Lines } from './Question';
import { undoLine } from './choices';
import { useCampaignOrder } from './useCampaign';
import styles from './campaign.module.css';

export function UndoVisit({ state, close }: { state: CampaignState; close: () => void }) {
  const { undo } = useCampaignOrder(state);
  const store = useTableStoreApi();
  const cancel = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const visit = state.visit;
  if (!visit?.may_undo) return null;
  const confirm = async () => {
    setSending(true);
    try {
      const result = await undo(visit.version);
      if (result.campaign?.game_number === state.game_number && !result.campaign.question) {
        store.getState().receiveTable(result);
        setError('The question changed.');
      } else close();
    } catch (e) {
      setError(underTitle(describeProblem(e)));
    } finally {
      setSending(false);
    }
  };
  return (
    <Dialog
      open
      hideClose
      size="sm"
      title={`Undo this visit to ${visit.adventure.listing.name}?`}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      initialFocus={cancel}
      footer={
        <>
          <Button ref={cancel} onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" loading={sending} onClick={() => void confirm()}>
            Undo visit
          </Button>
        </>
      }
    >
      <div aria-live="polite" className={styles.lines}>
        <span>{undoLine(visit.entry)}</span>
        <Lines losses={visit.losses} />
      </div>
      {error && (
        <p role="alert" className={styles.problem}>
          {error}
        </p>
      )}
    </Dialog>
  );
}
