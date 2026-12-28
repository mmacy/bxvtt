import type { CampaignServerMessage, CampaignMessage, CampaignQuestion } from '@bxvtt/shared/protocol';
import { joinList } from '@bxvtt/shared/text';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useMatch, useNavigate } from 'react-router-dom';
import { getApi, useTableStoreApi, useTableId, useGame, useTableDetail, type TableStore } from '@/app';
import { Spinner, toast } from '@/ui';
import { FailedAct } from './FailedAct';
import { NextAdventure, type Refusal } from './NextAdventure';
import { Changed } from './Question';
import { useCampaign } from './useCampaign';
import styles from './campaign.module.css';

interface End {
  question: CampaignQuestion;
  ended: NonNullable<CampaignMessage['ended']>;
}

function endText({ question, ended }: End) {
  if (ended.reason === 'withdrawn') return;
  if (ended.reason !== 'lapsed') return ended.detail;
  return question.waiting.length ? `${joinList(question.waiting)} didn't answer.` : 'The question expired.';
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
  const table = useTableDetail();
  const between = table?.phase === 'between';
  const list = !!useMatch('/tables/:tableId/adventures');
  const [problem, setProblem] = useState<Refusal | null>(null);
  const [agreed, setAgreed] = useState<string>();
  const session = useRef(game?.session_id);
  const pending = campaign?.act?.status === 'pending';
  const lasting = campaign?.lasting;
  const store = useTableStoreApi();
  // A fresh read lets the server settle a pending visit after an unanswered request.
  useEffect(() => {
    if (!pending || !lasting) return;
    let active = true;
    void getApi()
      .getTable(id)
      .then(
        (table) => {
          if (active) store.getState().receiveTable(table);
        },
        () => {
          if (active) store.getState().reconnect();
        },
      );
    return () => {
      active = false;
    };
  }, [pending, lasting, store, id]);

  useLayoutEffect(() => {
    if (pending || session.current === game?.session_id) return;
    if (list) {
      navigate(`/tables/${id}`, { replace: true });
      return;
    }
    session.current = game?.session_id;
    if (lasting) {
      const heading = document.querySelector('h1');
      if (heading) {
        heading.tabIndex = -1;
        heading.focus();
      }
    }
  }, [list, id, navigate, lasting, pending, game?.session_id]);

  const [seen, setSeen] = useState<End>();
  const [notice, setNotice] = useState<{ text: string }>();
  const question = campaign?.question;
  if (question?.agreed && question.id !== agreed) setAgreed(question.id);
  if (end && end !== seen) {
    setSeen(end);
    setAgreed(undefined);
    const { question: q, ended } = end;
    const text = endText(end);
    if (
      text &&
      q.confirmed !== undefined &&
      (list || between) &&
      (q.departure_only || campaign?.adventures.some((a) => a.listing.id === q.adventure && !a.current))
    ) {
      setProblem({ adventure: q.departure_only ? '' : (q.adventure ?? ''), text });
    } else if (
      text &&
      !campaign?.act &&
      (q.confirmed !== undefined || q.agreed || ended.reason === 'failed')
    ) {
      setNotice({ text });
    }
  }
  useEffect(() => {
    if (notice) toast.info(notice.text, { id: 'campaign-question' });
  }, [notice]);
  const canRead =
    table?.kind === 'no_referee' &&
    campaign &&
    (campaign.going_on?.can || campaign.lasting || campaign.question || problem);
  return (
    <Changed.Provider value={!!agreed && !campaign?.question?.agreed}>
      {campaign?.act?.status === 'failed' && <FailedAct state={campaign} act={campaign.act} />}
      {pending && table?.kind === 'no_referee' ? (
        <div className={styles.loading} role="status">
          <Spinner label="" />
          Loading
        </div>
      ) : (list || between) && canRead ? (
        <NextAdventure
          key={between ? 'between' : 'list'}
          state={campaign}
          problem={problem}
          onProblem={setProblem}
        />
      ) : (
        children
      )}
    </Changed.Provider>
  );
}
