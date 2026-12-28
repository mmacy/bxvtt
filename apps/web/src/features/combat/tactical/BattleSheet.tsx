/**
 * The battle sheet on a screen narrower than the dock: a bottom sheet over the board, not modal, so the board stays
 * usable. At rest it is a peek with the round's heading, the selected member, and one line. Expanded, it holds the
 * Battle tab's content. It opens to the peek when a character of the person's takes a turn, and expanded between
 * rounds when one of them has something to declare.
 */
import { useEffect, type Ref } from 'react';
import { Badge, ConditionChip, cx, IconButton, useMediaQuery, breakpoints } from '@/ui';
import { conditionLabel } from '@bxvtt/shared/text';
import { BattleBody, BattleHeading } from './BattleTab';
import { CONFUSED } from '../confusion';
import { isConfused } from '../people';
import { useFriendOrders } from './friendOrders';
import { useFrame } from './frame';
import { usePartyInPhases, useUndirectedTurn } from './frameHooks';
import {
  useMyCombatants,
  useShownFighters,
  useShownPeople,
  useTacticalSlice,
  useTacticalView,
} from './hooks';
import { hasSomethingToDeclare, listedStatus, STATUS_LABELS } from './model';
import { useStatusLabels } from './MemberLine';
import { useRefusalAlert } from './refusalAlert';
import { useSheetLine } from './statusSentence';
import { useTacticalUi } from './state';
import styles from './frame.module.css';

/** Whether the screen is narrower than the dock, where the dock is a drawer and the battle uses the sheet. */
export function useCompactBattle(): boolean {
  return useMediaQuery(`(max-width: ${breakpoints.tablet - 1}px)`);
}

/** The refusal of the last command, in place of the line. */
function PeekRefusal({ id, text }: { id: number; text: string }) {
  const alerts = useRefusalAlert(id);
  return (
    <p className={cx(styles.peekLine, styles.peekRefusal)} role={alerts ? 'alert' : undefined}>
      {text}
    </p>
  );
}

/** The selected member's name and status, and the one line. */
function Peek() {
  const labels = useStatusLabels();
  const view = useTacticalView();
  const fighters = useShownFighters();
  const selected = useTacticalUi((s) => s.selected);
  const undirected = useUndirectedTurn();
  const line = useSheetLine();
  const inPhases = usePartyInPhases();
  if (view === null || undirected) return null;
  const person = fighters.find((entry) => entry.person.id === selected)?.person;
  const member = person?.member ?? person?.companion;
  const status = member ? listedStatus(view, member.id, inPhases) : null;
  const condition = member?.conditions.find((entry) => entry !== 'dead' && entry !== CONFUSED);
  // Between rounds every confused member shows it. During a round, one whose turn the game plays takes no orders, and
  // any other may still act as usual.
  const confused = person !== undefined && !view.round_open && isConfused(person);
  return (
    <div className={styles.peek}>
      {member && (
        <p className={styles.peekMember}>
          <strong>{member.name}</strong>
          {person?.dead ? (
            <ConditionChip label="Dead" tone="harm" icon="skull" />
          ) : status === 'played' ? (
            <Badge tone="warning">{STATUS_LABELS.played}</Badge>
          ) : confused && !person.deserting ? (
            <Badge tone="warning">{STATUS_LABELS.confused}</Badge>
          ) : person?.deserting ? (
            <Badge tone="danger">Deserting</Badge>
          ) : condition ? (
            <Badge>{conditionLabel(condition)}</Badge>
          ) : (
            status && <Badge tone={status === 'disrupted' ? 'danger' : 'neutral'}>{labels[status]}</Badge>
          )}
        </p>
      )}
      {line?.refusal !== undefined ? (
        <PeekRefusal key={line.refusal} id={line.refusal} text={line.text} />
      ) : (
        line && <p className={styles.peekLine}>{line.text}</p>
      )}
    </div>
  );
}

/** Opens the sheet to the state that fits the moment: expanded to declare, a peek for a turn. */
function useSheetState(): void {
  const view = useTacticalView();
  const { state } = useTacticalSlice();
  const mine = useMyCombatants();
  const people = useShownPeople();
  const setExpanded = useFrame((s) => s.setSheetExpanded);
  const { isLent } = useFriendOrders();
  // It's still the person's turn while a friend gives the orders, so the sheet stays put when those come back.
  const myTurn =
    view !== null && view.round_open && view.acting.some((id) => mine.includes(id) || isLent(id));
  const toDeclare =
    view !== null &&
    !view.round_open &&
    state !== null &&
    // What someone declares for a confused member might not happen, so it doesn't open the sheet.
    mine.some(
      (id) =>
        !people.isConfused(id) &&
        hasSomethingToDeclare(state.options?.members.find((entry) => entry.character_id === id)),
    );
  const round = view?.round ?? null;
  const open = view?.round_open ?? false;
  // The sheet moves only when the moment changes, so the person's own choice stands in between.
  useEffect(() => {
    if (round === null) return;
    if (toDeclare) setExpanded(true);
    else if (myTurn) setExpanded(false);
  }, [round, open, myTurn, toDeclare, setExpanded]);
}

/** The sheet. It renders nothing at widths where the dock is beside the stage. */
export function BattleSheet({ ref }: { ref?: Ref<HTMLElement> }) {
  const compact = useCompactBattle();
  const view = useTacticalView();
  const expanded = useFrame((s) => s.sheetExpanded);
  const setExpanded = useFrame((s) => s.setSheetExpanded);
  useSheetState();
  if (!compact || view === null) return null;
  return (
    <section ref={ref} className={styles.sheet} aria-label="Battle" data-expanded={expanded || undefined}>
      <div className={styles.sheetHead}>
        <div className={styles.sheetMain}>
          <BattleHeading withRound={false} />
          {!expanded && <Peek />}
        </div>
        <IconButton
          icon={expanded ? 'chevron-down' : 'chevron-up'}
          label={expanded ? 'Collapse' : 'Expand'}
          aria-expanded={expanded}
          size="sm"
          onClick={() => setExpanded(!expanded)}
        />
      </div>
      {expanded && (
        <div className={styles.sheetBody}>
          <BattleBody />
        </div>
      )}
    </section>
  );
}
