import type { CampaignState, CarryLookup, CarryPreview, GameState } from '@bxvtt/shared/protocol';
import { classInSentence } from '@bxvtt/shared/text';
import { useRef, useState } from 'react';
import {
  describeProblem,
  getApi,
  underTitle,
  useGame,
  useMembers,
  useNoReferee,
  useIsReferee,
  useTableId,
  useTableStoreApi,
  useTableUser,
} from '@/app';
import { Button, Checkbox, Dialog, SectionLabel, Spinner } from '@/ui';
import { WaitingConditions, WaitingRow, waitingClass } from './Between';
import { Lines } from './Question';
import { leavingLine } from './choices';
import { useCampaignOrder, useDeparture } from './useCampaign';
import styles from './campaign.module.css';

function waiting(game: GameState, id: string) {
  return game.waiting?.find((s) => s.member_id === id)?.user_id ?? null;
}

function Selection({
  state,
  game,
  lookup,
  close,
}: {
  state: CampaignState;
  game: GameState;
  lookup: CarryLookup;
  close: () => void;
}) {
  const { preview, carry } = useCampaignOrder(state);
  const members = useMembers();
  const me = useTableUser()?.id;
  const [ids, select] = useState<string[]>([]);
  const [answer, show] = useState<CarryPreview>();
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const request = useRef(0);
  const { revision, groups, leaving } = lookup;
  const change = async (id: string, checked: boolean) => {
    const selected = groups
      .flatMap((g) => g.candidates)
      .map((c) => c.id)
      .filter((key) => (key === id ? checked : ids.includes(key)));
    select(selected);
    setError('');
    show(undefined);
    const current = ++request.current;
    if (!selected.length) return;
    try {
      const result = await preview(selected, revision);
      if (current !== request.current) return;
      if (
        result.revision !== revision ||
        result.character_ids.length !== selected.length ||
        result.character_ids.some((key, i) => key !== selected[i])
      ) {
        setError('The game changed before you acted.');
        return;
      }
      show(result);
    } catch (e) {
      if (current === request.current) setError(underTitle(describeProblem(e)));
    }
  };
  const confirm = async () => {
    if (!answer?.version) return;
    setSending(true);
    setError('');
    try {
      const result = await carry(ids, revision, answer.version);
      if ('rejections' in result) {
        show(result);
        setError('The question changed.');
      } else close();
    } catch (e) {
      setError(underTitle(describeProblem(e)));
    } finally {
      setSending(false);
    }
  };
  const refusal = answer?.rejections.join(' ');
  return (
    <Dialog
      open
      hideClose
      title="Who carries on?"
      size="sm"
      initialFocus={{ selector: '[role="checkbox"]' }}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            variant="primary"
            loading={sending}
            disabled={!answer?.version || !!refusal}
            disabledReason={refusal || undefined}
            onClick={() => void confirm()}
          >
            Carry on
          </Button>
        </>
      }
    >
      <div className={styles.page}>
        {groups.map(({ town, candidates }, index) => (
          <fieldset key={index} className={styles.group}>
            <legend className={town ? undefined : 'visually-hidden'}>{town || 'Waiting in town'}</legend>
            {candidates.map(({ id, name }) => {
              const person = game.view.away.find((p) => p.id === id);
              const owner = waiting(game, id);
              const player = owner === me ? 'Yours' : members.find((m) => m.user_id === owner)?.name;
              return (
                <Checkbox
                  key={id}
                  label={person ? `${name}, ${classInSentence(waitingClass(person))}` : name}
                  checked={ids.includes(id)}
                  onCheckedChange={(checked) => void change(id, checked)}
                  description={
                    person && (person.conditions.length || person.dead || player) ? (
                      <>
                        <WaitingConditions person={person} />
                        {player}
                      </>
                    ) : undefined
                  }
                />
              );
            })}
          </fieldset>
        ))}
        <div aria-live="polite" className={styles.lines}>
          {!!ids.length && !answer && !error && <Spinner label="Loading" />}
          {refusal && <span className={styles.problem}>{refusal}</span>}
          <strong>{leavingLine(leaving)}</strong>
          {answer?.version && !refusal && answer.losses && <Lines losses={answer.losses} />}
          {error && (
            <span role="alert" className={styles.problem}>
              {error}
            </span>
          )}
        </div>
      </div>
    </Dialog>
  );
}

export function CarryOn() {
  const { state, away, pending } = useDeparture();
  const game = useGame();
  const id = useTableId();
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const store = useTableStoreApi();
  const lookup = state?.carry_on;
  const canChoose = useIsReferee();
  const noReferee = useNoReferee();
  if (!state || !game || !lookup || lookup.status === 'nobody') return null;
  const retry = async () => {
    setChecking(true);
    try {
      const table = await getApi().getTable(id);
      store.getState().receiveTable(table);
    } catch {
      // The same lookup failure remains until the server can read the party.
    } finally {
      setChecking(false);
    }
  };
  if (lookup.looking || checking) return <Spinner label="Loading" />;
  if (lookup.status === 'unknown')
    return (
      <div className={styles.links}>
        <span role="alert">Couldn't check who can carry on.</span>
        <Button onClick={() => void retry()}>Try again</Button>
      </div>
    );
  const reason = away
    ? 'You stepped away.'
    : state.may_ask
      ? pending
      : state.asker
        ? `${state.asker} can ask.`
        : 'You have no living character in the party.';
  const groups = lookup.groups.filter((g) => g.candidates.some((c) => c.starter));
  const starters = groups.flatMap((g) => g.candidates.filter((c) => c.starter).map((c) => c.id));
  return (
    <section className={styles.list} aria-label="Waiting in town">
      <SectionLabel level={3}>Waiting in town</SectionLabel>
      {game.view.away.some((m) => starters.includes(m.id) && !m.dead && m.conditions.length > 0) && (
        <span>Conditions at departure</span>
      )}
      {groups.map(({ town, candidates }, index) => (
        <div key={index}>
          {groups.length > 1 && town && <strong>{town}</strong>}
          {candidates
            .filter((c) => c.starter)
            .map(({ id: key }) => {
              const person = game.view.away.find((m) => m.id === key);
              return person && <WaitingRow key={key} person={person} owner={waiting(game, key)} />;
            })}
        </div>
      ))}
      {(noReferee || canChoose) && state.question?.kind !== 'carry_on' && (
        <div className={styles.carry}>
          <Button
            variant="primary"
            size="lg"
            disabled={!!reason}
            disabledReason={reason}
            onClick={() => setOpen(true)}
          >
            Carry on
          </Button>
        </div>
      )}
      {open && state.may_ask && (
        <Selection state={state} game={game} lookup={lookup} close={() => setOpen(false)} />
      )}
    </section>
  );
}
