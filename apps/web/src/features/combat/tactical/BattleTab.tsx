/**
 * The Battle tab of the dock, which replaces Party while the mode is `tactical`: the round's heading, the declare
 * step or the turn panel, and the list of members. The round's commands live in the action bar, so each command
 * has one button on screen.
 *
 * The monsters' account sits between the heading and the declare step or the turn panel. On a screen narrower than
 * the dock, the battle sheet shows the heading and this body.
 */
import { audienceClause, capitalizeFirst, confusedTurnLine, describeRejection } from '@bxvtt/shared/text';
import { useEffect, useRef } from 'react';
import { Badge, SectionLabel, Spinner, useReducedMotion } from '@/ui';
import { useRefereeLens, useTextContext } from '@/app';
import { InTown } from '@/features/sheet/InTown';
import { MonstersAccount } from './AccountPanel';
import type { BattlePerson } from '../people';
import { useNothingToDeclare } from './autoRound';
import { DeclareStep } from './DeclareStep';
import { useFrame } from './frame';
import { usePartyInPhases, useUndirectedTurn } from './frameHooks';
import { useMyCombatants, useShownFighters, useTacticalSlice, useTacticalView } from './hooks';
import { MemberCard } from './MemberCard';
import { MemberBadge, MemberLine } from './MemberLine';
import { listedStatus, memberStatus, roundToShow } from './model';
import { useTacticalUi } from './state';
import { TurnControls, useTurnKeys } from './turnControls';
import { TurnPanel } from './TurnPanel';
import styles from './tactical.module.css';

/**
 * The whole party, the living in marching order and then the dead, each on a line of their own with the status that says
 * where they stand in the round. Conditions show on the member's card, in the pointer tip, and on the character sheet
 * instead. While a member of the person's acts, anyone else's card opens under their line.
 */
function MembersList({ fighters }: { fighters: readonly BattlePerson[] }) {
  const view = useTacticalView();
  const inPhases = usePartyInPhases();
  const card = useTacticalUi((s) => s.card);
  const openRow = useRef<HTMLLIElement>(null);
  const reduced = useReducedMotion();
  // The card scrolls into sight with its row when it opens, and not when the list comes back with the card open, such as
  // in an unfolded sheet.
  const before = useRef(card);
  useEffect(() => {
    if (before.current === card) return;
    before.current = card;
    if (card === null) return;
    openRow.current?.scrollIntoView?.({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
  }, [card, reduced]);
  const listed = [...fighters].sort((a, b) => Number(a.person.dead) - Number(b.person.dead));
  if (view === null) return null;
  return (
    <section className={styles.section} aria-label="Party">
      <SectionLabel>Party</SectionLabel>
      <ul className={styles.members}>
        {listed.map((fighter) => {
          const status = listedStatus(view, fighter.person.id, inPhases);
          return (
            <li key={fighter.person.id} ref={card === fighter.person.id ? openRow : undefined}>
              <MemberLine fighter={fighter} status={status}>
                <MemberBadge person={fighter.person} status={status} />
              </MemberLine>
              {card === fighter.person.id && (
                <div className={styles.cardUnderRow}>
                  <MemberCard fighter={fighter} underRow />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * The heading row: the round, or the turn that nobody directs, with the spinner and the lens badge. Where the order strip
 * already names the round and nothing else on the screen does, the sheet leaves the round out, and the row shows only
 * what the strip doesn't.
 *
 * @param props.withRound - Whether the row names the round. A turn that nobody directs always shows.
 */
export function BattleHeading({ withRound = true }: { withRound?: boolean }) {
  const view = useTacticalView();
  const { state, fresh, held } = useTacticalSlice();
  // While the panel holds, the choices wait for the board and not for the server.
  const updating = !fresh && !held;
  const lens = useRefereeLens();
  const ctx = useTextContext();
  const monstersActing = useTacticalUi((s) => s.monstersActing);
  const confusedTurn = useFrame((s) => s.confusedTurn);
  const nothing = useNothingToDeclare();
  if (view === null || state === null) return null;
  const round = roundToShow(view);
  const heading = monstersActing
    ? capitalizeFirst(audienceClause(ctx, 'are acting', 'is acting'))
    : confusedTurn !== null
      ? confusedTurnLine(confusedTurn, ctx).text.replace(/\.$/, '')
      : !withRound
        ? null
        : view.round_open || nothing
          ? `Round ${round}`
          : `Declare round ${round}`;
  if (heading === null && !updating && !lens) return null;
  return (
    <h2 className={styles.heading}>
      {heading}
      {updating && <Spinner size={14} label="Updating choices" />}
      {lens && <Badge appearance="outline">Referee lens</Badge>}
    </h2>
  );
}

/** Everything under the heading: the account, and the declare step or the turn panel with the members. */
export function BattleBody() {
  const view = useTacticalView();
  const { state } = useTacticalSlice();
  const fighters = useShownFighters();
  const mine = useMyCombatants();
  const undirected = useUndirectedTurn();
  const nothing = useNothingToDeclare();
  const selected = useTacticalUi((s) => s.selected);
  const ctx = useTextContext();
  const turn = useTurnKeys();
  if (view === null || state === null) return null;
  if (undirected) return null;

  const fighter = fighters.find((entry) => entry.person.id === selected);
  const member = fighter?.person;
  // Someone whose characters are all dead has no orders to give, and their rows below say why.
  const spectator = mine.length === 0 && !fighters.some(({ person }) => person.yours);
  return (
    <>
      <MonstersAccount />
      {spectator && <p className={styles.hint}>You don&apos;t have a character in this battle.</p>}
      {view.round_open ? (
        fighter && <TurnPanel fighter={fighter} />
      ) : nothing ? null : (
        <>
          {member !== undefined && memberStatus(view, member.id) === 'entering' && (
            <p className={styles.hint}>
              {describeRejection({ code: 'tactical.actor.waiting', params: { character: member.id } }, ctx)}
            </p>
          )}
          <TurnControls key={turn.side}>
            <DeclareStep fighters={fighters} />
          </TurnControls>
        </>
      )}
      {/* The declare step lists everyone itself, unless its choices didn't load. */}
      {(view.round_open || nothing || state.unavailable) && <MembersList fighters={fighters} />}
      <InTown withButtons={false} />
    </>
  );
}

/** What the dock shows in place of Party during a battle on the grid. */
export function BattleTab() {
  const view = useTacticalView();
  const { state } = useTacticalSlice();
  if (view === null || state === null) return null;
  return (
    <div className={styles.panel} data-battle-panel="">
      <BattleHeading />
      <BattleBody />
    </div>
  );
}
