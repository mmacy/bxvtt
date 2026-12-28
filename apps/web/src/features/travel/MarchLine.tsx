import { useShownGame, useShownMode } from '@/app';
import { marchTime } from '@/hexmap';
import { aimText } from './moves';
import { dayBar, dayText, orderText } from './march';
import { useMarch } from './useMarch';
import styles from './travel.module.css';

const share = (part: number) => `${(100 * part).toFixed(3)}%`;

/** The ID of the sentence that says why both march buttons, or one of them, are off. The buttons point to it. */
export const MARCH_REASON = 'march-reason';
export const FORCED_REASON = 'march-forced-reason';
/** The IDs of what each order comes to in the day, which the buttons that are on read to a screen reader. */
export const MARCH_ORDER = 'march-order';
export const FORCED_ORDER = 'march-forced-order';

/**
 * The line over the actions while the party travels: how long the chosen march takes and what it aims at, why it can't go,
 * and the hours of the day.
 */
export function MarchLine() {
  const { view } = useShownGame();
  const mode = useShownMode();
  const { chosen, march, forced, shared, callers } = useMarch();
  const travel = view?.travel;
  if (travel == null || mode !== 'traveling') return null;
  const { day } = travel;
  const bar = dayBar(day, chosen);
  const aim = chosen === null ? null : aimText(travel, chosen);
  const estimate = chosen?.rounds == null ? null : chosen.rounds === 0 ? 'No time' : marchTime(chosen.rounds);
  // The debt is in sight already once the party owes the rest.
  const warns = chosen !== null && forced === null && !day.rest_owed;
  return (
    <div className={styles.march} data-march-line="">
      <div className={styles.order}>
        {(estimate !== null || aim !== null) && (
          <p>
            {estimate !== null && <span className={styles.estimate}>{estimate}</span>}
            {estimate !== null && aim !== null && ' · '}
            {aim}
          </p>
        )}
        {chosen !== null && march === null && (
          <span id={MARCH_ORDER} hidden>
            {orderText(chosen, false)}
          </span>
        )}
        {chosen !== null && forced === null && (
          <span id={FORCED_ORDER} hidden>
            {orderText(chosen, true)}
          </span>
        )}
        {march !== null && (
          <p id={MARCH_REASON} className={callers ? 'visually-hidden' : undefined}>
            {march}
          </p>
        )}
        {forced !== null && !shared && <p id={FORCED_REASON}>{forced}</p>}
        {warns && <p>The party owes a full day of rest if it goes beyond the day&rsquo;s march.</p>}
      </div>
      <div className={styles.day}>
        <span className={styles.dayLabel} aria-hidden="true">
          Day&rsquo;s march
        </span>
        <div className={styles.bar} role="img" aria-label={dayText(day, chosen)}>
          <span
            className={`${styles.part} ${styles.marched}`}
            style={{ left: 0, width: share(bar.marched) }}
          />
          {bar.left > 0 && (
            <span
              className={`${styles.part} ${styles.left}`}
              style={{ left: share(bar.marched), width: share(bar.left) }}
            />
          )}
          {bar.forced > 0 && (
            <span
              className={`${styles.part} ${styles.forced}`}
              style={{ left: share(bar.marched + bar.left), width: share(bar.forced) }}
            />
          )}
          {bar.order !== null && (
            <span
              className={styles.bracket}
              data-past={bar.past ? '' : undefined}
              style={{ left: share(bar.marched), width: share(bar.order - bar.marched) }}
            />
          )}
        </div>
        <span className={styles.dayLeft} aria-hidden="true">{`${marchTime(day.rounds_left)} left`}</span>
      </div>
    </div>
  );
}
