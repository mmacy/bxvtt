import type { CampaignState } from '@bxvtt/shared/protocol';
import { useState } from 'react';
import { describeProblem, underTitle, useGame, useGiveOrder, useTableId, useTableStoreApi } from '@/app';
import { Button, ConfirmDialog, Dialog } from '@/ui';
import { returnToLobbyConfirm } from '@/features/table/returnToLobby';
import { LoadAdventures } from './LoadAdventures';
import { Lines } from './Question';
import { useCampaign, useCampaignOrder } from './useCampaign';

export function ReturnToLobby({ close, danger }: { close: () => void; danger?: boolean }) {
  const table = useTableId();
  const campaign = useCampaign();
  const game = useGame();
  const order = useGiveOrder();
  const [error, setError] = useState('');
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      {...returnToLobbyConfirm(!!campaign?.lasting, !!campaign && !!game?.ended)}
      tone={danger ? 'danger' : 'primary'}
      refusal={error}
      onConfirm={async () => {
        try {
          await order((api) => api.endGame(table));
        } catch (e) {
          setError(underTitle(describeProblem(e)));
          return false;
        }
      }}
    />
  );
}

export function GoOn({ state, close }: { state: CampaignState; close: () => void }) {
  const { ask } = useCampaignOrder(state);
  const store = useTableStoreApi();
  const [error, setError] = useState('');
  const choice = state.going_on;
  if (!choice) return null;
  if (state.adventures_pending || choice.leave.length)
    return (
      <Dialog
        open
        size="sm"
        title="Go on with this party?"
        onOpenChange={(open) => {
          if (!open) close();
        }}
        footer={<Button onClick={close}>Cancel</Button>}
      >
        {state.adventures_pending ? <LoadAdventures gameNumber={state.game_number} /> : choice.leave[0]}
      </Dialog>
    );
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title="Go on with this party?"
      confirmLabel="Go on"
      refusal={error}
      onConfirm={async () => {
        try {
          const result = await ask(undefined, choice.version);
          if (result.game_number === state.game_number && !result.campaign?.act) {
            store.getState().receiveTable(result);
            setError('The question changed.');
            return false;
          }
        } catch (e) {
          setError(underTitle(describeProblem(e)));
          return false;
        }
      }}
    >
      <Lines losses={choice.losses} />
    </ConfirmDialog>
  );
}
