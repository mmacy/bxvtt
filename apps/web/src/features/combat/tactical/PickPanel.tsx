/**
 * The turn panel's body while a spell or an item waits for its target or its aim (spec 3.6): the heading, the
 * creatures chosen so far, the area sentence, and the buttons that commit or cancel. What a pick may choose, and what
 * an area covers, come from the preview and the area preview, so nothing here judges reach or range.
 */
import { entityName } from '@bxvtt/shared/text';
import { useTextContext } from '@/app';
import { Button, Tag } from '@/ui';
import { useTacticalSlice } from './hooks';
import { CHOICES_DIDNT_LOAD, pickCommit, usePickState, type Pick } from './pick';
import { useActionCommands, useAreaAnswer, usePartyIds, usePickCommit } from './useActions';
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

/** Whether the pick may commit with the Cast button, and the area preview's sentence. */
export function useCommit(pick: Pick) {
  const answer = useAreaAnswer();
  const aim = usePickState((s) => s.aim);
  const ctx = useTextContext();
  const party = usePartyIds();
  const { ready, sentence } = pickCommit(pick, aim, answer, party, ctx);
  return { ready, sentence, failed: answer.failed };
}

/** The pick's panel. */
export function PickPanel({ pick }: { pick: Pick }) {
  const ctx = useTextContext();
  const actions = useActionCommands();
  const cancel = usePickState((s) => s.cancelPick);
  const setPicks = usePickState((s) => s.setPicks);
  const { fresh } = useTacticalSlice();
  const { commit } = usePickCommit();
  const { ready, sentence, failed } = useCommit(pick);

  const cast = () => {
    if (ready) commit();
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
      {failed && <p className={styles.sentence}>{CHOICES_DIDNT_LOAD}</p>}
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
            disabled={!ready || actions.pending || !fresh}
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
