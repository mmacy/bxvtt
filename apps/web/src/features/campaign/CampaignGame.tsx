import type { CampaignServerMessage, CampaignMessage, CampaignQuestion } from '@bxvtt/shared/protocol';
import { joinList } from '@bxvtt/shared/text';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTableId, useGame, type TableStore } from '@/app';

import { Spinner, toast } from '@/ui';
import { NextAdventure, type Refusal } from './NextAdventure';
import { Changed } from './Question';
import { useCampaign } from './useCampaign';
import styles from './campaign.module.css';

interface End {
  question: CampaignQuestion;
  ended: NonNullable<CampaignMessage['ended']>;
}

// The table session dispatches through receive. Campaign frames carry only the
// reader's part of the table and can arrive before the game screen mounts.
export function useCampaignMessages(store: TableStore | null) {
  const [end, setEnd] = useState<End>();
  useLayoutEffect(() => {
    if (!store) return;
    const { receive } = store.getState();
    let previous = store.getState().table?.campaign?.question;
    store.setState({
      receive(message: CampaignServerMessage) {
        if (message.type !== 'campaign') {
          receive(message);
          return;
        }
        const { table } = store.getState();
        if (!table) return;
        const { campaign, ended } = message;
        if (ended && previous?.id === ended.id) setEnd({ question: previous, ended });
        previous = campaign.question ?? (campaign.act?.status === 'pending' ? previous : null);
        store.setState({ table: { ...table, campaign } });
      },
    });
    return () => store.setState({ receive });
  }, [store]);
  return end;
}

export function CampaignGame({ end, children }: { end: End | undefined; children: ReactNode }) {
  const id = useTableId();
  const campaign = useCampaign();
  const game = useGame();

  const navigate = useNavigate();
  const location = useLocation();
  const list = location.search === '?adventures';
  const [problem, setProblem] = useState<Refusal | null>(null);
  const [agreed, setAgreed] = useState<string>();
  const [session, setSession] = useState(game?.session_id);
  const changed = game?.session_id !== session;
  const pending = campaign?.act?.status === 'pending';
  const arrived = changed && campaign?.lasting;

  useLayoutEffect(() => {
    if (changed && !pending) setSession(game?.session_id);
    if (list && changed) {
      navigate(`/tables/${id}`, { replace: true });
    }
    if (arrived && !pending) {
      const heading = document.querySelector('h1');
      if (heading) {
        heading.tabIndex = -1;
        heading.focus();
      }
    }
  }, [list, changed, id, navigate, arrived, pending, game?.session_id]);

  const seen = useRef<End>(undefined);
  const question = campaign?.question;
  if (question?.agreed && question.id !== agreed) setAgreed(question.id);
  useEffect(() => {
    if (!end || seen.current === end || !campaign) return;
    seen.current = end;
    const { question: q, ended } = end;
    setAgreed(undefined);
    if (ended.reason === 'withdrawn') return;
    const text =
      ended.reason === 'lapsed'
        ? q.waiting.length
          ? `${joinList(q.waiting)} didn't answer.`
          : 'The question expired.'
        : ended.detail;
    if (!text) return;
    if (q.adventure && list && campaign.adventures.some((a) => a.listing.id === q.adventure)) {
      setProblem({ adventure: q.adventure, text });
    } else if (q.adventure || q.agreed || ended.reason === 'failed') {
      toast.info(text, { id: 'campaign-question' });
    }
  }, [end, campaign, list]);
  const canRead = campaign && (campaign.going_on?.can || campaign.lasting || campaign.question || problem);
  return (
    <Changed.Provider value={!!agreed && !campaign?.question?.agreed}>
      {pending ? (
        <div className={styles.loading} role="status">
          <Spinner label="" />
          Loading
        </div>
      ) : list && canRead && !changed ? (
        <NextAdventure state={campaign} problem={problem} onProblem={setProblem} />
      ) : (
        children
      )}
    </Changed.Provider>
  );
}
