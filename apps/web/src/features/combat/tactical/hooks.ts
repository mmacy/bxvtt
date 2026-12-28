/**
 * Hooks that read the battle on the grid from the table store and send its commands through the app's command
 * path, which attaches the revision, paces the sends, and explains a refusal in the game's terms.
 *
 * The tactical state arrives in a frame of its own after the game frame, so for a moment the game can be newer than
 * the state. {@link useTacticalSlice} says so with `fresh`, and the screen offers nothing from a state that isn't.
 *
 * Until the board has played a command that passed the turn, these hooks read the game from before it, so the panel, the
 * order strip, the action bar, and the keys don't run ahead of the board. The slice isn't `fresh` then, so nobody can act
 * on that older game. After any other command, such as a move, they follow the game at once, whatever the board still
 * plays, so nobody waits for an animation.
 */
import type {
  EncounterGroupView,
  EncounterView,
  TacticalTurnPreview,
  TacticalView,
} from '@bxvtt/shared/bxapi';
import { isProblem } from '@bxvtt/shared/client';
import {
  type GazeGuard,
  partySeesUndead,
  type GameState,
  type TacticalDeclarationBody,
  type TacticalState,
} from '@bxvtt/shared/protocol';
import { describeRejections, memberName } from '@bxvtt/shared/text';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  describeProblem,
  isDeserting,
  toParamMap,
  useConnectionStatus,
  useControllableMembers,
  useFeed,
  useIsReferee,
  usePermissionContext,
  useRefereeLens,
  useRulesInPlay,
  useGiveOrder,
  useSendCommand,
  useTableStore,
  useTableStoreApi,
  useTextContext,
  type SendResult,
} from '@/app';
import { toast } from '@/ui';
import {
  useBattlePeople,
  useCombatPeople,
  type BattlePerson,
  type CombatPeople,
  type HeldParty,
} from '../people';
import type { Square } from './board';
import { movedThisRound } from './moved';
import { useFriendOrders, useInputBringsBack } from './friendOrders';
import { heldGame, useFrame, type GameMoment } from './frame';
import { useTacticalUi } from './state';
import { asPhase, nextMember, work, type Phase, type Work } from './tactics';

/** The game from before the turns that the board plays, or `null` while the screen shows the table's own. */
export function useHeldGame(): GameMoment | null {
  const live = useTableStore((s) => s.game);
  return useFrame((s) => heldGame(s.before, live));
}

/** The game that the screen shows: the table's, or the one held from before the turns that the board plays. */
export function useShownGame(): GameState | null {
  const held = useHeldGame();
  const live = useTableStore((s) => s.game);
  return held?.game ?? live;
}

/** The party that the screen shows, for the people hooks, or `null` while it's the table's own. */
function useHeldParty(): HeldParty | null {
  return useHeldGame()?.party ?? null;
}

/** Everyone in the party as the screen shows them, as {@link useBattlePeople} lists them. */
export function useShownFighters(): readonly BattlePerson[] {
  return useBattlePeople(useHeldParty());
}

/** Who gives each person's orders as the screen shows them, as {@link useCombatPeople} says. */
export function useShownPeople(): CombatPeople {
  return useCombatPeople(useHeldParty());
}

/** The encounter that the screen shows. */
export function useShownEncounter(): EncounterView | null {
  return useShownGame()?.view.encounter ?? null;
}

/** The battle's tactical view that the screen shows, or `null` outside a battle on the grid. */
export function useTacticalView(): TacticalView | null {
  return useShownEncounter()?.tactical ?? null;
}

/**
 * The tactical view of the table's own game, whatever the board plays. The playback starts from it. Everything that
 * shows the battle reads {@link useTacticalView}.
 */
export function useLatestTacticalView(): TacticalView | null {
  return useTableStore((s) => s.game?.view.encounter?.tactical ?? null);
}

/** The encounter's groups that the screen shows. */
export function useEncounterGroups(): readonly EncounterGroupView[] | undefined {
  return useShownEncounter()?.groups;
}

export interface TacticalSlice {
  /** The server's tactical state, or `null` outside a battle on the grid. */
  state: TacticalState | null;
  /**
   * Whether the state is for the game's session and exact revision. The screen offers no command from any other state,
   * and its controls wait. It's false while the state is `held`.
   */
  fresh: boolean;
  /**
   * Whether the screen shows the state and takes no order from it: it's the one from before the turns that the board plays,
   * the person's input only brings them back ({@link useInputBringsBack}), or the connection is lost. The orders can have
   * gone to someone else since then, so the screen waits for the snapshot. The page says that it's reconnecting.
   */
  held: boolean;
}

/**
 * What a deserter can still do on their turn: move, and leave by an exit. bxapi's preview may list more, but it refuses
 * everything else but the end of their turn.
 */
export function deserterTurn(preview: TacticalTurnPreview): TacticalTurnPreview {
  return { ...preview, attacks: [], body_attacks: [], doors: [], magic: [], can_hide: false };
}

/** The server's tactical state, and whether it's for the game as it is now. A deserter's turn has only their moves. */
export function useTacticalSlice(): TacticalSlice {
  const held = useHeldGame();
  const live = useTableStore((s) => s.tactical);
  const latest = held === null ? live : held.tactical;
  const party = useShownGame()?.view.party;
  const state = useMemo(() => {
    const deserters = (party ?? []).filter((member, _index, all) => isDeserting(member, all));
    const turns = deserters.flatMap(({ id }): [string, TacticalTurnPreview][] => {
      const preview = latest?.turns[id];
      return preview === undefined ? [] : [[id, deserterTurn(preview)]];
    });
    return latest === null || turns.length === 0
      ? latest
      : { ...latest, turns: { ...latest.turns, ...Object.fromEntries(turns) } };
  }, [latest, party]);
  const revision = useTableStore((s) => s.game?.revision ?? null);
  const sessionId = useTableStore((s) => s.game?.session_id ?? null);
  const connected = useConnectionStatus() === 'open';
  const waits = useInputBringsBack() || held !== null || !connected;
  return useMemo(
    () => ({
      state: state?.active ? state : null,
      fresh:
        !waits && state?.active === true && state.session_id === sessionId && state.revision === revision,
      held: waits,
    }),
    [state, sessionId, revision, waits],
  );
}

/**
 * The party members in the battle that the person may command: the ones they give the orders of, and for a referee every
 * member. The companions whom the referee controls count while the lens is on. In a game with no referee, a member whom
 * nobody here plays counts for the one person who has their orders, and not for a player who is idle or stepped away. Between rounds such a member counts for everyone who may
 * stand in, whoever has the orders, so anyone can correct a declaration that won't work. The members on the field come first, in the combatants' order in
 * the view, then those waiting to enter and those who left.
 */
export function useMyCombatants(): readonly string[] {
  const view = useTacticalView();
  const controllable = useControllableMembers();
  const companions = useShownGame()?.view.companions;
  const lens = useRefereeLens();
  const referee = useIsReferee();
  const { game } = usePermissionContext();
  const orders = useFriendOrders();
  return useMemo(() => {
    const hidden = referee && lens ? (companions ?? []).map((companion) => companion.id) : [];
    const free = (id: string) => view?.round_open === false && orders.mayTake(id);
    const lent = (game?.view.party ?? [])
      .map((member) => member.id)
      .filter((id) => orders.has(id) || free(id));
    const lost = (id: string) => view?.round_open === true && orders.isLent(id);
    const own = controllable.filter((id) => !orders.mayTake(id) && !lost(id));
    const mine = new Set([...own, ...hidden, ...lent]);
    const onField = (view?.combatants ?? [])
      .filter((combatant) => combatant.side === 'party' && mine.has(combatant.id))
      .map((combatant) => combatant.id);
    return [...onField, ...[...(view?.waiting ?? []), ...(view?.left ?? [])].filter((id) => mine.has(id))];
  }, [view, controllable, companions, referee, lens, game, orders]);
}

/** What each acting member can still do, from the turn previews. */
export function useWorkOf(): (id: string) => Work {
  const { state } = useTacticalSlice();
  const view = useTacticalView();
  const groups = useEncounterGroups();
  return useCallback(
    (id: string) => work(state?.turns[id], { undead: view !== null && partySeesUndead(view, groups) }),
    [state, view, groups],
  );
}

/** The members who have moved in the open round, as far as this browser knows (see {@link movedThisRound}). */
export function useMoved(): ReadonlySet<string> {
  const feed = useFeed();
  const sessionId = useShownGame()?.session_id ?? null;
  const view = useTacticalView();
  const round = view?.round_open ? view.round : null;
  return useMemo(() => movedThisRound(feed, sessionId, round), [feed, sessionId, round]);
}

/** The phase of the party's turn, or `null` when it has no phases. */
export function usePhase(): Phase | null {
  const view = useTacticalView();
  return view?.side_acting === 'party' ? asPhase(view.phase) : null;
}

/** Whether the game's rules give every combatant a turn of their own. */
export function useIndividualInitiative(): boolean {
  return useRulesInPlay()?.individual_initiative === true;
}

/**
 * Keeps a member selected, and moves the selection on after a command. It picks the person's first acting member
 * when nothing valid is selected, and after an accepted command it waits for the new turn previews and then selects
 * the person's next member with something to do, as {@link nextMember} says. Anyone in the party can be selected to read
 * their card, also someone who is dead or left the battle. Only a person selects someone like that: when the selected
 * member falls or leaves, the selection moves on. When someone else takes over the orders of the selected member, it goes
 * back to one of the person's own. When someone else has the orders of the person's own member who starts to act, that
 * member is selected. While the board plays several turns that came in one game, it goes with them, and so it
 * ends on whoever acts now.
 */
export function useTacticalSelection(): void {
  const view = useTacticalView();
  const { state, fresh, held } = useTacticalSlice();
  const mine = useMyCombatants();
  const orders = useFriendOrders();
  const fighters = useShownFighters();
  const workOf = useWorkOf();
  const phase = usePhase();
  const ctx = useTextContext();
  const selected = useTacticalUi((s) => s.selected);
  const reselect = useTacticalUi((s) => s.reselect);
  const setSelected = useTacticalUi((s) => s.setSelected);
  const setReselect = useTacticalUi((s) => s.setReselect);
  const announce = useTacticalUi((s) => s.announce);
  const acted = useRef<readonly string[] | null>(null);
  const had = useRef<readonly string[]>([]);
  const lentBefore = useRef<readonly string[]>([]);
  const fielded = useRef<ReadonlySet<string> | null>(null);

  useEffect(() => {
    if (view === null) return;
    if (held) {
      const playing = view.acting.filter((id) => mine.includes(id));
      const next = playing.find((id) => acted.current !== null && !acted.current.includes(id));
      acted.current = playing;
      if (next !== undefined && selected !== null && !playing.includes(selected)) setSelected(next);
      return;
    }
    if (!fresh || state === null) return;
    const onField = new Set([
      ...view.combatants.filter((c) => c.side === 'party').map((c) => c.id),
      ...view.waiting,
    ]);
    const fieldedBefore = fielded.current;
    fielded.current = onField;
    const mineActing = view.acting.filter((id) => mine.includes(id));
    const before = acted.current;
    const own = mine.find((id) => !orders.mayTake(id));
    // While someone else has the orders of the user's own member, the member's card stays.
    const lost =
      selected !== null &&
      had.current.includes(selected) &&
      !mine.includes(selected) &&
      !orders.isLent(selected);
    had.current = mine;
    // The waiting line names the user's own member who acts on someone else's orders, and so does the card. After that the
    // user can read another one.
    const lentActing = view.acting.filter(orders.isLent);
    const lentNext = lentActing.find((id) => !lentBefore.current.includes(id));
    lentBefore.current = lentActing;
    // A member who starts acting, after someone else's command or in a new round, takes the selection from one who isn't.
    const started = mineActing.filter((id) => acted.current !== null && !acted.current.includes(id));
    acted.current = mineActing;
    if (!reselect && started[0] !== undefined && selected !== null && !mineActing.includes(selected)) {
      setSelected(started[0]);
      return;
    }
    // The selected member finished because of someone else's command, such as the referee's selection after a
    // player's attack, so the selection moves to the next member who acts.
    if (
      !reselect &&
      selected !== null &&
      before?.includes(selected) === true &&
      mine.includes(selected) &&
      !mineActing.includes(selected) &&
      mineActing.length > 0
    ) {
      const next = nextMember({ acting: mineActing, selected: null, phase, workOf });
      if (next !== null && next !== selected) {
        setSelected(next);
        announce(`${memberName(next, ctx)} selected.`, false, state.revision);
        return;
      }
    }
    if (lost && own !== undefined) {
      setSelected(mineActing[0] ?? own);
      return;
    }
    if (reselect) {
      setReselect(false);
      const next = nextMember({ acting: mineActing, selected, phase, workOf });
      if (next !== null && next !== selected) {
        setSelected(next);
        // "Your turn: Wren." names a member whose turn alone has just started, and this would take its place.
        if (mineActing.length > 1 || before?.includes(next) !== false)
          announce(`${memberName(next, ctx)} selected.`, false, state.revision);
      }
      return;
    }
    if (
      lentNext !== undefined &&
      mineActing.length === 0 &&
      selected !== null &&
      !lentActing.includes(selected)
    ) {
      setSelected(lentNext);
      return;
    }
    if (selected !== null && onField.has(selected)) return;
    // The person selected someone who was off the field already, to read their card.
    const reading =
      selected !== null &&
      fieldedBefore !== null &&
      !fieldedBefore.has(selected) &&
      fighters.some(({ person }) => person.id === selected);
    if (reading) return;
    const first =
      mineActing[0] ??
      view.acting.find(orders.isLent) ??
      own ??
      mine[0] ??
      [...onField].find(orders.isLent) ??
      view.combatants.find((c) => c.side === 'party')?.id ??
      null;
    if (first !== selected) setSelected(first);
  }, [
    view,
    state,
    fresh,
    held,
    mine,
    orders,
    fighters,
    workOf,
    phase,
    ctx,
    selected,
    reselect,
    setSelected,
    setReselect,
    announce,
  ]);
}

// Commands --------------------------------------------------------------------------------------------------

/** The fields of an attack that `take_tactical_action` takes, from a preview's attack option. */
export interface AttackChoice {
  target_id: string;
  weapon_id: string | null;
  ammunition_id?: string | null;
  back_stab?: boolean;
}

export interface TacticalCommands {
  /** Whether a command is on its way, so the controls wait. */
  pending: boolean;
  /** Moves a member along a path that starts at their own square. A path to an exit names the exit. */
  move: (memberId: string, path: readonly Square[], exit?: string) => Promise<SendResult>;
  attack: (memberId: string, choice: AttackChoice) => Promise<SendResult>;
  endTurn: (memberId: string) => Promise<SendResult>;
  /** Ends the whole party's turn: with one command, or with one for each member in `memberIds`. */
  endPartyTurn: (memberIds: readonly string[] | null) => Promise<void>;
  delay: (memberId: string) => Promise<SendResult>;
}

/**
 * Sends the commands of a round. A refusal shows in the turn panel and is announced, not toasted, and an accepted
 * command asks the screen to move the selection on once the new previews arrive. A command built from a state that
 * has moved on gets the conflict toast from the command path. One that waits while the game moves on is dropped, because it
 * was chosen from what the screen showed.
 */
export function useTacticalCommands(): TacticalCommands {
  const storeApi = useTableStoreApi();
  const { send, pending } = useSendCommand();
  const setRefusal = useTacticalUi((s) => s.setRefusal);
  const setReselect = useTacticalUi((s) => s.setReselect);
  const sessionId = useTableStore((s) => s.game?.session_id ?? null);
  const revision = useTableStore((s) => s.game?.revision ?? null);

  const run = useCallback(
    async (command: Parameters<typeof send>[0], at = revision): Promise<SendResult> => {
      setRefusal(null);
      const result = await send(command, {
        display: 'inline',
        ...(sessionId === null || at === null ? {} : { after: { session_id: sessionId, revision: at } }),
      });
      if (result.status === 'accepted') setReselect(true);
      // The turn panel's banner is an alert, so it announces the refusal itself.
      else setRefusal(result.message);
      return result;
    },
    [send, sessionId, revision, setRefusal, setReselect],
  );

  return useMemo(
    () => ({
      pending,
      move: (memberId, path, exit) =>
        run({
          command_type: 'move_combatant',
          character_id: memberId,
          path: path.map(([x, y]) => [x, y]),
          ...(exit === undefined ? {} : { exit }),
        }),
      attack: (memberId, choice) =>
        run({
          command_type: 'take_tactical_action',
          action: {
            character_id: memberId,
            action: 'attack',
            targets: [choice.target_id],
            ...(choice.weapon_id ? { weapon_id: choice.weapon_id } : {}),
            ...(choice.ammunition_id ? { ammunition_id: choice.ammunition_id } : {}),
            ...(choice.back_stab ? { back_stab: true } : {}),
          },
        }),
      endTurn: (memberId) => run({ command_type: 'end_tactical_turn', character_id: memberId }),
      endPartyTurn: async (memberIds) => {
        if (memberIds === null) {
          await run({ command_type: 'end_tactical_turn' });
          return;
        }
        let at = revision;
        for (const memberId of memberIds) {
          // An earlier end can finish the phase, and then the others' turns are over too.
          const acting = storeApi.getState().game?.view.encounter?.tactical?.acting ?? [];
          if (!acting.includes(memberId)) continue;
          const result = await run({ command_type: 'end_tactical_turn', character_id: memberId }, at);
          if (result.status !== 'accepted') return;
          at = result.result.game.revision;
        }
      },
      delay: (memberId) => run({ command_type: 'end_tactical_turn', character_id: memberId, delay: true }),
    }),
    [pending, run, revision, storeApi],
  );
}

/** What happened to a request about a declaration or the start of a round. */
export type DeclareResult = { status: 'done' } | { status: 'failed' };

export interface DeclareCommands {
  /** Whether a request is on its way. */
  pending: boolean;
  /** Stores what a member declares. `{}` declares nothing. */
  store: (memberId: string, declaration: TacticalDeclarationBody) => Promise<DeclareResult>;
  /**
   * Chooses the guard against a gaze that a member keeps, or `null` for none, in a game with no referee. `shown` is the
   * state on the screen, which the choice counts for.
   */
  chooseGuard: (memberId: string, guard: GazeGuard | null, shown: TacticalState) => Promise<DeclareResult>;
  /** Clears a member's declaration, so the member has decided nothing. */
  clear: (memberId: string) => Promise<DeclareResult>;
  /**
   * Opens the next round with the stored declarations.
   *
   * @param options.byItself - Whether the browser starts the round with nobody asking. It then says nothing when a
   *   friend's screen started the round first.
   */
  startRound: (options?: { byItself?: boolean }) => Promise<DeclareResult>;
}

/** The toast for a round started from declarations that changed meanwhile. */
export const DECLARATION_CHANGED = 'An action changed. Start the round again.';

/** Stores and clears declarations, and starts the round. */
export function useDeclareCommands(): DeclareCommands {
  const storeApi = useTableStoreApi();
  const order = useGiveOrder();
  const pending = useTableStore((s) => s.pendingDeclaration);
  const ctx = useTextContext();
  // With `quiet`, a conflict says nothing here, because the server's notice already says that the game changed.
  const failed = useCallback(
    async (work: () => Promise<DeclareResult>, quiet = false): Promise<DeclareResult> => {
      if (storeApi.getState().pendingDeclaration) return { status: 'failed' };
      storeApi.setState({ pendingDeclaration: true });
      try {
        return await work();
      } catch (error) {
        if (isProblem(error, 'revision_conflict')) {
          if (!quiet) toast.info(DECLARATION_CHANGED, { id: 'declaration-changed' });
          return { status: 'failed' };
        }
        // A refusal reads in the game's words, as a command's does, and any other failure as the app words it.
        const rejections = isProblem(error) ? error.problem.rejections : undefined;
        if (rejections && rejections.length > 0) {
          const [first = '', ...rest] = describeRejections(
            rejections.map((r) => ({ code: r.code, params: toParamMap(r.params) })),
            ctx,
          );
          toast.warning(first, { description: rest.join(' ') || undefined, id: 'declaration-refused' });
        } else {
          const problem = describeProblem(error);
          toast.error(problem.title, { description: problem.detail, id: `problem-${problem.code}` });
        }
        return { status: 'failed' };
      } finally {
        storeApi.setState({ pendingDeclaration: false });
      }
    },
    [storeApi, ctx],
  );
  /**
   * Takes the state of an answer, unless the server has pushed one since the request. The server pushes to this browser
   * before it answers, so an answer that arrives after a push says nothing new, and it can be older: a friend can start
   * the round while the answer is on its way.
   */
  const take = useCallback(
    (tactical: TacticalState, before: TacticalState | null) => {
      if (storeApi.getState().tactical === before) storeApi.getState().receiveTactical(tactical);
    },
    [storeApi],
  );
  return useMemo(
    () => ({
      pending,
      store: (memberId, declaration) =>
        failed(async () => {
          const { tableId, tactical: before } = storeApi.getState();
          take(
            await order((api) => api.declareTactical(tableId, memberId, declaration, before?.revision)),
            before,
          );
          return { status: 'done' };
        }, true),
      chooseGuard: (memberId, guard, shown) =>
        failed(async () => {
          const { tableId, tactical: before } = storeApi.getState();
          take(await order((api) => api.chooseGuard(tableId, memberId, guard, shown)), before);
          return { status: 'done' };
        }, true),
      clear: (memberId) =>
        failed(async () => {
          const { tableId, tactical: before } = storeApi.getState();
          take(
            await order((api) => api.clearTacticalDeclaration(tableId, memberId, before?.revision)),
            before,
          );
          return { status: 'done' };
        }, true),
      startRound: ({ byItself = false } = {}) =>
        failed(async () => {
          const state = storeApi.getState();
          const result = await order((api) =>
            api.openTacticalRound(state.tableId, state.game?.revision, byItself),
          );
          storeApi.getState().receiveGame(result.game);
          take(result.tactical, state.tactical);
          return { status: 'done' };
        }, byItself),
    }),
    [pending, failed, storeApi, take, order],
  );
}
