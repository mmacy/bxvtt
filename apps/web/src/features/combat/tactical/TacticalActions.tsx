/**
 * The action bar during a battle on the grid: the round's commands, and a status sentence when the person can't
 * act. Each command has its one button here, with its key. A control that can't apply to this person isn't shown,
 * and one that can't work right now is disabled with the reason.
 *
 * Hook points: the confirmations C1 (Start round), C2 (End the party's turn), and C5 (End turn) go in front of the
 * `run` of the matching command below.
 */
import { orderSeat, turnsEndedTogether } from '@bxvtt/shared/protocol';
import { describeRejection, memberName } from '@bxvtt/shared/text';
import {
  formatShortcut,
  toParamMap,
  useCaller,
  useCanActForParty,
  useIsReferee,
  useNoReferee,
  useTextContext,
} from '@/app';
import { ActionBarDivider, ActionBarItem, Button, type IconName } from '@/ui';
import { useCombatUi } from '../state';
import {
  useDeclareCommands,
  useIndividualInitiative,
  useMyCombatants,
  useShownGame,
  useShownPeople,
  useTacticalCommands,
  useTacticalSlice,
  useTacticalView,
  useWorkOf,
} from './hooks';
import { useCompactBattle } from './BattleSheet';
import * as confirm from './confirm';
import { useFrame } from './frame';
import { useUndirectedTurn } from './frameHooks';
import { declarationState, hasSomethingToDeclare, roundToShow } from './model';
import { usePickState } from './pick';
import { useTacticalUi } from './state';
import { useStatusSentence, useWaitingForOthers, waitingToStart } from './statusSentence';
import { useAutoRound } from './autoRound';
import { hasWork } from './tactics';
import styles from '../combat.module.css';
import { useBattleShortcut } from '../useBattleShortcut';

const GROUP = 'Battle';

/** Why Start round is unavailable while a stored declaration won't work. */
const DECLARATION_REFUSED = "A declared action won't work.";

function BarButton({
  label,
  keys,
  icon,
  primary = false,
  disabled = false,
  reason = null,
  loading = false,
  keepLabel = false,
  onClick,
}: {
  label: string;
  /** Whether the bar hides this label only after every other one, for an action whose icon doesn't say it. */
  keepLabel?: boolean;
  keys: string;
  icon: IconName;
  primary?: boolean;
  disabled?: boolean;
  reason?: string | null;
  loading?: boolean;
  onClick: () => void;
}) {
  return (
    <ActionBarItem keepLabel={keepLabel}>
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
  const undirected = useUndirectedTurn();
  const skip = useCombatUi((s) => s.skip);
  const waiting = useWaitingForOthers();
  const sheetLine = useStatusSentence();
  const compact = useCompactBattle();
  const sheetExpanded = useFrame((s) => s.sheetExpanded);
  const sheetAtRest = compact && !sheetExpanded;
  const people = useShownPeople();
  const game = useShownGame();
  const isReferee = useIsReferee();
  const noReferee = useNoReferee();
  const startsItself = useAutoRound();
  const ask = usePickState((s) => s.ask);

  const round = view ? roundToShow(view) : 0;
  const between = view !== null && !view.round_open;
  const acting = view?.acting ?? [];
  const myActing = acting.filter((id) => mine.includes(id));
  // A player can't end a companion's turn for the referee, and one command for the party would. So while the referee runs
  // a companion, a player ends each other turn by name.
  const refereeOrders = (id: string) => game !== null && orderSeat(game.view, id) === null;
  const byName =
    !isReferee &&
    game !== null &&
    turnsEndedTogether(game.view, game.ruleset, state?.session_plays ?? []).some(refereeOrders);
  const ending = byName ? acting.filter((id) => !refereeOrders(id)) : acting;
  const current = selected !== null && myActing.includes(selected) ? selected : null;
  const preview = current && state ? state.turns[current] : undefined;
  const ready = fresh && !undirected;
  const busy = commands.pending || declare.pending;

  const startReason = state && state.refusals.length > 0 ? DECLARATION_REFUSED : null;
  // C1 names the other people who haven't decided for a member with something to declare. A starter's own members
  // never count: their own seats, and the empty seats too for a referee.
  const undecided = (() => {
    const byOwner = new Map<string, string[]>();
    for (const member of state?.options?.members ?? []) {
      if (people.isMine(member.character_id) || !hasSomethingToDeclare(member)) continue;
      // What a confused member declares might not happen, so the round doesn't wait for it.
      if (people.isConfused(member.character_id)) continue;
      if (declarationState(state?.declarations[member.character_id]) !== 'undecided') continue;
      const owner = people.ownerOf(member.character_id)?.name ?? (isReferee ? 'You' : 'The referee');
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
    if (myActing.length === 0 || ending.length < 2 || !ready || busy) return;
    const busyOnes = ending.filter((id) => hasWork(workOf(id)));
    if (busyOnes.length > 0) {
      ask({
        ...confirm.endPartyTurn(busyOnes.map((id) => memberName(id, ctx))),
        run: () => void commands.endPartyTurn(byName ? ending : null),
      });
      return;
    }
    void commands.endPartyTurn(byName ? ending : null);
  };
  const delayed = current !== null && view?.delayed.includes(current) === true;
  const canDelay = individual && current !== null;
  const delay = () => {
    if (!canDelay || delayed || !ready || busy) return;
    void commands.delay(current);
  };
  const doSkip = () => skip?.();

  const showStart = between && actForParty.allowed && !undirected && !startsItself;
  const showEnd = view?.round_open === true && current !== null && !undirected;
  const showParty = view?.round_open === true && ending.length > 1 && myActing.length > 0 && !undirected;
  const nobodyWorks = acting.every((id) => !hasWork(workOf(id)));

  useBattleShortcut({
    id: 'tactical.start',
    keys: 'mod+enter',
    label: 'Start the round',
    group: GROUP,
    enabled: showStart,
    run: startRound,
  });
  useBattleShortcut({
    id: 'tactical.end',
    keys: 'e',
    label: "End the selected character's turn",
    group: GROUP,
    enabled: showEnd,
    run: endTurn,
  });
  useBattleShortcut({
    id: 'tactical.end.party',
    keys: 'shift+e',
    label: "End the party's turn",
    group: GROUP,
    enabled: showParty,
    run: endParty,
  });
  useBattleShortcut({
    id: 'tactical.delay',
    keys: 'd',
    label: "Delay the selected character's turn",
    group: GROUP,
    enabled: showEnd && canDelay,
    run: delay,
  });
  useBattleShortcut({
    id: 'tactical.skip',
    keys: 'escape',
    label: 'Cancel, or skip ahead',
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
    sentence = waitingToStart(caller.member?.name ?? null, round, noReferee);
  } else if (!between && !undirected) {
    sentence = waiting;
  }
  // The battle sheet at rest sits directly above the bar and shows the same line.
  if (sheetAtRest && sheetLine === sentence) sentence = null;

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
            keepLabel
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
