/**
 * The action bar during a battle on the grid: the round's commands, and a status sentence when the person can't
 * act. Each command has its one button here, with its key. A control that can't apply to this person isn't shown,
 * and one that can't work right now is disabled with the reason.
 *
 * Hook points: the confirmations C1 (Start round), C2 (End the party's turn), and C5 (End turn) go in front of the
 * `run` of the matching command below.
 */
import { describeRejection, joinList, memberName } from '@bxvtt/shared/text';
import { formatShortcut, toParamMap, useCaller, useCanActForParty, useShortcut, useTextContext } from '@/app';
import { ActionBarDivider, ActionBarItem, Button, type IconName } from '@/ui';
import { useCombatPeople } from '../people';
import { useCombatUi } from '../state';
import {
  useDeclareCommands,
  useIndividualInitiative,
  useMyCombatants,
  useTacticalCommands,
  useTacticalSlice,
  useTacticalView,
  useWorkOf,
} from './hooks';
import * as confirm from './confirm';
import { declarationState, hasSomethingToDeclare, roundToShow } from './model';
import { usePickState } from './pick';
import { useTacticalUi } from './state';
import { hasWork } from './tactics';
import styles from '../combat.module.css';

const GROUP = 'Battle';

/** Why Start round is unavailable while a stored declaration won't work. */
const DECLARATION_REFUSED = "A declared action won't work. Change it before you start the round.";

function BarButton({
  label,
  keys,
  icon,
  primary = false,
  disabled = false,
  reason = null,
  loading = false,
  onClick,
}: {
  label: string;
  keys: string;
  icon: IconName;
  primary?: boolean;
  disabled?: boolean;
  reason?: string | null;
  loading?: boolean;
  onClick: () => void;
}) {
  return (
    <ActionBarItem>
      <Button
        size="sm"
        variant={primary ? 'primary' : 'ghost'}
        icon={icon}
        disabled={disabled}
        disabledReason={reason}
        loading={loading}
        shortcut={formatShortcut(keys)}
        aria-keyshortcuts={keys}
        onClick={onClick}
      >
        {label}
      </Button>
    </ActionBarItem>
  );
}

/** The sentence for a person who can't act now: who the table waits for. */
function useWaiting(): string | null {
  const view = useTacticalView();
  const people = useCombatPeople();
  const ctx = useTextContext();
  const mine = useMyCombatants();
  if (view === null) return null;
  const others = view.acting.filter((id) => !mine.includes(id));
  if (others.length === 0 || view.acting.some((id) => mine.includes(id))) return null;
  const byOwner = new Map<string, string[]>();
  for (const id of others) {
    const owner = people.ownerOf(id)?.name ?? 'the referee';
    byOwner.set(owner, [...(byOwner.get(owner) ?? []), memberName(id, ctx)]);
  }
  return `Waiting for ${joinList([...byOwner].map(([owner, members]) => `${owner} (${joinList(members)})`))}.`;
}

/** The commands of a battle on the grid. */
export function TacticalActions() {
  const view = useTacticalView();
  const { state, fresh } = useTacticalSlice();
  const mine = useMyCombatants();
  const workOf = useWorkOf();
  const ctx = useTextContext();
  const commands = useTacticalCommands();
  const declare = useDeclareCommands();
  const actForParty = useCanActForParty();
  const caller = useCaller();
  const individual = useIndividualInitiative();
  const selected = useTacticalUi((s) => s.selected);
  const playing = useCombatUi((s) => s.playing);
  const monstersActing = useTacticalUi((s) => s.monstersActing);
  const skip = useCombatUi((s) => s.skip);
  const waiting = useWaiting();
  const people = useCombatPeople();
  const ask = usePickState((s) => s.ask);

  const round = view ? roundToShow(view) : 0;
  const between = view !== null && !view.round_open;
  const acting = view?.acting ?? [];
  const myActing = acting.filter((id) => mine.includes(id));
  const current = selected !== null && myActing.includes(selected) ? selected : null;
  const preview = current && state ? state.turns[current] : undefined;
  const ready = fresh && !monstersActing;
  const busy = commands.pending || declare.pending;

  const startReason = state && state.refusals.length > 0 ? DECLARATION_REFUSED : null;
  // C1 names the other people who haven't decided for a member with something to declare. A starter's own members
  // never count: their own seats, and the empty seats too for a referee.
  const undecided = (() => {
    const byOwner = new Map<string, string[]>();
    for (const member of state?.options?.members ?? []) {
      if (people.isMine(member.character_id) || !hasSomethingToDeclare(member)) continue;
      if (declarationState(state?.declarations[member.character_id]) !== 'undecided') continue;
      const owner = people.ownerOf(member.character_id)?.name ?? 'The referee';
      byOwner.set(owner, [...(byOwner.get(owner) ?? []), memberName(member.character_id, ctx)]);
    }
    return [...byOwner].map(([owner, members]) => ({ owner, members }));
  })();
  const unavailable = state?.unavailable === true;
  const startRound = () => {
    if (!between || !ready || unavailable || startReason !== null || busy) return;
    if (undecided.length > 0) {
      ask({ ...confirm.startRound(round, undecided), run: () => void declare.startRound() });
      return;
    }
    void declare.startRound();
  };
  const endTurn = () => {
    if (current === null || !ready || busy || preview?.rejection) return;
    const left = workOf(current);
    if (hasWork(left)) {
      ask({ ...confirm.endTurn(memberName(current, ctx), left), run: () => void commands.endTurn(current) });
      return;
    }
    void commands.endTurn(current);
  };
  const endParty = () => {
    if (myActing.length === 0 || acting.length < 2 || !ready || busy) return;
    const busyOnes = acting.filter((id) => hasWork(workOf(id)));
    if (busyOnes.length > 0) {
      ask({
        ...confirm.endPartyTurn(busyOnes.map((id) => memberName(id, ctx))),
        run: () => void commands.endPartyTurn(),
      });
      return;
    }
    void commands.endPartyTurn();
  };
  const delayed = current !== null && view?.delayed.includes(current) === true;
  const canDelay = individual && current !== null;
  const delay = () => {
    if (!canDelay || delayed || !ready || busy) return;
    void commands.delay(current);
  };
  const doSkip = () => skip?.();

  const showStart = between && actForParty.allowed && !monstersActing;
  const showEnd = view?.round_open === true && current !== null && !monstersActing;
  const showParty = view?.round_open === true && acting.length > 1 && myActing.length > 0 && !monstersActing;
  const nobodyWorks = acting.every((id) => !hasWork(workOf(id)));

  useShortcut({
    id: 'tactical.start',
    keys: 'mod+enter',
    label: 'Start the round',
    group: GROUP,
    enabled: showStart,
    run: startRound,
  });
  useShortcut({
    id: 'tactical.end',
    keys: 'e',
    label: "End the selected character's turn",
    group: GROUP,
    enabled: showEnd,
    run: endTurn,
  });
  useShortcut({
    id: 'tactical.end.party',
    keys: 'shift+e',
    label: "End the party's turn",
    group: GROUP,
    enabled: showParty,
    run: endParty,
  });
  useShortcut({
    id: 'tactical.delay',
    keys: 'd',
    label: "Delay the selected character's turn",
    group: GROUP,
    enabled: showEnd && canDelay,
    run: delay,
  });
  useShortcut({
    id: 'tactical.skip',
    keys: 'escape',
    label: "Cancel, or skip the monsters' turns",
    group: GROUP,
    enabled: playing && skip !== null,
    run: doSkip,
  });

  if (view === null) return null;

  const endReason = preview?.rejection
    ? describeRejection({ code: preview.rejection.code, params: toParamMap(preview.rejection.params) }, ctx)
    : null;
  const delayReason = delayed
    ? describeRejection({ code: 'tactical.turn.already_delayed', params: {} }, ctx)
    : null;

  let sentence: string | null = null;
  if (between && !actForParty.allowed) {
    sentence = caller.member
      ? `Waiting for ${caller.member.name} (the caller) or the referee to start round ${round}.`
      : `Waiting for the referee to start round ${round}.`;
  } else if (!between && !monstersActing) {
    sentence = waiting;
  }

  return (
    <>
      {playing && skip && <BarButton label="Skip" keys="escape" icon="skip-forward" onClick={doSkip} />}
      {showStart && (
        <BarButton
          label={`Start round ${round}`}
          keys="mod+enter"
          icon="play"
          primary
          disabled={!ready || unavailable || startReason !== null}
          reason={startReason}
          loading={declare.pending}
          onClick={startRound}
        />
      )}
      {showEnd && current !== null && (
        <>
          <BarButton
            label={`End ${memberName(current, ctx)}'s turn`}
            keys="e"
            icon="step-forward"
            disabled={!ready || endReason !== null}
            reason={endReason}
            loading={commands.pending}
            onClick={endTurn}
          />
          {canDelay && (
            <BarButton
              label="Delay"
              keys="d"
              icon="hourglass"
              disabled={!ready || delayed}
              reason={delayReason}
              onClick={delay}
            />
          )}
        </>
      )}
      {showParty && (
        <>
          <ActionBarDivider />
          <BarButton
            label="End the party's turn"
            keys="shift+e"
            icon="skip-forward"
            primary={nobodyWorks}
            disabled={!ready}
            loading={commands.pending}
            onClick={endParty}
          />
        </>
      )}
      {sentence && <span className={styles.barNote}>{sentence}</span>}
    </>
  );
}
