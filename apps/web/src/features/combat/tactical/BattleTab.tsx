/**
 * The Battle tab of the dock, which replaces Party while the mode is `tactical`: the round's heading, the declare
 * step or the turn panel, and the list of members. The round's commands live in the action bar, so each command
 * has one button on screen.
 *
 * The monsters' account sits between the heading and the declare step or the turn panel. On a screen narrower than
 * the dock, the battle sheet shows the heading and this body.
 */
import { audienceClause, capitalizeFirst, describeRejection } from '@bxvtt/shared/text';
import { Badge, ConditionChip, HpBar, IconButton, SectionLabel, Spinner } from '@/ui';
import { PersonToken, useRefereeLens, useTableUi, useTextContext } from '@/app';
import { MonstersAccount } from './AccountPanel';
import { useBattlePeople, type BattlePerson } from '../people';
import { DeclareStep } from './DeclareStep';
import { usePartyInPhases } from './frameHooks';
import { useMyCombatants, useTacticalSlice, useTacticalView } from './hooks';
import { listedStatus, memberStatus, roundToShow, STATUS_LABELS } from './model';
import { useTacticalUi } from './state';
import { TurnPanel } from './TurnPanel';
import styles from './tactical.module.css';

/**
 * The whole party in marching order: the token, hit points, and the status that says where each person stands in the
 * round. The players see no hit points of a companion whom the referee controls. Conditions
 * show on the turn card, in the pointer tip, and on the character sheet instead. A row selects its member, and the icon button at its end opens
 * the character sheet. They are two buttons, because one row can't be both.
 */
function MembersList({ fighters }: { fighters: readonly BattlePerson[] }) {
  const view = useTacticalView();
  const openSheet = useTableUi((s) => s.openCharacterSheet);
  const selected = useTacticalUi((s) => s.selected);
  const setSelected = useTacticalUi((s) => s.setSelected);
  const inPhases = usePartyInPhases();
  if (view === null) return null;
  return (
    <section className={styles.section} aria-label="Party">
      <SectionLabel>Party</SectionLabel>
      <ul className={styles.members}>
        {fighters.map(({ person: member, sheet }) => {
          const status = listedStatus(memberStatus(view, member.id), inPhases);
          const { dead } = member;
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
                aria-label={[
                  member.name,
                  ...(member.deserting && !dead ? ['deserting'] : []),
                  ...(status ? [STATUS_LABELS[status].toLowerCase()] : []),
                ].join(', ')}
                disabled={left}
                onClick={() => setSelected(member.id)}
              >
                <PersonToken id={member.id} person={member} size={24} />
                <span className={styles.memberName}>{member.name}</span>
              </button>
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
              {dead ? (
                <ConditionChip label="Dead" tone="harm" icon="skull" />
              ) : member.deserting && status !== 'left' ? (
                <Badge tone="danger">Deserting</Badge>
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
  const fighters = useBattlePeople();
  const mine = useMyCombatants();
  const monstersActing = useTacticalUi((s) => s.monstersActing);
  const selected = useTacticalUi((s) => s.selected);
  const ctx = useTextContext();
  if (view === null || state === null) return null;
  if (monstersActing) return null;

  const fighter = fighters.find((entry) => entry.person.id === selected);
  const member = fighter?.person;
  const spectator = mine.length === 0;
  const waitingToEnter = member !== undefined && memberStatus(view, member.id) === 'entering';
  return (
    <>
      <MonstersAccount />
      {spectator && <p className={styles.hint}>You don&apos;t have a character in this battle.</p>}
      {view.round_open ? (
        !spectator && fighter && <TurnPanel fighter={fighter} />
      ) : (
        <>
          {waitingToEnter && (
            <p className={styles.hint}>
              {describeRejection({ code: 'tactical.actor.waiting', params: {} }, ctx)}
            </p>
          )}
          <DeclareStep fighters={fighters} />
        </>
      )}
      <MembersList fighters={fighters} />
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
