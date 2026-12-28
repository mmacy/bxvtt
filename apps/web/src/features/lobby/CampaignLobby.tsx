import type { CampaignState, CampaignAdventure, TableDetail } from '@bxvtt/shared/protocol';
import { useState } from 'react';
import { describeProblem, getApi, underTitle, useGiveOrder, useTableId, useTableStoreApi } from '@/app';
import { Badge, Checkbox, ConfirmDialog, Panel } from '@/ui';
import { useSaveList } from './LobbySaves';
import styles from './lobby.module.css';

export function historyBadge(a: CampaignAdventure) {
  if (a.starts_over) return 'Starts over';
  if (a.status === 'won') return 'Won';
  if (a.status === 'unfinished') return 'Unfinished';
  if (a.opened) return 'Always shown';
  return null;
}

export function PlayerAdventures({ state }: { state: CampaignState }) {
  if (!state.adventures.length) return null;
  return (
    <Panel title="Adventures">
      <ul className={styles.checks}>
        {state.adventures.map((a) => {
          const label = historyBadge(a);
          return (
            <li key={a.listing.id} className={styles.check}>
              {a.listing.name}
              {label && <Badge tone={a.status === 'won' ? 'success' : 'neutral'}>{label}</Badge>}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function useChangeParty(state: CampaignState) {
  const id = useTableId();
  const order = useGiveOrder();
  const store = useTableStoreApi();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const change = async (choice?: CampaignAdventure, published?: boolean) => {
    setBusy(true);
    setError('');
    const path = choice ? '/adventures/' + encodeURIComponent(choice.listing.id) : '';
    try {
      const table = await order(() =>
        getApi().request<TableDetail>(
          choice ? 'PUT' : 'DELETE',
          `/api/tables/${encodeURIComponent(id)}/campaign${path}`,
          { body: { game_number: state.game_number, published } },
        ),
      );
      store.getState().receiveTable(table);
      return true;
    } catch (e) {
      setError(underTitle(describeProblem(e)));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { change, busy, error };
}

export function Publish({ state, choice }: { state: CampaignState; choice: CampaignAdventure }) {
  const { change, busy, error } = useChangeParty(state);
  return (
    <div className={styles.publish}>
      <Checkbox
        label="Show to players"
        checked={!!choice.published}
        disabled={busy}
        onCheckedChange={(checked) => void change(choice, checked)}
      />
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function NewParty({ state, close }: { state: CampaignState; close: () => void }) {
  const { change, error } = useChangeParty(state);
  const saves = useSaveList();
  return (
    <ConfirmDialog
      open
      title="Start a new party?"
      confirmLabel="New party"
      tone="danger"
      onOpenChange={(open) => {
        if (!open) close();
      }}
      description={state.lost ? undefined : 'You give up this party and its progress in every adventure.'}
      refusal={error}
      onConfirm={() => change()}
    >
      {saves?.length ? (
        <p className={styles.note}>Your saves stay. You can use each for a separate game.</p>
      ) : undefined}
    </ConfirmDialog>
  );
}
