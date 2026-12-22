/**
 * A character's level gain as the table sees it: one row for each `leveled_up` event, and one for a normal human who
 * takes a class, with the member's token, the
 * headline, and what the level brought. The level card at the top of the stage and a fight's summary both show
 * these rows. Every number comes from the event.
 */
import {
  classInSentence,
  classLabel,
  count,
  describeEvents,
  memberName,
  withArticle,
  type TextContext,
} from '@bxvtt/shared/text';
import { PersonToken, useCompany } from '@/app';
import { TokenPortrait, cx } from '@/ui';
import styles from './LevelGain.module.css';

type Events = Parameters<typeof describeEvents>[0];

/** One level gained, from a `leveled_up` or a `class_chosen` event. */
export interface LevelGain {
  /** A key that stays the same for the same event, such as `12-3`. */
  key: string;
  memberId: string;
  name: string;
  levelAfter: number;
  /** The class that a normal human took, such as `a fighter`, or `null` for a character who had one. */
  becomes: string | null;
  hpGained: number;
  /**
   * The class's title for the new level, or `null` past the printed list of titles. The event that gives a class
   * doesn't have the title, so it's `null` there too, and the row reads it from the party.
   */
  title: string | null;
  /** The feed's sentence for the event, which a screen reader hears. */
  sentence: string;
}

function str(event: Events[number], key: string): string | null {
  const value = (event as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : null;
}

function num(event: Events[number], key: string): number | null {
  const value = (event as Record<string, unknown>)[key];
  return typeof value === 'number' ? value : null;
}

/**
 * The level gains among some events, in order. A referee's event is left out, so a player and a referee read the
 * same rows.
 *
 * @param events - The events.
 * @param ctx - The text context, which names the members.
 * @param keyPrefix - The start of each gain's key, such as the feed entry's `seq`.
 */
export function levelGains(events: Events, ctx: TextContext, keyPrefix: string): LevelGain[] {
  const gains: LevelGain[] = [];
  events.forEach((event, index) => {
    if (event.visibility === 'referee') return;
    const took = event.event_type === 'class_chosen';
    if (!took && event.event_type !== 'leveled_up') return;
    const memberId = str(event, 'character_id');
    const levelAfter = num(event, took ? 'level' : 'level_after');
    const classId = took ? str(event, 'class_id') : null;
    if (memberId === null || levelAfter === null) return;
    gains.push({
      key: `${keyPrefix}-${index}`,
      memberId,
      name: memberName(memberId, ctx),
      levelAfter,
      becomes: classId === null ? null : withArticle(classInSentence(classLabel(classId))),
      hpGained: num(event, 'hp_gained') ?? 0,
      title: str(event, 'title'),
      sentence: describeEvents([event], ctx)
        .map((line) => line.text)
        .join(' '),
    });
  });
  return gains;
}

/**
 * The detail line of a level gain: the hit points it brought, and the new title when the class has one. It's `null` for
 * a class that brought neither.
 */
export function levelGainDetail(gain: LevelGain): string | null {
  const gains = [
    // A class's first hit die can give no more than the person had. A new level always brings something.
    ...(gain.hpGained > 0 || gain.becomes === null ? [count(gain.hpGained, 'hit point')] : []),
    ...(gain.title === null ? [] : [`the title ${gain.title}`]),
  ];
  return gains.length === 0 ? null : `Gains ${gains.join(' and ')}.`;
}

/**
 * The rows of some level gains, in marching order, each with the member's token in the color of the player who gives their orders.
 *
 * @param gains - The level gains.
 * @param label - The list's accessible name, when it has one.
 */
export function LevelGainRows({
  gains,
  label,
  className,
}: {
  gains: readonly LevelGain[];
  label?: string;
  className?: string;
}) {
  const company = useCompany();
  const place = (memberId: string) => {
    const index = company.findIndex((person) => person.id === memberId);
    return index === -1 ? company.length : index;
  };
  const ordered = [...gains].sort((a, b) => place(a.memberId) - place(b.memberId));
  return (
    <ul className={cx(styles.rows, className)} aria-label={label}>
      {ordered.map((gain) => {
        const person = company.find((other) => other.id === gain.memberId);
        const title =
          gain.title ?? (person?.member?.level === gain.levelAfter ? person.member.title : null) ?? null;
        const detail = levelGainDetail({ ...gain, title });
        return (
          <li key={gain.key} className={styles.row}>
            {person ? (
              <PersonToken id={person.id} person={person} size={40} />
            ) : (
              <TokenPortrait name={gain.name} size={40} decorative />
            )}
            <span className={styles.text}>
              <span className={styles.headline}>
                {gain.becomes === null
                  ? `${gain.name} reaches level ${gain.levelAfter}`
                  : `${gain.name} becomes ${gain.becomes}`}
              </span>
              {detail !== null && <span className={styles.detail}>{detail}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
