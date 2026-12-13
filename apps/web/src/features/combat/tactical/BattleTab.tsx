/**
 * The Battle tab of the dock, which replaces Party while the mode is `tactical`: the round's heading, the declare
 * step or the turn panel, and the list of members. The round's commands live in the action bar, so each command
 * has one button on screen.
 *
 * The monsters' account sits between the heading and the declare step or the turn panel. On a screen narrower than
 * the dock, the battle sheet shows the heading and this body.
 */
import type { MemberView } from '@bxvtt/shared/bxapi';
import { audienceClause, capitalizeFirst, describeRejection } from '@bxvtt/shared/text';
import { Avatar, Badge, ConditionChip, HpBar, Icon, IconButton, SectionLabel, Spinner } from '@/ui';
import { useParty, useRefereeLens, useTableUi, useTextContext } from '@/app';
import { MonstersAccount } from './AccountPanel';
import { useCombatPeople } from '../people';
import { DeclareStep } from './DeclareStep';
import { usePartyInPhases } from './frameHooks';
import { useMyCombatants, useTacticalSlice, useTacticalView } from './hooks';
import { listedStatus, memberStatus, roundToShow, STATUS_LABELS } from './model';
import { useTacticalUi } from './state';
import { TurnPanel } from './TurnPanel';
import styles from './tactical.module.css';

/**
 * Every member: the owner, hit points, and the status that says where the member stands in the round. Conditions
 * show on the turn card, in the pointer tip, and on the character sheet instead. A row selects its member, and the icon button at its end opens
 * the character sheet. They are two buttons, because one row can't be both.
 */
function MembersList({ party }: { party: readonly MemberView[] }) {
  const view = useTacticalView();
  const people = useCombatPeople();
  const openSheet = useTableUi((s) => s.openCharacterSheet);
  const selected = useTacticalUi((s) => s.selected);
  const setSelected = useTacticalUi((s) => s.setSelected);
  const inPhases = usePartyInPhases();
  if (view === null) return null;
  return (
    <section className={styles.section} aria-label="Party">
      <SectionLabel>Party</SectionLabel>
      <ul className={styles.members}>
        {party.map((member) => {
          const status = listedStatus(memberStatus(view, member.id), inPhases);
          const owner = people.ownerOf(member.id);
          const dead = member.conditions.includes('dead');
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
                aria-label={status ? `${member.name}, ${STATUS_LABELS[status].toLowerCase()}` : member.name}
                disabled={left}
                onClick={() => setSelected(member.id)}
              >
                {owner ? (
                  <Avatar name={owner.name} color={owner.color} size="xs" decorative />
                ) : (
                  <Icon name="user" size={16} />
                )}
                <span className={styles.memberName}>{member.name}</span>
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
              {status === 'entering' || status === 'left' ? (
                <Badge tone="neutral" className={styles.memberBadge}>
                  {STATUS_LABELS[status]}
                </Badge>
              ) : dead ? (
                <ConditionChip label="Dead" tone="harm" icon="skull" />
              ) : status ? (
                <Badge
                  tone={status === 'disrupted' ? 'danger' : status === 'acting' ? 'accent' : 'neutral'}
                  className={styles.memberBadge}
                >
                  {STATUS_LABELS[status]}
                </Badge>
              ) : null}
              <IconButton
                icon="book"
                size="sm"
                className={styles.memberSheet}
                label={`Open ${member.name}'s character sheet`}
                onClick={() => openSheet(member.id)}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * The heading row: the round, or the monsters acting, with the spinner and the lens badge. Where the order strip
 * already names the round and nothing else on the screen does, the sheet leaves the round out, and the row shows only
 * what the strip doesn't.
 *
 * @param props.withRound - Whether the row names the round. The monsters acting always show.
 */
export function BattleHeading({ withRound = true }: { withRound?: boolean }) {
  const view = useTacticalView();
  const { state, fresh } = useTacticalSlice();
  const lens = useRefereeLens();
  const ctx = useTextContext();
  const monstersActing = useTacticalUi((s) => s.monstersActing);
  if (view === null || state === null) return null;
  const round = roundToShow(view);
  const heading = monstersActing
    ? capitalizeFirst(audienceClause(ctx, 'are acting', 'is acting'))
    : !withRound
      ? null
      : view.round_open
        ? `Round ${round}`
        : `Declare round ${round}`;
  if (heading === null && fresh && !lens) return null;
  return (
    <h2 className={styles.heading}>
      {heading}
      {!fresh && <Spinner size={14} label="Updating choices" />}
      {lens && <Badge appearance="outline">Referee lens</Badge>}
    </h2>
  );
}

/** Everything under the heading: the account, the declare step or the turn panel, and the members. */
export function BattleBody() {
  const view = useTacticalView();
  const { state } = useTacticalSlice();
  const party = useParty();
  const mine = useMyCombatants();
  const monstersActing = useTacticalUi((s) => s.monstersActing);
  const selected = useTacticalUi((s) => s.selected);
  const ctx = useTextContext();
  if (view === null || state === null) return null;
  if (monstersActing) return null;

  const member = party.find((entry) => entry.id === selected);
  const spectator = mine.length === 0;
  const waitingToEnter = member !== undefined && memberStatus(view, member.id) === 'entering';
  return (
    <>
      <MonstersAccount />
      {spectator && <p className={styles.hint}>You don&apos;t have a character in this battle.</p>}
      {view.round_open ? (
        !spectator && member && <TurnPanel member={member} />
      ) : (
        <>
          {waitingToEnter && (
            <p className={styles.hint}>
              {describeRejection({ code: 'tactical.actor.waiting', params: {} }, ctx)}
            </p>
          )}
          <DeclareStep party={party} />
        </>
      )}
      <MembersList party={party} />
    </>
  );
}

/** What the dock shows in place of Party during a battle on the grid. */
export function BattleTab() {
  const view = useTacticalView();
  const { state } = useTacticalSlice();
  if (view === null || state === null) return null;
  return (
    <div className={styles.panel}>
      <BattleHeading />
      <BattleBody />
    </div>
  );
}
