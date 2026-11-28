import { Badge, Die, Icon } from '@/ui';
import { Highlight, useFeedView } from './FeedView';
import type { EngineRoll } from './model/rolls';
import styles from './feed.module.css';

/**
 * One roll the engine made, in the Rolls view: the d20's face or a dice icon, what was rolled for whom, how it came
 * out, and the dice behind it when the reader may see them.
 */
export function EngineRollRow({ roll }: { roll: EngineRoll }) {
  const view = useFeedView();
  return (
    <li className={styles.engineRoll}>
      <span className={styles.engineRollLead} aria-hidden="true">
        {roll.d20 !== undefined ? (
          <Die sides={20} value={roll.d20} size={24} decorative />
        ) : (
          <Icon name="dice" size={16} />
        )}
      </span>
      <span className={styles.engineRollText}>
        <span className={styles.engineRollHead}>
          <span className={styles.engineRollLabel}>
            {roll.refereeOnly && <span className="visually-hidden">Hidden from players. </span>}
            <Highlight text={roll.label} query={view.query} />
          </span>
          {roll.refereeOnly && (
            <span className={styles.hiddenMark} aria-hidden="true">
              <Icon name="eye-off" size={12} />
            </span>
          )}
          {roll.badge !== undefined && <Badge tone="neutral">{roll.badge}</Badge>}
        </span>
        {roll.detail !== undefined && (
          <span className={styles.engineRollDetail}>
            <Highlight text={roll.detail} query={view.query} />
          </span>
        )}
      </span>
    </li>
  );
}
