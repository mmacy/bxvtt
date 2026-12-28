import type { CampaignState, CarryPreview, QuestionAnswer, TableDetail } from '@bxvtt/shared/protocol';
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
    undoReason: away
      ? 'You stepped away.'
      : state && !state.may_ask
        ? 'You have no living character in the party.'
        : pending,
    offered: state?.going_on?.can === true,
    reason: state ? blocked(state, away, pending) : null,
  };
}

export function useCampaignOrder(state: CampaignState) {
  const table = encodeURIComponent(useTableId());
  const order = useGiveOrder();
  const post = <T = TableDetail>(path: string, body: object) =>
    order(() => getApi().request<T>('POST', `/api/tables/${table}/${path}`, { body }));
  const game_number = state.game_number;
  return {
    ask: (adventure: string | undefined, version: string) =>
      post(state.lasting && !state.visit ? 'campaign/visits' : 'campaign/go-on', {
        game_number,
        adventure,
        version,
      }),
    undo: (version: string) => post('campaign/undo', { game_number, version }),
    preview: (character_ids: string[], revision: number) =>
      post<CarryPreview>('campaign/carry-on/preview', { game_number, character_ids, revision }),
    carry: (character_ids: string[], revision: number, version: string) =>
      post<CarryPreview | TableDetail>('campaign/carry-on', {
        game_number,
        character_ids,
        revision,
        version,
      }),
    retry: (id: string, attempt: number) =>
      post(`acts/${encodeURIComponent(id)}/retry`, { game_number, attempt }),
    answer: (id: string, version: string, answer: QuestionAnswer['answer']) =>
      post(`questions/${encodeURIComponent(id)}/answers`, { game_number, version, answer }),
  };
}

export function adventuresPath(id: string) {
  return `/tables/${id}?adventures`;
}
