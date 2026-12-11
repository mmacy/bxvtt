/**
 * The Battle tab of the dock, which replaces Party while the mode is `tactical`: the round's heading, the declare
 * step or the turn panel, and the list of members. The round's commands live in the action bar, so each command
 * has one button on screen.
 *
 * Hook point: the monsters' account (4.6) goes between the heading and the declare step or the turn panel.
 */
import type { MemberView } from '@bxvtt/shared/bxapi';
import { conditionLabel } from '@bxvtt/shared/text';
import { Avatar, Badge, Button, ConditionChip, HpBar, Icon, SectionLabel, Spinner } from '@/ui';
import { useParty, useRefereeLens, useTableUi } from '@/app';
import { conditionTone } from '@/features/sheet/SheetSections';
import { useCombatPeople } from '../people';
import { DeclareStep } from './DeclareStep';
import { useMyCombatants, usePhase, useTacticalSlice, useTacticalView, useWorkOf } from './hooks';
import { memberStatus, roundToShow, STATUS_LABELS } from './model';
import { useTacticalUi } from './state';
import { hasWork } from './tactics';
import { TurnPanel } from './TurnPanel';
import styles from './tactical.module.css';

/** The members who can act now, as buttons that select them. Shown when more than one can act. */
function MemberChips({ party }: { party: readonly MemberView[] }) {
  const view = useTacticalView();
  const workOf = useWorkOf();
  const phase = usePhase();
  const people = useCombatPeople();
  const selected = useTacticalUi((s) => s.selected);
  const setSelected = useTacticalUi((s) => s.setSelected);
  if (view === null || view.acting.length < 2) return null;
  return (
    <div className={styles.chipRow} role="group" aria-label="Characters who can act">
      {view.acting.map((id) => {
        const member = party.find((entry) => entry.id === id);
        if (!member) return null;
        const found = workOf(id);
        const done = phase ? !found[phase] : !hasWork(found);
        const owner = people.ownerOf(id);
        return (
          <Button
            key={id}
            size="sm"
            variant={selected === id ? 'secondary' : 'ghost'}
            aria-pressed={selected === id}
            aria-label={`${member.name}, ${done ? 'done' : 'acting'}`}
            onClick={() => setSelected(id)}
          >
            <span className={styles.chip}>
              {owner && <Avatar name={owner.name} color={owner.color} size="xs" decorative />}
              {member.name}
              {done && <Badge appearance="outline">Done</Badge>}
            </span>
          </Button>
        );
      })}
    </div>
  );
}

/** Every member: the owner, hit points, and a status. The name opens the character sheet. */
function MembersList({ party }: { party: readonly MemberView[] }) {
  const view = useTacticalView();
  const people = useCombatPeople();
  const openSheet = useTableUi((s) => s.openCharacterSheet);
  const selected = useTacticalUi((s) => s.selected);
  const setSelected = useTacticalUi((s) => s.setSelected);
  if (view === null) return null;
  return (
    <section className={styles.section} aria-label="Party">
      <SectionLabel>Party</SectionLabel>
      <ul className={styles.members}>
        {party.map((member) => {
          const status = memberStatus(view, member.id);
          const owner = people.ownerOf(member.id);
          const dead = member.conditions.includes('dead');
          const condition = member.conditions.find((entry) => entry !== 'dead');
          const left = status === 'left';
          const row = [
            styles.member,
            selected === member.id && styles.memberSelected,
            left && styles.memberLeft,
          ];
          return (
            <li key={member.id} className={row.filter(Boolean).join(' ')}>
              <button
                type="button"
                className={styles.memberSelect}
                aria-pressed={selected === member.id}
                aria-label={`${member.name}, ${status ? STATUS_LABELS[status].toLowerCase() : 'on the field'}`}
                disabled={left}
                onClick={() => setSelected(member.id)}
              >
                {owner ? (
                  <Avatar name={owner.name} color={owner.color} size="xs" decorative />
                ) : (
                  <Icon name="user" size={16} />
                )}
              </button>
              <button type="button" className={styles.memberName} onClick={() => openSheet(member.id)}>
                {member.name}
              </button>
              <span className={styles.memberHp}>
                <HpBar
                  current={member.current_hp}
                  max={member.max_hp}
                  size="sm"
                  showValue={false}
                  label={`${member.name}'s hit points`}
                />
              </span>
              {dead ? (
                <ConditionChip label="Dead" tone="harm" icon="skull" />
              ) : condition ? (
                <ConditionChip label={conditionLabel(condition)} tone={conditionTone(condition)} />
              ) : status ? (
                <Badge tone={status === 'disrupted' ? 'danger' : status === 'acting' ? 'accent' : 'neutral'}>
                  {STATUS_LABELS[status]}
                </Badge>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** What the dock shows in place of Party during a battle on the grid. */
export function BattleTab() {
  const view = useTacticalView();
  const { state, fresh } = useTacticalSlice();
  const party = useParty();
  const mine = useMyCombatants();
  const lens = useRefereeLens();
  const monstersActing = useTacticalUi((s) => s.monstersActing);
  const selected = useTacticalUi((s) => s.selected);
  if (view === null || state === null) return null;

  const round = roundToShow(view);
  const heading = monstersActing
    ? 'The monsters are acting'
    : view.round_open
      ? `Round ${round}`
      : `Declare round ${round}`;
  const member = party.find((entry) => entry.id === selected);
  const spectator = mine.length === 0;

  return (
    <div className={styles.panel}>
      <h2 className={styles.heading}>
        {heading}
        {!fresh && <Spinner size={14} label="Updating choices" />}
        {lens && <Badge appearance="outline">Referee lens</Badge>}
      </h2>
      {!monstersActing && (
        <>
          {view.round_open ? (
            <>
              <MemberChips party={party} />
              {spectator ? (
                <p className={styles.hint}>You don&apos;t have a character in this battle.</p>
              ) : (
                member && <TurnPanel member={member} />
              )}
            </>
          ) : (
            <DeclareStep party={party} />
          )}
          <MembersList party={party} />
        </>
      )}
    </div>
  );
}
