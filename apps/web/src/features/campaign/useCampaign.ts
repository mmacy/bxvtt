import type { CampaignState, GoOnRequest, QuestionAnswer, TableDetail } from '@bxvtt/shared/protocol';
import { getApi, personAt, useAway, useGiveOrder, useTableDetail, useTableId, useTableUser } from '@/app';
import { useRestoreCard } from '@/features/saves/RestoreCard';
import { blocked, pendingReason } from './choices';

export function useCampaign() {
  const table = useTableDetail();
  return table?.kind === 'no_referee' ? table.campaign : undefined;
}

export function useDeparture() {
  const state = useCampaign();
  const me = useTableUser()?.id;
  const table = useTableDetail();
  const away = useAway().has(me ?? '');
  const restore = useRestoreCard()?.question;
  const pending =
    restore && table
      ? `${restore.user_id === me ? 'You' : personAt(table, restore.user_id)} already asked to restore a save.`
      : pendingReason(state?.question);
  return {
    state,
    away,
    pending,
    offered: state?.going_on?.can === true,
    reason: state ? blocked(state, away, pending) : null,
  };
}

export function useCampaignOrder(state: CampaignState) {
  const table = encodeURIComponent(useTableId());
  const order = useGiveOrder();
  const post = (path: string, body: GoOnRequest | QuestionAnswer) =>
    order(() => getApi().request<TableDetail>('POST', `/api/tables/${table}/${path}`, { body }));
  const game_number = state.game_number;
  return {
    ask: (adventure: string, version: string) => post('campaign/go-on', { game_number, adventure, version }),
    answer: (id: string, version: string, answer: QuestionAnswer['answer']) =>
      post(`questions/${encodeURIComponent(id)}/answers`, { game_number, version, answer }),
  };
}

export function adventuresPath(id: string) {
  return `/tables/${id}?adventures`;
}
