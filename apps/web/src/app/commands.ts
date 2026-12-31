/**
 * Sending intent to the server: bxapi commands, battle declarations, referee commands, and any other request
 * that needs a pending state and an error message.
 *
 * Every path shows bxapi's refusal in the game's terms with `describeRejection`, as a toast by default or
 * returned to the caller for inline display, and handles a revision conflict with a calm "the table changed"
 * notice. A client sends one command at a time per table. A deliberate action that arrives while another is in
 * flight waits its turn, and a repeatable input such as a held key is dropped instead.
 */
import { BxvttProblemError, isProblem } from '@bxvtt/shared/client';
import type { RecruitView } from '@bxvtt/shared/bxapi';
import type {
  ActedFirst,
  AskedOrder,
  CommandResult,
  DeclarationBody,
  DeclarationsState,
  GameState,
  Rejection,
  ResolveRoundResult,
  WalkStep,
} from '@bxvtt/shared/protocol';
import {
  commandInfo,
  describeRejection,
  describeRejections,
  encounterAudience,
  type TextContext,
} from '@bxvtt/shared/text';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '@/ui';
import { describeProblem, getApi, hasOwnScreen, underTitle, type OrderApi, type ProblemMessage } from './api';
import { actedFirstText } from './friendActs';
import { toParamMap } from './params';
import { canSendCommand, partyFullReason, type Permission, type PermissionContext } from './permissions';
import { OrderDropped, giveOrder, stillPlays, useChosenGame, type ChosenGame } from './orders';
import { useTableStore, useTableStoreApi } from './table/context';
import { usePermissionContext } from './table/hooks';
import { announceNotice, dropHeldNotice, dropNoticeOfRefusal, GAME_CHANGED } from './table/session';
import type { TableStore } from './table/store';
import { useTextContext } from './text';

/** A bxapi command: `command_type` and its fields, which bxapi checks against the command's schema. */
export type GameCommand = { command_type: string } & Record<string, unknown>;

/**
 * How a refusal or error reaches the player:
 *
 * - `toast` (default): the hook shows a toast, and the result still has the message.
 * - `inline`: the hook shows nothing, and the caller shows `result.message` of every result but `accepted`, such as in a
 *   `Banner` next to a form. It's `null` when something on the page says it already.
 */
export type RefusalDisplay = 'toast' | 'inline';

export interface SendOptions {
  display?: RefusalDisplay;
  /**
   * Marks a repeatable input, such as a held or repeated movement key. While another command is in flight, or
   * while the client paces rapid commands, a repeatable send is dropped without a word, so a held key never stacks
   * up steps. Leave it out for a deliberate action (a click, a menu choice, a form, a shortcut): the client
   * queues it and sends it as soon as it can.
   */
  repeatable?: boolean;
  /** The walk that the command is a step of. Any command without one ends this browser's walk. */
  walk?: WalkStep;
  /** The friend's question that the command answers. The server sends the command that the question names. */
  questionId?: string;
  /**
   * The game that the command answers, for one that goes on from an earlier command. When anything has changed the game
   * since, also while the command waited its turn, the client drops it without a word, because the person chose it for
   * what is no longer so.
   */
  after?: Pick<GameState, 'session_id' | 'revision'>;
  /**
   * How long to wait for the answer once the command is sent, in milliseconds. Then `send` gives the error of a server
   * that doesn't respond. The server may still have applied the command, and the new state then comes on the table's
   * connection. Without it, `send` waits as long as the browser does.
   */
  timeLimitMs?: number;
}

/** Why the client didn't send a command. */
export type SkipReason = 'busy' | 'throttled' | 'no_game' | 'not_allowed' | 'stale' | 'expired';

/**
 * The most commands one client sends in a second. The server allows each user 100 requests that change
 * something every 20 seconds, so 4 a second leaves room for chat, declarations, and annotations while a player
 * holds an arrow key to walk the party.
 */
export const COMMANDS_PER_SECOND = 4;

/** The most deliberate actions that wait behind the command in flight. */
export const MAX_QUEUED_COMMANDS = 3;

/** How long a deliberate action may wait to send, in milliseconds. After that the client drops it and says so. */
export const QUEUED_COMMAND_MAX_WAIT_MS = 5000;

const recentSends = new WeakMap<TableStore, number[]>();

/**
 * Records a send unless the table already had {@link COMMANDS_PER_SECOND} sends in the last second.
 *
 * @returns Whether the command may go now.
 */
export function takeSendSlot(store: TableStore, now: number = Date.now()): boolean {
  const recent = (recentSends.get(store) ?? []).filter((time) => now - time < 1000);
  if (recent.length >= COMMANDS_PER_SECOND) {
    recentSends.set(store, recent);
    return false;
  }
  recent.push(now);
  recentSends.set(store, recent);
  return true;
}

/** Milliseconds until {@link takeSendSlot} allows another send. */
function slotWait(store: TableStore, now: number): number {
  const recent = (recentSends.get(store) ?? []).filter((time) => now - time < 1000);
  if (recent.length < COMMANDS_PER_SECOND) return 0;
  return Math.max(1, (recent[0] ?? now) + 1000 - now);
}

/** The toast for a command built from a battle state that has moved on. */
export const TACTICAL_CONFLICT = 'The battle moved on before your action arrived. Choose again.';

/**
 * Why the server refused a step of a walk that is over. A friend stopped the walk (`stoppedBy`), someone else acted for
 * the party (`actedFirst`), or it ended in another way.
 */
export interface WalkOver {
  stoppedBy: string | null;
  actedFirst: ActedFirst | null;
}

/** What happened to a command. */
export type SendResult =
  /** bxapi accepted it. The store already holds the new game state. */
  | { status: 'accepted'; result: CommandResult }
  /** bxapi refused it. `message` explains why in the game's terms, one sentence per rejection. */
  | {
      status: 'refused';
      message: string;
      sentences: string[];
      rejections: Rejection[];
      result: CommandResult;
    }
  /**
   * The game moved on before the command arrived. The store has the new state. Let the user choose again. `message` says
   * whose act came first, for a caller that shows its own refusals. It's `null` when a notice or the walk says it already.
   */
  | { status: 'conflict'; message: string | null; walkOver?: WalkOver }
  /**
   * The client didn't send it. `reason` says why: another command is in flight (`busy`), the client is pacing
   * rapid commands (`throttled`), no game is running (`no_game`), the user may not send it (`not_allowed`), the
   * game changed while the action waited, so it no longer fits (`stale`), or it waited too long (`expired`).
   * Only a repeatable send is skipped as `busy` or `throttled` without a word.
   */
  | { status: 'skipped'; reason: SkipReason; message: string }
  /** The request failed. */
  | ErrorResult;

function refusalToast(sentences: string[]): void {
  const [first = "You can't do that right now.", ...rest] = sentences;
  toast.warning(first, { description: rest.length > 0 ? rest.join(' ') : undefined, id: 'command-refused' });
}

async function refreshGame(store: TableStore): Promise<void> {
  try {
    const game = await getApi().getGame(store.getState().tableId);
    store.getState().receiveGame(game);
  } catch {
    // The server pushes the new state too, so a failed read here loses nothing.
  }
}

/** A failed request, in every result type below. */
export type ErrorResult = { status: 'error'; message: string; problem: ProblemMessage };

function errorResult(error: unknown, display: RefusalDisplay, store: TableStore): ErrorResult {
  const problem = describeProblem(error);
  if (display === 'toast' && !hasOwnScreen(problem) && !gameMovedOn(error, store))
    toast.error(problem.title, { description: problem.detail, id: `problem-${problem.code}` });
  return { status: 'error', message: `${problem.title}. ${problem.detail}`.trim(), problem };
}

/**
 * Whether an act in a game with no referee came too late, which its own notice says. The server sends that notice beside
 * most of these refusals, so an error toast would say it twice.
 *
 * @param error - The failure.
 * @param store - The open table, to name the friend who acted first.
 */
function gameMovedOn(error: unknown, store?: TableStore): boolean {
  if (!isProblem(error, 'revision_conflict') || error.problem.no_referee !== true) return false;
  announceNotice('table_changed', {
    noReferee: true,
    actedFirst: store === undefined ? null : actedFirst(error, store),
  });
  return true;
}

/** What names the friend whose act came before a refused one, or `null` when the server names nobody. */
function actedFirst(error: unknown, store: TableStore): string | null {
  if (!isProblem(error, 'revision_conflict') || error.problem.acted_first === undefined) return null;
  const { table, feed, baseTextContext, game } = store.getState();
  return actedFirstText(table, feed, error.problem.acted_first, baseTextContext, game?.view.travel != null);
}

/** Keeps the latest value in a ref, for callbacks that must not change identity. */
function useLatest<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  }, [value]);
  return ref;
}

// The send lane ---------------------------------------------------------------------------------------------

/** Fields that name a place relative to the party, so the command means something else once the party moves. */
const PLACE_FIELDS = ['direction', 'x', 'y', 'feature_id'] as const;

/** What the player saw when they chose an action, to tell whether it still fits when it would send. */
interface Situation {
  mode: string | null;
  /** The party's cell, or `null` in town. */
  cell: string | null;
  /** Whether bxapi listed the command as legal. */
  legal: boolean;
  /** The ability scores of the character who waits in town, or `null` when nobody waits. */
  recruit: string | null;
}

/**
 * Tells one character who waits in town from the next by their dice, or `null` when nobody waits. The game service gives a
 * recruit no ID.
 *
 * @param recruit - `PlayerView.town_recruit`, or the event of the roll.
 */
export function recruitKey(recruit: Pick<RecruitView, 'ability_rolls'> | null | undefined): string | null {
  return recruit == null ? null : JSON.stringify(recruit.ability_rolls);
}

function situationOf(store: TableStore, commandType: string): Situation {
  const game = store.getState().game;
  const location = game?.view.location;
  return {
    mode: game?.mode ?? null,
    cell:
      location?.kind === 'dungeon'
        ? `${location.dungeon_id}:${location.level_number}:${location.position?.join(',') ?? ''}`
        : location?.kind === 'wilderness'
          ? `road:${game?.view.travel?.at ?? ''}`
          : null,
    legal: game?.commands.some((command) => command.command_type === commandType) ?? false,
    recruit: recruitKey(game?.view.town_recruit),
  };
}

/** Why a waiting action no longer fits after the mode changes, by the new mode. `encounter` names the groups. */
const MODE_CHANGES: Record<string, string> = {
  battle: 'a battle began',
  tactical: 'a battle began',
  exploring: 'the fight ended',
  town: 'the party returned to town',
  traveling: 'the party is in the wilderness',
  game_over: 'the game ended',
  victory: 'the game ended',
  left: 'the game ended',
};

/**
 * Why a waiting action no longer fits, or `null` when it still does.
 *
 * @param ctx - The text context of the game state now, which names the groups of an encounter that began.
 */
function staleReason(command: GameCommand, then: Situation, now: Situation, ctx: TextContext): string | null {
  if (now.mode !== then.mode) {
    if (now.mode === 'encounter') return `${encounterAudience(ctx).text} appeared`;
    return MODE_CHANGES[now.mode ?? ''] ?? 'the situation changed';
  }
  if (then.legal && !now.legal) return "it's no longer available";
  if (now.cell !== then.cell && PLACE_FIELDS.some((field) => field in command))
    return 'the party moved first';
  // The person chose for one set of scores, and a friend's roll replaced them.
  if (command.command_type === 'enrol_recruit' && now.recruit !== then.recruit)
    return 'the situation changed';
  return null;
}

/** Why an order for another game of the table wasn't sent. */
const REPLACED = 'the situation changed';

function droppedMessage(command: GameCommand, reason: string): string {
  return `Couldn't ${commandInfo(command.command_type).phrase} because ${reason}.`;
}

interface Waiting {
  key: string;
  /** The game that the person chose it in. */
  chosenIn: ChosenGame;
  command: GameCommand;
  display: RefusalDisplay;
  walk: WalkStep | undefined;
  questionId: string | undefined;
  after: SendOptions['after'];
  timeLimitMs: number | undefined;
  situation: Situation;
  queuedAt: number;
  ctx: { current: TextContext };
  promise: Promise<SendResult>;
  resolve: (result: SendResult) => void;
}

interface Lane {
  inFlight: { key: string; promise: Promise<SendResult> } | null;
  queue: Waiting[];
  timer: ReturnType<typeof setTimeout> | null;
}

const lanes = new WeakMap<TableStore, Lane>();

function laneOf(store: TableStore): Lane {
  let lane = lanes.get(store);
  if (!lane) {
    lane = { inFlight: null, queue: [], timer: null };
    lanes.set(store, lane);
  }
  return lane;
}

function publishQueue(store: TableStore, lane: Lane): void {
  store.setState({ queuedCommands: lane.queue.map((waiting) => waiting.command.command_type) });
}

/** The same command with the same fields, so a double click on one control queues once. */
function commandKey(command: GameCommand): string {
  return JSON.stringify(
    Object.keys(command)
      .sort()
      .map((field) => [field, command[field]]),
  );
}

/** Gives the order that a friend asked for. */
async function agreeToOrder(api: OrderApi, tableId: string, questionId: string): Promise<CommandResult> {
  const { result } = await api.answerOrder(tableId, questionId, 'agree');
  if (result === null) throw new Error('The answer has no result.');
  return result;
}

/** The buyer gets the result on the table's connection once every friend has answered. */
function awaitPayment(
  store: TableStore,
  chosenIn: ChosenGame,
  id: string,
  sentAtSnapshot: number,
): Promise<CommandResult | null> {
  return new Promise((resolve) => {
    const check = () => {
      const { paymentEnd, status, removed, snapshotNumber, orderQuestions } = store.getState();
      const ended = paymentEnd?.id === id;
      // A reconnect can miss the final answer. Wait through it if the question is still open.
      const gone =
        snapshotNumber !== sentAtSnapshot && !orderQuestions.some((question) => question.id === id);
      if (!ended && !gone && status !== 'closed' && removed === null && stillPlays(store, chosenIn)) return;
      unsubscribe();
      resolve(ended ? (paymentEnd.payment_result ?? null) : null);
    };
    const unsubscribe = store.subscribe(check);
    check();
  });
}

/** The answer to a request, or the error of a server that doesn't respond when none has come within the limit. */
async function answerWithin<T>(request: Promise<T>, limitMs: number | undefined): Promise<T> {
  if (limitMs === undefined) return request;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new BxvttProblemError({
            type: 'about:blank',
            title: 'Service Unavailable',
            status: 503,
            code: 'server_unavailable',
            detail: 'The server gave no answer in time.',
          }),
        ),
      limitMs,
    );
  });
  try {
    return await Promise.race([request, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Sends one command now and records it as the lane's command in flight. */
function transmit(
  store: TableStore,
  lane: Lane,
  chosenIn: ChosenGame,
  key: string,
  command: GameCommand,
  display: RefusalDisplay,
  ctx: { current: TextContext },
  walk?: WalkStep,
  questionId?: string,
  after?: SendOptions['after'],
  timeLimitMs?: number,
): Promise<SendResult> {
  const state = store.getState();
  const game = state.game;
  if (game === null) {
    pump(store, lane);
    return Promise.resolve({ status: 'skipped', reason: 'no_game', message: 'No game is running.' });
  }
  if (after !== undefined && (after.session_id !== game.session_id || after.revision !== game.revision)) {
    pump(store, lane);
    return Promise.resolve({ status: 'skipped', reason: 'stale', message: 'The game changed.' });
  }
  const run = async (): Promise<SendResult> => {
    store.setState({ pendingCommand: command.command_type });
    try {
      const request = giveOrder(store, chosenIn, (api) =>
        questionId !== undefined
          ? agreeToOrder(api, state.tableId, questionId)
          : walk === undefined
            ? api.sendCommand(state.tableId, command, game.revision)
            : api.sendCommand(state.tableId, command, game.revision, walk),
      );
      const answer = await answerWithin(request, timeLimitMs);
      const result =
        answer.pending_payment === undefined
          ? answer
          : await awaitPayment(store, chosenIn, answer.pending_payment, state.snapshotNumber);
      // The line beside the actions tells the buyer when a friend says no.
      if (result === null) return { status: 'conflict', message: null };
      store.getState().receiveGame(result.game);
      if (!result.accepted) {
        const sentences = describeRejections(result.rejections, ctx.current, {
          command: command.command_type,
          hex: 'hex' in command && command.hex != null,
        });
        if (display === 'toast') refusalToast(sentences);
        return {
          status: 'refused',
          message: sentences.join(' '),
          sentences,
          rejections: result.rejections,
          result,
        };
      }
      // A notice that waits is about an act before this one, and would take the line from what this one did.
      dropHeldNotice();
      return { status: 'accepted', result };
    } catch (error) {
      if (error instanceof OrderDropped) {
        const message = droppedMessage(command, REPLACED);
        if (display === 'toast') toast.info(message, { id: 'command-dropped' });
        return { status: 'skipped', reason: 'stale', message };
      }
      if (isProblem(error, 'walk_stopped')) {
        await refreshGame(store);
        const { stopped_by, acted_first } = error.problem;
        return {
          status: 'conflict',
          message: null,
          walkOver: { stoppedBy: stopped_by ?? null, actedFirst: acted_first ?? null },
        };
      }
      if (isProblem(error, 'revision_conflict') && walk !== undefined) {
        // The walk says so itself, and only while it is on screen.
        await refreshGame(store);
        dropNoticeOfRefusal();
        const actedFirst = error.problem.acted_first;
        return actedFirst === undefined
          ? { status: 'conflict', message: null }
          : { status: 'conflict', message: null, walkOver: { stoppedBy: null, actedFirst } };
      }
      if (isProblem(error, 'revision_conflict')) {
        const noReferee = state.table?.kind === 'no_referee';
        // At a table with a referee, a battle on the grid answers in its own words, because the player chose from a
        // state that has moved on.
        if (game.mode === 'tactical' && !noReferee) toast.info(TACTICAL_CONFLICT, { id: 'command-conflict' });
        else if (!noReferee) announceNotice('table_changed');
        await refreshGame(store);
        // The friend's act is in the feed by now, so the sentence can say what it was.
        if (!noReferee) return { status: 'conflict', message: null };
        const first = actedFirst(error, store);
        if (display === 'inline') {
          // The caller shows it beside what the person pressed, which can cover the line beside the actions.
          dropNoticeOfRefusal();
          return { status: 'conflict', message: first ?? GAME_CHANGED };
        }
        announceNotice('table_changed', { noReferee, actedFirst: first });
        return { status: 'conflict', message: null };
      }
      return errorResult(error, display, store);
    } finally {
      lane.inFlight = null;
      store.setState({ pendingCommand: null, paymentEnd: null });
      pump(store, lane);
    }
  };
  const promise = run();
  lane.inFlight = { key, promise };
  return promise;
}

/**
 * Sends the next waiting action when nothing is in flight and the pacing allows. An action that waited too long,
 * or whose situation changed, is dropped with one calm line instead.
 */
function pump(store: TableStore, lane: Lane): void {
  if (lane.timer !== null) {
    clearTimeout(lane.timer);
    lane.timer = null;
  }
  const now = Date.now();
  while (lane.queue.length > 0) {
    const head = lane.queue[0];
    if (!head) break;
    if (head.walk !== undefined && store.getState().walk?.id !== head.walk.id) {
      // The walk ended while its step waited, so the party stays.
      lane.queue.shift();
      head.resolve({ status: 'skipped', reason: 'stale', message: 'The walk stopped.' });
      continue;
    }
    let message: string | null = null;
    let reason: SkipReason = 'stale';
    if (now - head.queuedAt >= QUEUED_COMMAND_MAX_WAIT_MS) {
      message = droppedMessage(head.command, 'the action before it took too long');
      reason = 'expired';
    } else if (lane.inFlight === null) {
      const stale = stillPlays(store, head.chosenIn)
        ? staleReason(
            head.command,
            head.situation,
            situationOf(store, head.command.command_type),
            store.getState().baseTextContext,
          )
        : REPLACED;
      if (stale !== null) message = droppedMessage(head.command, stale);
    }
    if (message !== null) {
      lane.queue.shift();
      if (head.display === 'toast') toast.info(message, { id: 'command-dropped' });
      head.resolve({ status: 'skipped', reason, message });
      continue;
    }
    if (lane.inFlight !== null) {
      // Wake up to drop the head if the command in flight takes too long.
      lane.timer = setTimeout(() => pump(store, lane), head.queuedAt + QUEUED_COMMAND_MAX_WAIT_MS - now);
      break;
    }
    const wait = slotWait(store, now);
    if (wait > 0) {
      lane.timer = setTimeout(() => pump(store, lane), wait);
      break;
    }
    lane.queue.shift();
    takeSendSlot(store, now);
    const sent = transmit(
      store,
      lane,
      head.chosenIn,
      head.key,
      head.command,
      head.display,
      head.ctx,
      head.walk,
      head.questionId,
      head.after,
      head.timeLimitMs,
    );
    void sent.then(head.resolve);
    break;
  }
  publishQueue(store, lane);
}

/**
 * Sends bxapi commands for the open table.
 *
 * `send` attaches the current revision as `expected_revision`, applies the new game state, and explains a
 * refusal with `describeRejection`. One command is in flight at a time, and the client sends at most
 * {@link COMMANDS_PER_SECOND} a second:
 *
 * - A deliberate action (the default) never drops silently. While another command is in flight or the client
 *   paces commands, it waits in a short queue and sends in order with the revision of that moment. The same
 *   command twice, such as a double click, waits once. A waiting action that no longer fits when its turn comes
 *   (someone restored a save, the mode changed, bxapi no longer lists it, or the party moved to another cell and the
 *   command names a direction, cell, or feature), or that waited longer than {@link QUEUED_COMMAND_MAX_WAIT_MS}, is dropped
 *   with one calm line.
 * - A repeatable input (`{ repeatable: true }`), such as a held movement key, is dropped without a word while
 *   another command is in flight, while actions wait, or while the client paces commands.
 *
 * `send` belongs to the game on the screen when the component rendered. Once a restored save puts another game in its
 * place, everything that this `send` still has to do is dropped, the rest of a batch and each retry included.
 *
 * `pendingType` names the action the player asked for most recently that hasn't finished: a waiting action,
 * or the command in flight. So `loading={pendingType === 'rest'}` shows a spinner on Rest while it waits.
 *
 * ```tsx
 * const { send, pendingType } = useSendCommand();
 * <Button loading={pendingType === 'search'} onClick={() => send({ command_type: 'search', kind: 'secret_doors' })}>Search</Button>
 *
 * // A held movement key: drop the extra presses.
 * send({ command_type: 'move_party', direction: 'north' }, { repeatable: true });
 *
 * // Inline display: show the refusal next to the form instead of a toast.
 * const result = await send(command, { display: 'inline' });
 * if (result.status !== 'accepted') setError(result.message);
 * ```
 *
 * @returns `send`; whether a command is in flight or waiting; the latest such command type; and every one of
 *   them, the command in flight first.
 */
export function useSendCommand(): {
  send: (command: GameCommand, options?: SendOptions) => Promise<SendResult>;
  pending: boolean;
  pendingType: string | null;
  pendingTypes: readonly string[];
} {
  const store = useTableStoreApi();
  const chosenIn = useChosenGame();
  const inFlightType = useTableStore((s) => s.pendingCommand);
  const queued = useTableStore((s) => s.queuedCommands);
  const ctxRef = useLatest<TextContext>(useTextContext());

  const send = useCallback(
    async (command: GameCommand, options: SendOptions = {}): Promise<SendResult> => {
      const display = options.display ?? 'toast';
      const { walk, questionId, after, timeLimitMs } = options;
      if (walk === undefined) store.getState().endWalk();
      const lane = laneOf(store);
      if (store.getState().game === null) {
        const message = 'No game is running.';
        if (display === 'toast') toast.warning(message);
        return { status: 'skipped', reason: 'no_game', message };
      }
      const busy = lane.inFlight !== null || lane.queue.length > 0;

      if (options.repeatable) {
        // Pacing is silent: a held key drops the extra presses instead of stacking notices or steps.
        if (busy)
          return { status: 'skipped', reason: 'busy', message: 'Another action is still on its way.' };
        if (!takeSendSlot(store))
          return {
            status: 'skipped',
            reason: 'throttled',
            message: "You're acting too quickly.",
          };
        return transmit(
          store,
          lane,
          chosenIn,
          commandKey(command),
          command,
          display,
          ctxRef,
          walk,
          questionId,
          after,
          timeLimitMs,
        );
      }

      const key = commandKey(command);
      if (lane.inFlight?.key === key) return lane.inFlight.promise;
      const twin = lane.queue.find((waiting) => waiting.key === key);
      if (twin) return twin.promise;
      if (!busy && takeSendSlot(store))
        return transmit(
          store,
          lane,
          chosenIn,
          key,
          command,
          display,
          ctxRef,
          walk,
          questionId,
          after,
          timeLimitMs,
        );
      if (lane.queue.length >= MAX_QUEUED_COMMANDS) {
        const message = 'Several actions are still on their way.';
        if (display === 'toast') toast.info(message, { id: 'command-queue-full' });
        return { status: 'skipped', reason: 'busy', message };
      }
      let resolve: (result: SendResult) => void = () => {};
      const promise = new Promise<SendResult>((done) => {
        resolve = done;
      });
      lane.queue.push({
        key,
        chosenIn,
        command,
        display,
        walk,
        questionId,
        after,
        timeLimitMs,
        situation: situationOf(store, command.command_type),
        queuedAt: Date.now(),
        ctx: ctxRef,
        promise,
        resolve,
      });
      pump(store, lane);
      return promise;
    },
    [store, chosenIn, ctxRef],
  );

  const pendingTypes = useMemo(
    () => (inFlightType === null ? queued : [inFlightType, ...queued]),
    [inFlightType, queued],
  );
  return {
    send,
    pending: pendingTypes.length > 0,
    pendingType: queued.at(-1) ?? inFlightType,
    pendingTypes,
  };
}

/**
 * Asks a friend for an order. The open question arrives on the table's connection. Like any act, it ends this browser's
 * walk, which would take the party away from what the question is about.
 *
 * @param store - The open table.
 * @param chosenIn - The game that the person chose the order in.
 * @param order - The order, for a member whom the friend plays.
 */
export async function askFriend(store: TableStore, chosenIn: ChosenGame, order: AskedOrder): Promise<void> {
  const { tableId, game, endWalk } = store.getState();
  if (game === null) return;
  endWalk();
  try {
    await giveOrder(store, chosenIn, (api) => api.askOrder(tableId, order, game.revision));
  } catch (error) {
    if (isProblem(error, 'revision_conflict')) {
      await refreshGame(store);
      announceNotice('table_changed', { noReferee: true, actedFirst: actedFirst(error, store) });
    } else errorResult(error, 'toast', store);
  }
}

/** Whether the user may send this command, the one inside a `hold_until_encounter_ends` included. */
function canSendNow(ctx: PermissionContext, command: GameCommand): Permission {
  const permission = canSendCommand(ctx, command.command_type);
  const held = command.command_type === 'hold_until_encounter_ends' ? command.command : null;
  // bxapi refuses someone who would join a full party later too.
  const joins =
    typeof held === 'object' && held !== null && 'command_type' in held && held.command_type === 'join_party';
  const full = permission.allowed && joins && ctx.game !== null ? partyFullReason(ctx.game) : null;
  return full === null ? permission : { allowed: false, reason: full };
}

/**
 * Sends referee commands. It is `useSendCommand` with a check first: the user is a referee, the lens is on,
 * and the command is a legal referee command now.
 *
 * ```tsx
 * const { send } = useSendRefereeCommand();
 * await send({ command_type: 'advance_time', amount: 1, unit: 'turn' });
 * ```
 */
export function useSendRefereeCommand(): ReturnType<typeof useSendCommand> {
  const inner = useSendCommand();
  const permissionRef = useLatest(usePermissionContext());
  const innerSend = inner.send;
  const send = useCallback(
    async (command: GameCommand, options: SendOptions = {}): Promise<SendResult> => {
      const permission = canSendNow(permissionRef.current, command);
      if (!permission.allowed) {
        if ((options.display ?? 'toast') === 'toast') toast.warning(permission.reason);
        return { status: 'skipped', reason: 'not_allowed', message: permission.reason };
      }
      return innerSend(command, options);
    },
    [innerSend, permissionRef],
  );
  return { ...inner, send };
}

/** What happened to a declaration request. */
export type DeclarationResult =
  | { status: 'saved'; declarations: DeclarationsState }
  | { status: 'skipped'; reason: 'busy'; message: string }
  | ErrorResult;

/** What happened to a request to resolve a round. */
export type ResolveResult =
  /** The round resolved. The store holds the new game and declarations. */
  | { status: 'resolved'; result: ResolveRoundResult }
  /** bxapi refused the round. `refusals` explains each refused declaration, with its member. */
  | {
      status: 'refused';
      message: string;
      refusals: Array<{ memberId: string | null; text: string }>;
      result: ResolveRoundResult;
    }
  | { status: 'skipped'; reason: 'busy'; message: string }
  | ErrorResult;

/**
 * Saves and clears battle declarations, and resolves the round.
 *
 * ```tsx
 * const { declare, resolve, pending } = useSendDeclaration();
 * await declare('character-0001', { action: 'attack', target_group_id: 'group-0001' });
 * await resolve(); // or resolve({ fillWithHold: true }) for a referee resolving early
 * ```
 */
export function useSendDeclaration(): {
  declare: (
    memberId: string,
    declaration: DeclarationBody,
    options?: SendOptions,
  ) => Promise<DeclarationResult>;
  clear: (memberId: string, options?: SendOptions) => Promise<DeclarationResult>;
  /** Has the characters whose player is away hold, in a game with no referee. One who deserts flees. */
  holdForAway: (options?: SendOptions) => Promise<DeclarationResult>;
  resolve: (options?: SendOptions & { fillWithHold?: boolean }) => Promise<ResolveResult>;
  pending: boolean;
} {
  const store = useTableStoreApi();
  const chosenIn = useChosenGame();
  const pending = useTableStore((s) => s.pendingDeclaration);
  const ctxRef = useLatest<TextContext>(useTextContext());

  const run = useCallback(
    async <T>(
      work: (api: OrderApi, tableId: string) => Promise<T>,
    ): Promise<{ ok: true; value: T } | { ok: false; error: unknown } | null> => {
      if (store.getState().pendingDeclaration) return null;
      store.setState({ pendingDeclaration: true });
      try {
        return {
          ok: true,
          value: await giveOrder(store, chosenIn, (api) => work(api, store.getState().tableId)),
        };
      } catch (error) {
        return { ok: false, error };
      } finally {
        store.setState({ pendingDeclaration: false });
      }
    },
    [store, chosenIn],
  );

  /**
   * Takes the declarations of an answer, unless the server has pushed some since the request. The server pushes to this
   * browser before it answers, so an answer that arrives after a push says nothing new, and it can be older: a friend's
   * declaration can end the round while the answer is on its way.
   */
  const take = useCallback(
    (declarations: DeclarationsState, before: DeclarationsState | null) => {
      if (store.getState().declarations === before) store.getState().receiveDeclarations(declarations);
    },
    [store],
  );

  const save = useCallback(
    async (
      work: (api: OrderApi, tableId: string) => Promise<DeclarationsState>,
      options: SendOptions,
    ): Promise<DeclarationResult> => {
      const before = store.getState().declarations;
      const outcome = await run(work);
      if (outcome === null)
        return { status: 'skipped', reason: 'busy', message: 'Your last action is still on its way.' };
      if (!outcome.ok) return errorResult(outcome.error, options.display ?? 'toast', store);
      take(outcome.value, before);
      return { status: 'saved', declarations: outcome.value };
    },
    [run, store, take],
  );

  const declare = useCallback(
    (memberId: string, declaration: DeclarationBody, options: SendOptions = {}) => {
      // The choice is for the round this user sees, so the server refuses it once another round is open.
      const round = store.getState().declarations?.round ?? undefined;
      return save((api, tableId) => api.declare(tableId, memberId, declaration, round), options);
    },
    [save, store],
  );

  const clear = useCallback(
    (memberId: string, options: SendOptions = {}) =>
      save((api, tableId) => api.clearDeclaration(tableId, memberId), options),
    [save],
  );

  const holdForAway = useCallback(
    (options: SendOptions = {}) => {
      const round = store.getState().declarations?.round ?? undefined;
      return save((api, tableId) => api.holdForAway(tableId, round), options);
    },
    [save, store],
  );

  const resolve = useCallback(
    async (options: SendOptions & { fillWithHold?: boolean } = {}): Promise<ResolveResult> => {
      const display = options.display ?? 'toast';
      const before = store.getState().declarations;
      const outcome = await run((api, tableId) => api.resolveRound(tableId, options.fillWithHold ?? false));
      if (outcome === null)
        return { status: 'skipped', reason: 'busy', message: 'The round is already resolving.' };
      if (!outcome.ok) return errorResult(outcome.error, display, store);
      const result = outcome.value;
      store.getState().receiveGame(result.game);
      take(result.declarations, before);
      if (result.accepted) return { status: 'resolved', result };
      const refusals = result.declarations.refusals.map((refusal) => ({
        memberId: refusal.member_id,
        text: describeRejection({ code: refusal.code, params: toParamMap(refusal.params) }, ctxRef.current),
      }));
      const message = refusals.map((r) => r.text).join(' ');
      if (display === 'toast') refusalToast(refusals.map((r) => r.text));
      return { status: 'refused', message, refusals, result };
    },
    [run, store, ctxRef, take],
  );

  return { declare, clear, holdForAway, resolve, pending };
}

/**
 * Runs any other API request with a pending state, an error toast, and an optional success toast. Use it for
 * saves, seats, notes, annotations, and the referee's HTTP tools.
 *
 * ```tsx
 * const { run, pending } = useApiAction();
 * await run(() => getApi().createSave(tableId, label), { success: 'Game saved' });
 * ```
 *
 * @returns `run`, which resolves to the response or `null` after a failure, and whether a request is running.
 */
export function useApiAction(): {
  run: <T>(
    work: () => Promise<T>,
    options?: { success?: string; errorTitle?: string; display?: RefusalDisplay },
  ) => Promise<{ ok: true; value: T } | { ok: false; problem: ProblemMessage }>;
  pending: boolean;
} {
  const [count, setCount] = useState(0);
  const run = useCallback(
    async <T>(
      work: () => Promise<T>,
      options: { success?: string; errorTitle?: string; display?: RefusalDisplay } = {},
    ): Promise<{ ok: true; value: T } | { ok: false; problem: ProblemMessage }> => {
      setCount((n) => n + 1);
      try {
        const value = await work();
        if (options.success) toast.success(options.success);
        return { ok: true, value };
      } catch (error) {
        const problem = describeProblem(error);
        if ((options.display ?? 'toast') === 'toast' && !hasOwnScreen(problem) && !gameMovedOn(error)) {
          // A refused document has its own sentence, and the title above it would only repeat it.
          const repeats = options.errorTitle === undefined || problem.engineDetail !== undefined;
          toast.error(options.errorTitle ?? problem.title, {
            description: repeats ? problem.detail : underTitle(problem),
            id: `problem-${problem.code}`,
          });
        }
        return { ok: false, problem };
      } finally {
        setCount((n) => n - 1);
      }
    },
    [],
  );
  return { run, pending: count > 0 };
}
