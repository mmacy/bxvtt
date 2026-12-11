/**
 * The turn panel's body while a spell or an item waits for its target or its aim (spec 3.6): the heading, the
 * creatures chosen so far, the area sentence, and the buttons that commit or cancel. What a pick may choose, and what
 * an area covers, come from the preview and the area preview, so nothing here judges reach or range.
 */
import { entityName } from '@bxvtt/shared/text';
import { useTextContext } from '@/app';
import { Button, Tag } from '@/ui';
import { areaSentence, usePickState, type Pick } from './pick';
import { useActionCommands, useAreaAnswer, usePartyIds } from './useActions';
import styles from './actions.module.css';
import tactical from './tactical.module.css';

/** The heading of a pick. */
export function pickHeading(pick: Pick): string {
  if (pick.kind === 'aim') return `Aim ${pick.name}`;
  if (pick.kind === 'multi')
    return pick.want === null
      ? `Choose targets for ${pick.name}`
      : `Choose ${pick.want} targets for ${pick.name}`;
  return `Choose a target for ${pick.name}`;
}

/** Whether the pick has what it needs to commit with the Cast button, and the action to send. */
export function useCommit(pick: Pick) {
  const answer = useAreaAnswer();
  const aim = usePickState((s) => s.aim);
  const ctx = useTextContext();
  const party = usePartyIds();
  const sentence = answer.result ? areaSentence(answer.result, party, ctx) : null;
  const lineReady = pick.aimKind !== 'line' || pick.start !== null;
  let ready = false;
  if (pick.kind === 'multi')
    ready =
      pick.picks.length > 0 &&
      (pick.want === null || pick.picks.length === pick.want) &&
      sentence !== null &&
      !sentence.refused;
  else if (pick.kind === 'aim')
    ready =
      aim !== null &&
      lineReady &&
      (pick.aimKind !== 'line' || answer.result !== null) &&
      !(sentence?.refused ?? false);
  return { ready, sentence, loading: answer.asked && answer.result === null && !answer.failed };
}

/** The pick's panel. */
export function PickPanel({ pick }: { pick: Pick }) {
  const ctx = useTextContext();
  const actions = useActionCommands();
  const cancel = usePickState((s) => s.cancelPick);
  const setPicks = usePickState((s) => s.setPicks);
  const aim = usePickState((s) => s.aim);
  const { ready, sentence } = useCommit(pick);

  const cast = () => {
    if (!ready) return;
    if (pick.kind === 'multi') void actions.act({ ...pick.base, targets: [...pick.picks] });
    else if (pick.kind === 'aim' && aim)
      void actions.act(
        pick.aimKind === 'line' && pick.start
          ? { ...pick.base, aim: [pick.start[0], pick.start[1]], toward: [aim[0], aim[1]] }
          : { ...pick.base, aim: [aim[0], aim[1]] },
      );
  };

  return (
    <section className={tactical.section} aria-label={pickHeading(pick)}>
      <h3 className={styles.pickHead}>{pickHeading(pick)}</h3>
      {pick.kind === 'multi' && pick.picks.length > 0 && (
        <div className={styles.tags}>
          {pick.picks.map((id, index) => (
            <Tag
              key={`${id}:${index}`}
              removeLabel={`Remove ${entityName(id, ctx)}`}
              onRemove={() => setPicks(pick.picks.filter((_, at) => at !== index))}
            >
              {entityName(id, ctx)}
            </Tag>
          ))}
        </div>
      )}
      {(pick.kind === 'aim' || sentence?.refused === true) && sentence && sentence.text !== '' && (
        <p
          className={[
            styles.sentence,
            sentence.refused ? styles.refused : sentence.warning ? styles.warning : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {sentence.text}
        </p>
      )}
      <div className={styles.row}>
        {pick.kind !== 'target' && (
          <Button
            size="sm"
            variant="primary"
            icon="spell"
            shortcut="Enter"
            disabled={!ready || actions.pending}
            onClick={cast}
          >
            Cast
          </Button>
        )}
        <Button size="sm" variant="ghost" shortcut="Esc" onClick={cancel}>
          Cancel
        </Button>
      </div>
    </section>
  );
}
