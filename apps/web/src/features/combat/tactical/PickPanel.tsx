/**
 * The turn panel's body while a spell or an item waits for its target or its aim (spec 3.6): the heading, the
 * creatures chosen so far, the area sentence, and the buttons that commit or cancel. What a pick may choose, and what
 * an area covers, come from the preview and the area preview, so nothing here judges reach or range.
 */
import { entityName } from '@bxvtt/shared/text';
import { useLayoutEffect, useRef } from 'react';
import { useTextContext } from '@/app';
import { Button, cx, Tag } from '@/ui';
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

/** The commit button's label: a spell or a scroll is cast, and any other item is used. */
export function commitLabel(pick: Pick): 'Cast' | 'Use' {
  return pick.option.spell_id ? 'Cast' : 'Use';
}

/**
 * The hint under an aim's heading, from how the option aims: a line takes two squares, one after the other, and a
 * cone takes one. An area aimed at a point needs none.
 */
export function aimHint(pick: Pick): string | null {
  if (pick.kind !== 'aim') return null;
  if (pick.aimKind === 'line')
    return pick.start === null
      ? 'Choose the square where the line starts.'
      : 'Choose a second square to set which way it runs.';
  if (pick.aimKind === 'direction') return 'Choose the square the cone points toward.';
  return null;
}

/** Whether the pick may commit with its button, and the area preview's sentence. */
export function useCommit(pick: Pick) {
  const answer = useAreaAnswer();
  const aim = usePickState((s) => s.aim);
  const ctx = useTextContext();
  const party = usePartyIds();
  const { ready, sentence } = pickCommit(pick, aim, answer, party, ctx);
  // A pick for one target sends without the preview's answer, which only names whom else it can reach.
  return { ready, sentence, failed: answer.failed && pick.kind !== 'target' };
}

/** The area sentence. While it's in view, the tip on the board leaves it out. */
function Sentence({ text, tone }: { text: string; tone: string | undefined }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const setShown = usePickState((s) => s.setSentenceShown);
  useLayoutEffect(() => {
    setShown(true);
    const element = ref.current;
    // The dock and the open battle sheet scroll, and a low window can have the sentence out of view.
    const observer =
      element === null || typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver((entries) => setShown(entries.at(-1)?.isIntersecting === true), {
            threshold: 0.9,
          });
    if (element !== null) observer?.observe(element);
    return () => {
      observer?.disconnect();
      setShown(false);
    };
  }, [setShown]);
  return (
    <p ref={ref} className={cx(styles.sentence, tone)}>
      {text}
    </p>
  );
}

/** The pick's panel, under the turn panel's label that its choice ends the turn. */
export function PickPanel({ pick }: { pick: Pick }) {
  const ctx = useTextContext();
  const actions = useActionCommands();
  const cancel = usePickState((s) => s.cancelPick);
  const setPicks = usePickState((s) => s.setPicks);
  const { fresh } = useTacticalSlice();
  const { commit } = usePickCommit();
  const { ready, sentence, failed } = useCommit(pick);
  const hint = aimHint(pick);

  const cast = () => {
    if (ready) commit();
  };

  return (
    <section className={tactical.section} aria-label={pickHeading(pick)}>
      <h5 className={styles.pickHead}>{pickHeading(pick)}</h5>
      {hint && <p className={tactical.hint}>{hint}</p>}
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
        <Sentence
          text={sentence.text}
          tone={sentence.refused ? styles.refused : sentence.warning ? styles.warning : undefined}
        />
      )}
      <div className={styles.row}>
        {pick.kind !== 'target' && (
          <Button
            size="sm"
            variant="primary"
            icon={commitLabel(pick) === 'Cast' ? 'spell' : 'wand'}
            shortcut="Enter"
            disabled={!ready || actions.pending || !fresh}
            onClick={cast}
          >
            {commitLabel(pick)}
          </Button>
        )}
        <Button size="sm" variant="ghost" shortcut="Esc" onClick={cancel}>
          Cancel
        </Button>
      </div>
    </section>
  );
}
