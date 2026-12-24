import type { EnteredAreaView } from '@bxvtt/shared/bxapi';
import { commandInfo } from '@bxvtt/shared/text';
import { useId } from 'react';
import { calmGroups, useCanSend, useLegalCommand, usePlaceNews } from '@/app';
import { countBadge, groupHeading, viewLabels } from '@/features/combat/names';
import { StanceBadge } from '@/features/combat/StanceBadge';
import { Badge, Button, cx, TokenPortrait } from '@/ui';
import type { ActionContext } from './actions';
import styles from './explore.module.css';

/**
 * The calm groups that the party has met and left in the room, as the first items of the **Things here** list: the
 * author's line, a row for each group with its mood, and one **Approach** for all of them, because the command meets every
 * group in the room. bxapi lists only groups that the party has met.
 */
export function CalmGroups({ area, ctx }: { area: EnteredAreaView; ctx: ActionContext }) {
  const legal = useLegalCommand('approach') !== null;
  const permission = useCanSend('approach');
  const changed = usePlaceNews((s) => s.news?.groups === true);
  const rowsId = useId();
  const groups = calmGroups(area);
  if (groups.length === 0) return null;
  const line = area.groups_description.trim();
  const mark = changed && <Badge tone="accent">Changed</Badge>;
  return (
    <>
      {line !== '' && (
        <li className={styles.sceneRow}>
          <span className={cx(styles.sceneLine, styles.sceneRowWhole)}>
            <span>{line}</span>
            {mark}
          </span>
        </li>
      )}
      {groups.map((group, index) => {
        const labels = viewLabels(group);
        return (
          <li
            key={`${group.label}-${index}`}
            id={`${rowsId}-${index}`}
            className={cx(styles.sceneRow, (line !== '' || index > 0) && styles.sceneRowJoined)}
          >
            <TokenPortrait name={groupHeading(labels)} kind="monster" size={24} decorative />
            <span className={styles.sceneLine}>
              <span>{groupHeading(labels)}</span>
              {countBadge(labels) && <span className={styles.sceneMuted}>{countBadge(labels)}</span>}
              <StanceBadge stance={group.stance} />
              {line === '' && index === 0 && mark}
            </span>
          </li>
        );
      })}
      {legal && (
        <li className={cx(styles.sceneRow, styles.sceneRowJoined)}>
          <Button
            size="sm"
            className={styles.sceneRowWhole}
            variant="secondary"
            aria-describedby={groups.map((_, index) => `${rowsId}-${index}`).join(' ')}
            disabled={!permission.allowed}
            disabledReason={permission.reason}
            onClick={() => ctx.run({ command_type: 'approach' })}
          >
            {commandInfo('approach').button}
          </Button>
        </li>
      )}
    </>
  );
}
