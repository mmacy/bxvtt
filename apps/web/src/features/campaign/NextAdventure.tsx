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
import { BetweenMenu, BetweenParty, BetweenSummary, PartyUnavailable } from './Between';
import { LoadAdventures } from './LoadAdventures';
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
  const between = table?.phase === 'between';
  const [selection, select] = useState<string | null>();
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const saves = useTableUi((s) => s.savesOpen);
  const setSaves = useTableUi((s) => s.setSavesOpen);
  const choices = destinations(state.adventures);
  const choice = state.adventures.find((a) => a.listing.id === selection);
  const proposal = selection === null ? state.going_on : choice;
  const reason = blocked(state, away, pending, choice);
  const close = () => {
    select(undefined);
    setError('');
  };
  useLayoutEffect(() => {
    title.current?.focus();
  }, []);
  const confirm = async (destination: CampaignAdventure | undefined) => {
    const facts = destination ?? state.going_on;
    if (!facts) return;
    setSending(true);
    setError('');
    try {
      const result = await ask(destination?.listing.id, facts.version);
      if (
        result.campaign &&
        result.campaign.game_number === state.game_number &&
        !result.campaign.question?.confirmed
      ) {
        store.getState().receiveTable(result);
        setError('The question changed.');
      } else close();
    } catch (error) {
      const text = underTitle(describeProblem(error));
      if (cancel.current) setError(text);
      else onProblem({ adventure: destination?.listing.id ?? '', text });
    } finally {
      setSending(false);
    }
  };
  return (
    <PageLayout
      nav={<span className={styles.game}>{table?.name}</span>}
      headerActions={
        <>
          {between && <BetweenMenu />}
          <ProfileMenu />
        </>
      }
      footer={<SiteInfo />}
    >
      <div className={styles.page}>
        <div className={styles.heading}>
          {!between && (
            <Link asChild>
              <RouterLink to={`/tables/${id}`}>Back</RouterLink>
            </Link>
          )}
          <h1 ref={title} aria-live="polite" tabIndex={-1}>
            {between
              ? state.unavailable
                ? 'Party unavailable'
                : 'Between adventures'
              : 'The next adventure'}
          </h1>
          {between && <BetweenSummary state={state} />}
        </div>
        <ConnectionBanner />
        <AwayBar />
        <RejoinPrompt />
        {table?.phase === 'finished' && <GoingOnQuestion />}
        {between && state.unavailable ? (
          <PartyUnavailable lost={state.lost} />
        ) : (
          <div className={between ? styles.columns : undefined}>
            <section aria-labelledby="adventures" className={styles.list}>
              <SectionLabel level={2} id="adventures">
                Adventures
              </SectionLabel>
              {state.adventures_pending ? (
                <LoadAdventures gameNumber={state.game_number} />
              ) : !choices.length && !state.lasting ? (
                <p>No adventures</p>
              ) : null}
              {choices.map(({ choice: a, date }) => (
                <AdventureCard
                  key={a.listing.id}
                  choice={a}
                  date={date}
                  reason={blocked(state, away, pending, a)}
                  problem={problem?.adventure === a.listing.id ? problem.text : a.cause_text}
                  choose={() => {
                    onProblem(null);
                    if (between && !a.losses.length) void confirm(a);
                    else select(a.listing.id);
                  }}
                />
              ))}
              {!state.adventures_pending &&
                !between &&
                state.lasting &&
                state.going_on?.can &&
                !state.question?.departure_only && (
                  <div>
                    <Button
                      disabled={!!reason}
                      disabledReason={reason}
                      onClick={() => {
                        onProblem(null);
                        select(null);
                      }}
                    >
                      Leave adventure
                    </Button>
                    {problem?.adventure === '' && (
                      <p role="alert" className={styles.problem}>
                        {problem.text}
                      </p>
                    )}
                  </div>
                )}
            </section>
            {between && <BetweenParty state={state} />}
          </div>
        )}
      </div>
      {!state.adventures_pending && proposal && (
        <Dialog
          open
          size="sm"
          hideClose
          title={
            choice ? `${between ? 'Begin' : 'Go on to'} ${choice.listing.name}?` : 'Go on with this party?'
          }
          initialFocus={cancel}
          onOpenChange={(open) => {
            if (!open) close();
          }}
          footer={
            <>
              {!between && (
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
              )}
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
                {between ? 'Begin' : 'Go on'}
              </Button>
            </>
          }
        >
          <div aria-live="polite" aria-relevant="all">
            <Lines by={choice?.added_by?.name} losses={proposal.losses} />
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
