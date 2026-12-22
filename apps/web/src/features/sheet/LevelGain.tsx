/**
 * A character's level gain as the table sees it: one row per `leveled_up` event, with the member's token, the
 * headline, and what the level brought. The level card at the top of the stage and a fight's summary both show
 * these rows. Every number comes from the event.
 */
import { count, describeEvents, memberName, type TextContext } from '@bxvtt/shared/text';
import { tokenClass, useMembers, useParty, useOrders } from '@/app';
import { TokenPortrait, cx } from '@/ui';
import styles from './LevelGain.module.css';

type Events = Parameters<typeof describeEvents>[0];

/** One level gained, from a `leveled_up` event. */
export interface LevelGain {
  /** A key that stays the same for the same event, such as `12-3`. */
  key: string;
  memberId: string;
  name: string;
  levelAfter: number;
  hpGained: number;
  /** The class's title for the new level, or `null` past the printed list of titles. */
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
    if (event.event_type !== 'leveled_up' || event.visibility === 'referee') return;
    const memberId = str(event, 'character_id');
    const levelAfter = num(event, 'level_after');
    if (memberId === null || levelAfter === null) return;
    gains.push({
      key: `${keyPrefix}-${index}`,
      memberId,
      name: memberName(memberId, ctx),
      levelAfter,
      hpGained: num(event, 'hp_gained') ?? 0,
      title: str(event, 'title'),
      sentence: describeEvents([event], ctx)
        .map((line) => line.text)
        .join(' '),
    });
  });
  return gains;
}

/** The detail line of a level gain: the hit points it brought, and the new title when the class has one. */
export function levelGainDetail(gain: LevelGain): string {
  const hp = count(gain.hpGained, 'hit point');
  return gain.title === null ? `Gains ${hp}.` : `Gains ${hp} and the title ${gain.title}.`;
}

/**
 * The rows of some level gains, in marching order, each with the member's token in their player's color.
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
  const party = useParty();
  const seats = useOrders();
  const members = useMembers();
  const place = (memberId: string) => {
    const index = party.findIndex((member) => member.id === memberId);
    return index === -1 ? party.length : index;
  };
  const ordered = [...gains].sort((a, b) => place(a.memberId) - place(b.memberId));
  return (
    <ul className={cx(styles.rows, className)} aria-label={label}>
      {ordered.map((gain) => {
        const member = party.find((m) => m.id === gain.memberId);
        const seat = seats.find((s) => s.member_id === gain.memberId);
        const color = seat?.user_id ? members.find((m) => m.user_id === seat.user_id)?.color : undefined;
        return (
          <li key={gain.key} className={styles.row}>
            <TokenPortrait
              name={gain.name}
              characterClass={member ? tokenClass(member.class_id) : undefined}
              color={color}
              size={40}
              decorative
            />
            <span className={styles.text}>
              <span className={styles.headline}>
                {gain.name} reaches level {gain.levelAfter}
              </span>
              <span className={styles.detail}>{levelGainDetail(gain)}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
