/**
 * The action bar during a battle on the grid: the round's commands, and a status sentence when the person can't
 * act. Each command has its one button here, with its key. A control that can't apply to this person isn't shown,
 * and one that can't work right now is disabled with the reason.
 *
 * Hook points: the confirmations C1 (Start round), C2 (End the party's turn), and C5 (End turn) go in front of the
 * `run` of the matching command below.
 */
import { orderSeat, turnsEndedTogether, type GameState } from '@bxvtt/shared/protocol';
import { describeRejection, entityName, memberName } from '@bxvtt/shared/text';
import { useEffect, useLayoutEffect, useRef, type ComponentProps, type Ref, type RefObject } from 'react';
import {
  formatShortcut,
  toParamMap,
  useCaller,
  useCanActForParty,
  useIsReferee,
  useNoReferee,
  useRefereeLens,
  useTableStoreApi,
  useTextContext,
} from '@/app';
import { ActionBarDivider, ActionBarItem, Button, type IconName } from '@/ui';
import { useCombatUi } from '../state';
import {
  useDeclareCommands,
  useIndividualInitiative,
  useMoved,
  useMyCombatants,
  useShownGame,
  useTacticalCommands,
  useTacticalSlice,
  useTacticalView,
  useWorkOf,
} from './hooks';
import { lossOf, useBattleNow, type BattleNow } from './battleNow';
import { useCompactBattle } from './BattleSheet';
import * as confirm from './confirm';
import { useFrame } from './frame';
import { useFriendOrders, useTakeOrders } from './friendOrders';
import { useUndirectedTurn } from './frameHooks';
import { roundToShow } from './model';
import { fieldOrder } from './order';
import { turnButton, usePickState } from './pick';
import { useTacticalUi } from './state';
import { useTurnKeys, useTurnPress } from './turnControls';
import { focusBoardForRound } from './turnFocus';
import { useSheetLine, useWaitingForOthers, waitingToStart } from './statusSentence';
import { useAutoRound } from './autoRound';
import { hasWork } from './tactics';
import styles from '../combat.module.css';
import { unseenMonsters } from './tokens';
import { useBattleShortcut } from '../useBattleShortcut';

const GROUP = 'Battle';

/** Why Start round is unavailable while a stored declaration won't work. */
const DECLARATION_REFUSED = "A declared action won't work.";

function BarButton({
  label,
  keys,
  icon,
  primary = false,
  secondary = false,
  disabled = false,
  reason = null,
  loading = false,
  keepLabel = false,
  press,
  ref,
  onClick,
}: {
  label: string;
  /** Whether the bar hides this label only after every other one, for an action whose icon doesn't say it. */
  keepLabel?: boolean;
  /** The action's key, if it has one. */
  keys?: string;
  icon: IconName;
  primary?: boolean;
  secondary?: boolean;
  disabled?: boolean;
  reason?: string | null;
  loading?: boolean;
  press?: ReturnType<typeof useTurnPress>;
  ref?: Ref<HTMLButtonElement>;
  onClick: () => void;
}) {
  return (
    <ActionBarItem keepLabel={keepLabel}>
      <Button
        ref={ref}
        size="sm"
        variant={primary ? 'primary' : secondary ? 'secondary' : 'ghost'}
        icon={icon}
        disabled={disabled}
        disabledReason={reason}
        loading={loading}
        shortcut={keys === undefined ? undefined : formatShortcut(keys)}
        aria-keyshortcuts={keys}
        {...press}
        onClick={onClick}
      >
        {label}
      </Button>
    </ActionBarItem>
  );
}

/**
 * A button that belongs to a turn. Give it a key that names the turn, as {@link useTurnKeys} does. The bar measures its
 * buttons, so nothing goes around them, and each one drops the presses of the turn before by itself.
 *
 * @param props.hadFocus - Takes whether the button had focus when it left the bar.
 */
function TurnButton({
  hadFocus,
  ...props
}: Omit<ComponentProps<typeof BarButton>, 'press' | 'ref'> & { hadFocus?: RefObject<boolean> }) {
  const press = useTurnPress();
  useLayoutEffect(() => {
    if (hadFocus === undefined) return;
    const button = turnButton.current;
    return () => {
      hadFocus.current = button !== null && document.activeElement === button;
    };
  }, [hadFocus]);
  return <BarButton {...props} ref={hadFocus && turnButton} press={press} />;
}

/**
 * Keeps focus with a member's turn when the user takes their orders or loses them. The button they pressed, or were on,
 * leaves the bar, and focus moves to the one that takes its place. So it does when the selection moves to another member
 * while the side's turn lasts. Focus on the board moves too when someone else takes the orders, because the board then
 * offers nothing. Focus that is anywhere else on the page stays there.
 *
 * @param side - The side's turn, as the `turn` of {@link useTurnKeys} names it.
 * @param control - The bar's button for the turn: which one, and whose turn it is. `null` when there is none.
 * @param waits - Whether the button is off for a moment, so focus moves to it afterwards.
 */
function useTurnFocus(
  side: string,
  control: { kind: 'end' | 'take' | 'takeover'; memberId: string } | null,
  waits: boolean,
): RefObject<boolean> {
  const last = useRef(control === null ? null : { ...control, side });
  const hadFocus = useRef(false);
  const wanted = useRef<'page' | 'board' | null>(null);
  const kind = control?.kind ?? null;
  const memberId = control?.memberId ?? null;
  useEffect(() => {
    if (kind === null || memberId === null) return;
    const before = last.current;
    last.current = { kind, memberId, side };
    const left = hadFocus.current;
    hadFocus.current = false;
    const moves = before?.memberId === memberId ? before.kind !== kind : before?.side === side && left;
    if (moves) {
      const lost = before?.memberId === memberId && before.side === side && before.kind === 'end';
      wanted.current = lost ? 'board' : 'page';
    }
    if (wanted.current === null || waits) return;
    const { activeElement } = document;
    const onBoard = wanted.current === 'board' && activeElement === useTacticalUi.getState().board?.canvas;
    wanted.current = null;
    if (activeElement === null || activeElement === document.body || onBoard) turnButton.current?.focus();
  }, [kind, memberId, side, waits]);
  return hadFocus;
}

/**
 * The combatants who come directly before and after a member in the order that the strip shows, each `null` when there is
 * none.
 *
 * @param lens - Whether the referee's lens is on, which adds the monsters that the party can't see.
 */
function neighboursOf(
  game: GameState | null,
  lens: boolean,
  id: string,
): { before: string | null; after: string | null } {
  const view = game?.view.encounter?.tactical;
  if (!view) return { before: null, after: null };
  const referee = lens ? game?.referee : null;
  const grid = referee?.battle?.grid ?? null;
  const seen = new Set(view.combatants.map((one) => one.id));
  const unseen = new Set(unseenMonsters(grid, referee?.monsters, seen).map(({ instance }) => instance.id));
  const order = fieldOrder(view, grid, unseen);
  const at = order.indexOf(id);
  return at === -1
    ? { before: null, after: null }
    : { before: order[at - 1] ?? null, after: order[at + 1] ?? null };
}

/** The commands of a battle on the grid. */
export function TacticalActions() {
  const view = useTacticalView();
  const { state, fresh, held } = useTacticalSlice();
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
  const sheetLine = useSheetLine();
  const compact = useCompactBattle();
  const sheetExpanded = useFrame((s) => s.sheetExpanded);
  const sheetAtRest = compact && !sheetExpanded;
  const game = useShownGame();
  const isReferee = useIsReferee();
  const lens = useRefereeLens();
  const noReferee = useNoReferee();
  const startsItself = useAutoRound();
  const ask = usePickState((s) => s.ask);
  const now = useBattleNow();
  const moved = useMoved();
  const store = useTableStoreApi();
  const announceResult = useTacticalUi((s) => s.announceResult);
  const setResult = useTacticalUi((s) => s.setResult);
  const orders = useFriendOrders();
  const takeOrders = useTakeOrders();

  const round = view ? roundToShow(view) : 0;
  const between = view !== null && !view.round_open;
  const acting = view?.acting ?? [];
  const myActing = acting.filter((id) => mine.includes(id));
  // A player can't end a companion's turn for the referee, and one command for the party would. So while the referee runs
  // a companion, a player ends each other turn by name.
  const refereeOrders = (id: string) => game !== null && orderSeat(game.view, id) === null;
  const byName =
    !isReferee && game !== null && turnsEndedTogether(game.view, game.ruleset).some(refereeOrders);
  const ending = byName ? acting.filter((id) => !refereeOrders(id)) : acting;
  const current = selected !== null && myActing.includes(selected) ? selected : null;
  const preview = current && state ? state.turns[current] : undefined;
  const ready = fresh && !undirected;
  const busy = commands.pending || declare.pending;

  const startReason = state && state.refusals.length > 0 ? DECLARATION_REFUSED : null;
  const unavailable = state?.unavailable === true;
  /** Asks a question that the battle now calls for, and otherwise acts. */
  const askOrRun = (
    words: (at: BattleNow) => confirm.Draft | null,
    run: () => unknown,
    memberIds?: readonly string[],
  ) => {
    if (now === null || words(now) === null) run();
    else ask({ words, run, ...(memberIds === undefined ? {} : { memberIds }) });
  };
  const startRound = () => {
    if (!between || !ready || unavailable || startReason !== null || busy) return;
    const run = async () => {
      const { status } = await declare.startRound();
      if (status === 'done') focusBoardForRound();
    };
    // C1 asks when another person is undecided about a member with something to declare. Once it's open, it stays for as
    // long as anyone gives something up, the user's own members included.
    if (now === null || !now.undecided.others) {
      void run();
      return;
    }
    ask({
      words: (at) =>
        at.view.round_open || roundToShow(at.view) !== round || at.undecided.members.length === 0
          ? null
          : confirm.startRound(round, at.undecided),
      run,
    });
  };
  const endTurn = () => {
    if (current === null || !ready || busy || preview?.rejection) return;
    askOrRun(
      (at) => {
        const left = lossOf(at, current);
        return at.view.acting.includes(current) && hasWork(left)
          ? confirm.endTurn(memberName(current, at.ctx), left)
          : null;
      },
      () => void commands.endTurn(current),
      [current],
    );
  };
  const endParty = () => {
    if (myActing.length === 0 || ending.length < 2 || !ready || busy) return;
    askOrRun(
      (at) => {
        const left = ending.filter((id) => at.view.acting.includes(id) && hasWork(lossOf(at, id)));
        return left.length === 0 ? null : confirm.endPartyTurn(left.map((id) => memberName(id, at.ctx)));
      },
      () => void commands.endPartyTurn(byName ? ending : null),
      ending,
    );
  };
  // Why bxapi would refuse to delay the turn, as the refusal's own code.
  const delayRefusal =
    current === null
      ? null
      : view?.delayed.includes(current)
        ? 'tactical.turn.already_delayed'
        : moved.has(current)
          ? 'tactical.turn.already_acting'
          : null;
  const canDelay = individual && current !== null;
  const isLast =
    current !== null &&
    view?.order.includes(current) === true &&
    neighboursOf(game, lens, current).after === null;
  const delay = async () => {
    if (!canDelay || isLast || delayRefusal !== null || !ready || busy) return;
    const result = await commands.delay(current);
    if (result.status !== 'accepted') return;
    // The order strip shows the new place, and a screen reader hears it. A save that was restored meanwhile is
    // another game, so the answer no longer says anything about the one on screen.
    const { game: answered } = result.result;
    if (store.getState().game?.session_id !== answered.session_id) return;
    const { before } = neighboursOf(answered, lens, current);
    if (before === null) return;
    const text = `${memberName(current, ctx)} follows ${entityName(before, ctx)} in the order.`;
    announceResult(text, answered.revision);
    setResult({ memberId: current, text });
  };
  const doSkip = () => skip?.();

  // The member whose orders the user could take, or take back for a member of their own: the selected one, and otherwise the first to act while none of the user's
  // own members acts. The browser asks for the orders by itself when nobody else could give them. One whom nobody gives orders comes before one whose orders someone else has.
  const free = acting.filter(
    (id) => (orders.mayTake(id) || orders.mayTakeBack(id)) && !mine.includes(id) && !orders.asksFor(id),
  );
  const toTake =
    selected !== null && free.includes(selected)
      ? selected
      : myActing.length > 0
        ? null
        : (free.find((id) => orders.holderOf(id) === null) ?? free[0] ?? null);
  const holder = toTake === null ? null : orders.holderOf(toTake);

  const showStart = between && actForParty.allowed && !undirected && !startsItself;
  const showEnd = view?.round_open === true && current !== null && !undirected;
  const showParty = view?.round_open === true && ending.length > 1 && myActing.length > 0 && !undirected;
  const showTake = view?.round_open === true && toTake !== null && !showEnd && !undirected;
  const turn = useTurnKeys();
  const hadFocus = useTurnFocus(
    turn.turn,
    showEnd && current !== null
      ? { kind: 'end', memberId: current }
      : showTake
        ? { kind: holder === null ? 'take' : 'takeover', memberId: toTake }
        : null,
    held,
  );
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
    label: 'Act last with the selected character',
    group: GROUP,
    enabled: showEnd && canDelay,
    run: () => void delay(),
  });
  useBattleShortcut({
    duringPlayback: true,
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
  const delayReason = isLast
    ? `${memberName(current, ctx)} is already last.`
    : delayRefusal
      ? describeRejection({ code: delayRefusal, params: { character: current } }, ctx)
      : null;

  let sentence: string | null = null;
  if (between && !actForParty.allowed) {
    sentence = waitingToStart(caller.member?.name ?? null, round, noReferee);
  } else if (!between && !undirected) {
    sentence = waiting;
  }
  // The battle sheet at rest sits directly above the bar and shows the same line.
  if (sheetAtRest && sheetLine?.text === sentence) sentence = null;

  return (
    <>
      {playing && skip && <BarButton label="Skip" keys="escape" icon="skip-forward" onClick={doSkip} />}
      {showStart && (
        <TurnButton
          key={`start:${round}`}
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
          <TurnButton
            key={`end:${turn.member}`}
            hadFocus={hadFocus}
            label={`End ${memberName(current, ctx)}'s turn`}
            keys="e"
            icon="step-forward"
            disabled={!ready || endReason !== null}
            reason={endReason}
            loading={commands.pending}
            onClick={endTurn}
          />
          {canDelay && (
            <TurnButton
              key={`delay:${turn.member}`}
              label="Act last"
              keepLabel
              keys="d"
              icon="hourglass"
              disabled={!ready || delayReason !== null}
              reason={delayReason}
              onClick={() => void delay()}
            />
          )}
        </>
      )}
      {showTake && (
        <TurnButton
          key={`${holder === null ? 'take' : 'takeover'}:${turn.turn}:${toTake}`}
          hadFocus={hadFocus}
          label={holder === null ? 'Give orders' : 'Take over'}
          keepLabel
          icon="user"
          secondary={holder === null}
          disabled={held}
          onClick={() => takeOrders(toTake, holder)}
        />
      )}
      {showParty && (
        <>
          <ActionBarDivider />
          <TurnButton
            key={turn.side}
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
      {sentence && (
        <span className={styles.barNote} data-action-bar-note="">
          {sentence}
        </span>
      )}
    </>
  );
}
