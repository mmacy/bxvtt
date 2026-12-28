import type { CampaignAdventure, CampaignState } from '@bxvtt/shared/protocol';
import { useLayoutEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  SiteInfo,
  describeProblem,
  underTitle,
  useTableDetail,
  useTableId,
  useTableStoreApi,
  useTableUi,
} from '@/app';
import { AwayBar } from '@/features/friends';
import { ProfileMenu } from '@/features/home';
import { SavesDialog } from '@/features/referee/SavesDialog';
import { ConnectionBanner } from '@/features/table/ConnectionBanner';
import { RejoinPrompt } from '@/features/table/RejoinPrompt';
import { Button, Dialog, Link, PageLayout, SectionLabel } from '@/ui';
import { AdventureCard } from './AdventureCard';
import { GoingOnQuestion, Lines } from './Question';
import { blocked, destinations } from './choices';
import { useCampaignOrder, useDeparture } from './useCampaign';
import styles from './campaign.module.css';

export interface Refusal {
  adventure: string;
  text: string;
}

export function NextAdventure({
  state,
  problem,
  onProblem,
}: {
  state: CampaignState;
  problem: Refusal | null;
  onProblem: (problem: Refusal | null) => void;
}) {
  const table = useTableDetail();
  const id = useTableId();
  const title = useRef<HTMLHeadingElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const { pending, away } = useDeparture();
  const { ask } = useCampaignOrder(state);
  const store = useTableStoreApi();
  const [selection, select] = useState<string>();
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const saves = useTableUi((s) => s.savesOpen);
  const setSaves = useTableUi((s) => s.setSavesOpen);
  const choice = state.adventures.find((a) => a.listing.id === selection);
  const reason = blocked(state, away, pending, choice);
  const close = () => {
    select(undefined);
    setError('');
  };
  useLayoutEffect(() => {
    title.current?.focus();
  }, []);
  const confirm = async (destination: CampaignAdventure) => {
    setSending(true);
    setError('');
    try {
      const result = await ask(destination.listing.id, destination.version);
      if (result.campaign && !result.campaign.lasting && !result.campaign.question?.confirmed) {
        store.getState().receiveTable(result);
        setError('The question changed.');
      } else close();
    } catch (error) {
      const text = underTitle(describeProblem(error));
      if (cancel.current) setError(text);
      else onProblem({ adventure: destination.listing.id, text });
    } finally {
      setSending(false);
    }
  };
  return (
    <PageLayout
      nav={<span className={styles.game}>{table?.name}</span>}
      headerActions={<ProfileMenu />}
      footer={<SiteInfo />}
    >
      <div className={styles.page}>
        <div className={styles.heading}>
          <Link asChild>
            <RouterLink to={`/tables/${id}`}>Back</RouterLink>
          </Link>
          <h1 id={state.lasting ? 'adventures' : undefined} ref={title} tabIndex={-1}>
            {state.lasting ? 'Adventures' : 'The next adventure'}
          </h1>
        </div>
        <ConnectionBanner />
        <AwayBar />
        <RejoinPrompt />
        {table?.phase === 'finished' && <GoingOnQuestion />}
        <section aria-labelledby="adventures" className={styles.list}>
          {!state.lasting && (
            <SectionLabel level={2} id="adventures">
              Adventures
            </SectionLabel>
          )}
          {destinations(state.adventures).map(({ choice: a, date }) => (
            <AdventureCard
              key={a.listing.id}
              choice={a}
              date={date}
              reason={blocked(state, away, pending, a)}
              problem={problem?.adventure === a.listing.id ? problem.text : undefined}
              choose={
                state.lasting
                  ? undefined
                  : () => {
                      onProblem(null);
                      select(a.listing.id);
                    }
              }
            />
          ))}
        </section>
      </div>
      {choice && (
        <Dialog
          open
          size="sm"
          hideClose
          title={`Go on to ${choice.listing.name}?`}
          initialFocus={cancel}
          onOpenChange={(open) => {
            if (!open) close();
          }}
          footer={
            <>
              <Button
                variant="ghost"
                className={styles.saves}
                onClick={() => {
                  close();
                  setSaves(true);
                }}
              >
                Saves
              </Button>
              <Button ref={cancel} onClick={close}>
                Cancel
              </Button>
              <Button
                variant="primary"
                loading={sending}
                disabled={!!reason}
                disabledReason={reason}
                onClick={() => void confirm(choice)}
              >
                Go on
              </Button>
            </>
          }
        >
          <div aria-live="polite" aria-relevant="all">
            <Lines by={choice.added_by?.name} losses={choice.losses} />
          </div>
          {error && (
            <p role="alert" className={styles.problem}>
              {error}
            </p>
          )}
        </Dialog>
      )}
      <SavesDialog open={saves} onOpenChange={setSaves} />
    </PageLayout>
  );
}
