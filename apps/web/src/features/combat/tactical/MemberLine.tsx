/**
 * The line of one person in the Battle tab: the token and the name, which select them or open their card, their hit
 * points, and the button that opens their sheet. The list of members shows it during a round, and the declare step between rounds.
 */
import type { ReactNode } from 'react';
import { PersonToken, useTableUi } from '@/app';
import { Badge, ConditionChip, HpBar, IconButton, cx, type BadgeTone } from '@/ui';
import type { BattlePerson } from '../people';
import { useShownGame } from './hooks';
import { STATUS_LABELS, type MemberStatus } from './model';
import { usePickMember } from './openCard';
import { useTacticalUi } from './state';
import styles from './tactical.module.css';

/** The tone of each status that isn't neutral. */
const STATUS_TONES: Partial<Record<Exclude<MemberStatus, null>, BadgeTone>> = {
  acting: 'accent',
  confused: 'warning',
  played: 'warning',
  disrupted: 'danger',
};

/**
 * That someone is dead or deserts, or where they stand in the round, or nothing. Only one of them shows. A deserter
 * whose turn the game plays reads as anyone who takes no orders, because they don't flee on that turn.
 */
export function MemberBadge({ person, status }: { person: BattlePerson['person']; status: MemberStatus }) {
  const labels = useStatusLabels();
  if (person.dead) return <ConditionChip label="Dead" tone="harm" icon="skull" />;
  if (person.deserting && status !== 'left' && status !== 'played')
    return <Badge tone="danger">Deserting</Badge>;
  if (!status) return null;
  return (
    <Badge tone={STATUS_TONES[status] ?? 'neutral'} className={styles.memberBadge}>
      {labels[status]}
    </Badge>
  );
}

/**
 * The line. A row picks its member ({@link usePickMember}), and the icon button at its end opens the character sheet. They are two buttons,
 * because one row can't be both. The players see no hit points of a companion whom the referee controls.
 *
 * @param props.status - Where the person stands in the round, for the name that a screen reader hears.
 * @param props.children - What stands between the name and the hit points, such as a badge.
 */
export function MemberLine({
  fighter,
  status,
  className,
  children,
}: {
  fighter: BattlePerson;
  status: MemberStatus;
  className?: string;
  children?: ReactNode;
}) {
  const { person: member, sheet } = fighter;
  const labels = useStatusLabels();
  const openSheet = useTableUi((s) => s.openCharacterSheet);
  const selected = useTacticalUi((s) => s.selected === member.id);
  const open = useTacticalUi((s) => s.card === member.id);
  const { opensCard, pickMember } = usePickMember();
  const opens = opensCard(member.id);
  const left = status === 'left';
  // As in the badge, a turn that the game plays isn't the deserter's flight.
  const deserting = member.deserting && !member.dead && !(status === 'played');
  return (
    <div
      className={cx(styles.member, selected && styles.memberSelected, left && styles.memberLeft, className)}
      data-member-line=""
    >
      <button
        type="button"
        className={styles.memberSelect}
        aria-pressed={opens ? undefined : selected}
        aria-expanded={opens ? open : undefined}
        aria-label={[
          member.name,
          ...(deserting ? ['deserting'] : []),
          ...(status ? [labels[status].toLowerCase()] : []),
        ].join(', ')}
        onClick={() => pickMember(member.id)}
      >
        <PersonToken id={member.id} person={member} size={24} />
        <span className={styles.memberName}>{member.name}</span>
      </button>
      {children}
      <span className={styles.memberHp}>
        {sheet !== null && (
          <HpBar
            current={sheet.current_hp}
            max={sheet.max_hp}
            size="sm"
            showValue={false}
            label={`${member.name}'s hit points`}
          />
        )}
      </span>
      <IconButton
        icon="book"
        size="sm"
        className={styles.memberSheet}
        label={`Open ${member.name}'s character sheet`}
        onClick={() => openSheet(member.id)}
      />
    </div>
  );
}

const FIELD_LABELS = { ...STATUS_LABELS, entering: 'Awaiting entry', left: 'Left battle' };

export function useStatusLabels() {
  return useShownGame()?.view.location.kind === 'wilderness' ? FIELD_LABELS : STATUS_LABELS;
}
