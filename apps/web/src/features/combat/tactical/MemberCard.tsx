/**
 * A member's card in the Battle tab: the class and level, the hit points, the conditions, and what they declared. The turn
 * panel has the selected member's card, with their name on it. Another member's card opens under their row in the Party
 * list while a member of yours acts. The row says who it is and whether they're dead or desert, so that card doesn't.
 */
import { conditionLabel } from '@bxvtt/shared/text';
import type { ReactNode } from 'react';
import { kindPhrase, levelClassLine, OrdersMark, useTextContext } from '@/app';
import { Avatar, Badge, ConditionChip, HpBar } from '@/ui';
import { conditionTone } from '@/features/sheet/SheetSections';
import type { BattlePerson } from '../people';
import { usePartyInPhases } from './frameHooks';
import { useMyCombatants, useShownPeople, useTacticalSlice, useTacticalView } from './hooks';
import { declaredBadges, listedStatus, memberStatus, STATUS_LABELS } from './model';
import styles from './tactical.module.css';

/**
 * @param props.underRow - Whether the card is under its member's row.
 * @param props.children - What stands at the end of the card.
 */
export function MemberCard({
  fighter,
  underRow = false,
  children,
}: {
  fighter: BattlePerson;
  underRow?: boolean;
  children?: ReactNode;
}) {
  const { person: member, sheet } = fighter;
  const known = member.member ?? member.companion;
  const view = useTacticalView();
  const { state } = useTacticalSlice();
  const yours = useMyCombatants().includes(member.id);
  const owner = useShownPeople().ownerOf(member.id);
  const inPhases = usePartyInPhases();
  const ctx = useTextContext();
  if (view === null || state === null) return null;
  const badges = declaredBadges(state.previous[member.id], ctx);
  const disrupted = view.disrupted.includes(member.id);
  const conditions = known.conditions.filter((condition) => condition !== 'dead');
  const meta = (
    <span className={styles.meta}>
      {[levelClassLine(sheet ?? known), kindPhrase(member)].filter(Boolean).join(', ')}
    </span>
  );
  const giver =
    member.companion !== null && sheet === null ? (
      <OrdersMark id={member.id} person={member} />
    ) : (
      owner && !yours && <Avatar name={owner.name} color={owner.color} size="xs" />
    );
  return (
    <div
      className={styles.card}
      data-turn-card=""
      role={underRow ? 'group' : undefined}
      aria-label={underRow ? member.name : undefined}
    >
      {underRow ? (
        <div className={styles.cardHead}>
          {meta}
          {giver}
        </div>
      ) : (
        <>
          <div className={styles.cardHead}>
            <h3 className={styles.name}>{member.name}</h3>
            {member.deserting && !member.dead && memberStatus(view, member.id) !== 'played' ? (
              <Badge tone="danger">Deserting</Badge>
            ) : (
              giver
            )}
          </div>
          {meta}
        </>
      )}
      {sheet !== null && (
        <HpBar
          current={sheet.current_hp}
          max={sheet.max_hp}
          size="sm"
          label={`${member.name}'s hit points`}
        />
      )}
      <div className={styles.chips}>
        {member.dead && !underRow && <ConditionChip label="Dead" tone="harm" icon="skull" />}
        {conditions.map((condition) => (
          <ConditionChip key={condition} label={conditionLabel(condition)} tone={conditionTone(condition)} />
        ))}
        {/* The Party list says so in the member's row, unless the row says that they act. */}
        {disrupted && listedStatus(view, member.id, inPhases) !== 'disrupted' && (
          <Badge tone="danger">{STATUS_LABELS.disrupted}</Badge>
        )}
        {!disrupted && badges.map((badge) => <Badge key={badge}>{badge}</Badge>)}
      </div>
      {children}
    </div>
  );
}
