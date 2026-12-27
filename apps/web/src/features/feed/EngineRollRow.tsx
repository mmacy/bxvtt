import type { DetailLine } from '@bxvtt/shared/text';
import { useId } from 'react';
import { Badge, cx, Die, Icon, SectionLabel } from '@/ui';
import { Highlight, useFeedView } from './FeedView';
import type { EngineRoll } from './model/rolls';
import styles from './feed.module.css';

/** The rolls of combatants, one to a line, in the order of initiative. */
function CombatantRolls({ lines, labelledBy }: { lines: readonly DetailLine[]; labelledBy?: string }) {
  const { query } = useFeedView();
  return (
    <ol className={cx(styles.combatantRolls, styles.engineRollDetail)} aria-labelledby={labelledBy}>
      {lines.map(({ id, text }) => (
        <li key={id}>
          <Highlight text={text} query={query} />
        </li>
      ))}
    </ol>
  );
}

/**
 * One roll the engine made, in the Rolls view: the d20's face or a dice icon, what was rolled for whom, how it came
 * out, and the dice behind it when the reader may see them. An initiative roll has a line for each combatant, and "Yours"
 * lists the reader's own above the others.
 */
export function EngineRollRow({ roll }: { roll: EngineRoll }) {
  const view = useFeedView();
  const others = useId();
  const { detailLines = [], otherLines = [] } = roll;
  const byCombatant = roll.detailLines !== undefined;
  return (
    <li className={styles.engineRoll}>
      <span className={styles.engineRollLead} aria-hidden="true">
        {roll.d20 !== undefined ? (
          <Die sides={20} value={roll.d20} size={24} decorative />
        ) : (
          <Icon name="dice" size={16} />
        )}
      </span>
      <div className={styles.engineRollText}>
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
        {detailLines.length > 0 && <CombatantRolls lines={detailLines} />}
        {otherLines.length > 0 && (
          <>
            <SectionLabel level="none" id={others}>
              Others
            </SectionLabel>
            <CombatantRolls lines={otherLines} labelledBy={others} />
          </>
        )}
        {roll.detail !== undefined && !byCombatant && (
          <span className={styles.engineRollDetail}>
            <Highlight text={roll.detail} query={view.query} />
          </span>
        )}
      </div>
    </li>
  );
}
