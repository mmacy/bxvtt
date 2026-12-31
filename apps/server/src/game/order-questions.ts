import { isDeepStrictEqual } from 'node:util';
import type { PaymentPreview } from '@bxvtt/shared/bxapi';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  AnswerOrderRequest,
  AskedOrder,
  AskOrderRequest,
  Command,
  CommandResult,
  OrderQuestion,
  OrderQuestionEnd,
  PlayerView,
  Rejection,
  User,
} from '@bxvtt/shared/protocol';
import {
  AnswerOrderRequest as AnswerOrderRequestSchema,
  AskOrderRequest as AskOrderRequestSchema,
  PaymentOrder,
  orderedBy,
} from '@bxvtt/shared/protocol';
import type { Context } from '../context';
import { ApiError, notFound, parseBody } from '../errors';
import { NOT_OFFERED } from '../game-words';
import { newId, now } from '../ids';
import { playerToAsk } from './authority';
import { CancelledQuestions } from './cancelled-questions';
import { flightOf } from './flight';
import { readSeats } from './seats';
import type { LiveGame } from './service';

/** How often the server looks for questions whose people have left or are away. */
const SWEEP_MS = 1000;

/** An open question, in memory. */
interface Question {
  id: string;
  askerId: string;
  /** Who gives the member's orders. */
  playerId: string;
  askedAt: number;
  /** The game and the {@link situationOf} that the question is about. */
  sessionId: string;
  gameNumber: number;
  situation: string;
}

interface PaymentQuestion extends Question {
  command: Command;
  order: PaymentOrder;
  payment: {
    buyer: User;
    revision: number;
    price: PaymentPreview;
    players: (string | null)[];
    agreed: string[];
    answer: 'agree' | 'away' | 'sending' | null;
  };
}

/** Only the server can open a payment question. It knows the price and who agreed to it. */
export type OpenQuestion = (Question & { command: AskedOrder; payment?: undefined }) | PaymentQuestion;

/** What the members this person plays would pay. */
function share({ payment: { price, players }, playerId }: PaymentQuestion): PaymentPreview {
  const theirs = (_: unknown, index: number) => players[index] === playerId;
  return {
    payers: price.payers.filter(theirs),
    payments_cp: price.payments_cp.filter(theirs),
    item_ids: price.item_ids.filter(theirs),
    rejections: [],
  };
}

/**
 * What has to stay as it is for a question to make sense: where the party stands, on the map the day and the flight, and in
 * an encounter how the monsters bear themselves and who of them is there. An act that changes none of these, such as lighting a torch, ends no question.
 */
export function situationOf(
  view: Pick<PlayerView, 'mode' | 'location' | 'travel' | 'encounter' | 'clock_rounds' | 'start_hour'>,
): string {
  const { mode, location, travel, encounter } = view;
  return JSON.stringify([
    mode,
    location.kind === 'dungeon'
      ? [location.dungeon_id, location.level_number, location.position]
      : location.kind === 'wilderness'
        ? [travel?.at, travel?.crossed_percent]
        : null,
    flightOf(view),
    encounter == null
      ? null
      : [
          encounter.stance,
          encounter.pursuit_gap_feet !== null,
          encounter.groups.map((group) => [group.id, group.count, group.fled]),
        ],
  ]);
}

/** Whether a member is in the party and alive, so they can still do what a question asks for. */
function canStillAct({ party }: PlayerView, memberId: string): boolean {
  const member = party.find(({ id }) => id === memberId);
  return member !== undefined && !member.conditions.includes('dead');
}

/** Whether a command is the order that a question asks for. */
function isAskedOrder(command: Command, asked: AskedOrder): boolean {
  return Object.entries(asked).every(([field, value]) => command[field] === value);
}

/**
 * The questions to friends in games with no referee. Talking and searching are the named member's own order, so a person
 * who wants a friend's character to do it asks the friend, and play goes on. When the friend agrees, the server sends the
 * command as the friend's, through the same checks as any order.
 *
 * Each person has at most one open question. It ends when the friend answers or gives the order without the card, when the
 * person who asked takes it back, asks something else, leaves, or is away, and when it no longer fits the game: see
 * {@link situationOf}. {@link AwayService} counts an open question as the game waiting for the friend. If the friend
 * goes away, anyone can give an order to talk or search. A payment proceeds without the absent friend's answer.
 */
export class OrderQuestions {
  /** The open questions of each game, oldest first. */
  private readonly open = new Map<string, OpenQuestion[]>();
  private readonly cancelled: CancelledQuestions;
  private readonly stopSweep: () => void;

  /**
   * @param ctx - The server's services.
   */
  constructor(private readonly ctx: Context) {
    this.cancelled = new CancelledQuestions(ctx);
    this.stopSweep = ctx.config.clock.every(SWEEP_MS, () => this.sweep());
  }

  /** Stops looking at the open questions. */
  close(): void {
    this.stopSweep();
  }

  /**
   * Asks a member's player for an order.
   *
   * @param tableId - The game's table ID.
   * @param user - The person who asks.
   * @param request - The order, and the state that the person saw.
   * @returns The open question. A person who asks the same thing again gets the one that is open.
   * @throws ApiError `forbidden` when the person doesn't act for the party or has nobody to ask about the member,
   *   `not_found` when nobody in the party has the ID, and `revision_conflict` when the game has moved on.
   */
  async ask(tableId: string, user: User, request: AskOrderRequest): Promise<OrderQuestion> {
    this.ctx.away.ordered(tableId, user.id);
    const { command } = request;
    const { game } = this.ctx;
    return game.lockedOrder(tableId, user.id, request.game_number, async () => {
      const live = await game.require(tableId);
      game.checkRevision(live, request.expected_revision, user.id);
      const playerId = playerToAsk(this.ctx, live, user, command.character_id);
      // The screens offer the act only while the game has it, and only for a living member.
      if (
        !live.legal.some(({ command_type }) => command_type === command.command_type) ||
        !canStillAct(live.view, command.character_id)
      )
        throw new ApiError('forbidden', NOT_OFFERED, { reason: 'not_offered' });
      const mine = this.of(tableId).find((question) => question.askerId === user.id);
      if (
        mine !== undefined &&
        !mine.payment &&
        mine.playerId === playerId &&
        isAskedOrder(command, mine.command)
      )
        return describe(mine);
      if (mine !== undefined) this.end(tableId, mine, 'withdrawn');
      const question: OpenQuestion = {
        id: newId('orq'),
        askerId: user.id,
        playerId,
        command,
        askedAt: this.ctx.config.clock.now(),
        sessionId: live.sessionId,
        gameNumber: live.number,
        situation: situationOf(live.view),
      };
      this.open.set(tableId, [...this.of(tableId), question]);
      this.send(tableId, question, null);
      return describe(question);
    });
  }

  /**
   * Returns the question ID if a friend still has to agree to the payment. The server checks the price and seats under
   * the table lock on every answer. Each friend approves all their members' shares together.
   */
  payment(
    live: LiveGame,
    user: User,
    command: Command,
    price: PaymentPreview,
    previous: PaymentQuestion | null,
  ): string | null {
    const { tableId, sessionId } = live;
    const seats = readSeats(this.ctx.db, tableId, sessionId);
    const players = price.payers.map((id) => orderedBy(live.view, seats, id));
    const { away } = this.ctx;
    away.update(tableId);
    const agreed = previous?.payment.agreed.slice() ?? [];
    if (previous) {
      const { payment, playerId } = previous;
      // Someone may have cancelled the question while bxapi checked the price.
      if (
        !this.of(tableId).includes(previous) ||
        !isDeepStrictEqual(payment.price, price) ||
        !isDeepStrictEqual(payment.players, players) ||
        payment.revision !== live.revision ||
        away.isAway(tableId, user.id)
      ) {
        this.end(tableId, previous, 'over');
        throw this.cancelled.refusal(tableId, playerId, previous.id);
      }
      if (payment.answer === 'agree') agreed.push(playerId);
    }
    const playerId = players.find(
      (id) => id !== null && id !== user.id && !agreed.includes(id) && !away.isAway(tableId, id),
    );
    if (!playerId) {
      if (previous) previous.payment.answer = 'sending';
      return null;
    }
    const mine = this.of(tableId).find((each) => each.askerId === user.id);
    if (mine && !previous) {
      if (
        mine.payment &&
        isDeepStrictEqual(mine.command, command) &&
        isDeepStrictEqual(mine.payment.price, price) &&
        isDeepStrictEqual(mine.payment.players, players)
      )
        return mine.id;
      this.end(tableId, mine, 'withdrawn');
    }
    const question: PaymentQuestion = {
      id: previous?.id ?? newId('orq'),
      askerId: user.id,
      playerId,
      command,
      askedAt: this.ctx.config.clock.now(),
      sessionId,
      gameNumber: live.number,
      situation: situationOf(live.view),
      order: PaymentOrder.parse(command),
      payment: { buyer: user, revision: live.revision, price, players, agreed, answer: null },
    };
    this.open.set(tableId, [...this.of(tableId).filter((each) => each !== previous), question]);
    if (previous && previous.playerId !== playerId)
      this.ctx.hub.send(
        tableId,
        () => ({
          type: 'order_questions',
          questions: this.forPerson(tableId, previous.playerId),
          ended: null,
        }),
        previous.playerId,
      );
    this.send(tableId, question, null);
    return question.id;
  }

  /** The buyer still gives the order. The payer authorizes only the share on the card. */
  private async pay(
    tableId: string,
    question: PaymentQuestion,
    answer: 'agree' | 'away',
    requestId: string,
  ): Promise<null> {
    const { payment, command, gameNumber } = question;
    if (payment.answer !== null) throw new ApiError('forbidden', NOT_OFFERED);
    payment.answer = answer;
    try {
      const result = await this.ctx.game.command(
        tableId,
        payment.buyer,
        'player',
        {
          command,
          game_number: gameNumber,
          expected_revision: payment.revision,
        },
        requestId,
        null,
        question,
      );
      if (result.pending_payment) return null;
      this.end(tableId, question, 'answered', [], result);
      return null;
    } catch (error) {
      this.end(tableId, question, 'over');
      throw error;
    }
  }

  /**
   * A friend answers `agree` to talk or search, or `pay` to approve a purchase. When every payer here agrees,
   * the buyer gives the order.
   *
   * @param tableId - The game's table ID.
   * @param user - The person who answers.
   * @param questionId - The question's ID.
   * @param answer - The answer.
   * @param requestId - The request ID, for bxapi's log.
   * @param signInId - The sign-in of the person's browser.
   * @returns What the order to talk or search did, or `null` after any other answer.
   * @throws ApiError `not_found` when the question isn't open or isn't about the person, `forbidden` when the answer isn't
   *   theirs to give, and whatever refuses the order itself.
   */
  async answer(
    tableId: string,
    user: User,
    questionId: string,
    answer: AnswerOrderRequest['answer'],
    requestId: string,
    signInId: string | null,
  ): Promise<CommandResult | null> {
    const role = this.ctx.tables.requireMember(tableId, user);
    const question = this.require(tableId, user.id, questionId);
    this.ctx.away.ordered(tableId, user.id);
    // The screens offer the asker only a way to take it back, and nobody else that way.
    if ((answer === 'withdraw') !== (user.id === question.askerId))
      throw new ApiError('forbidden', NOT_OFFERED, { reason: 'not_offered' });
    if (question.payment?.answer === 'sending') throw this.cancelled.refusal(tableId, user.id, question.id);
    if (answer === 'refuse' || answer === 'withdraw') {
      if (answer === 'withdraw')
        this.cancelled.add(questionId, { tableId, askerId: user.id, playerId: question.playerId });
      this.end(tableId, question, answer === 'refuse' ? 'refused' : 'withdrawn');
      return null;
    }
    // An older page offers Search for every question except a parley. Its answer can't authorize a payment.
    if ((answer === 'pay') !== (question.payment !== undefined))
      throw new ApiError('forbidden', NOT_OFFERED, { reason: 'not_offered' });
    if (question.payment) return this.pay(tableId, question, 'agree', requestId);
    const { command, gameNumber } = question;
    const result = await this.ctx.game.command(
      tableId,
      user,
      role,
      { command, game_number: gameNumber },
      requestId,
      signInId,
      question,
    );
    // An accepted order has ended the question already. The game refused this one, and would refuse the same order again.
    if (!result.accepted)
      for (const each of this.of(tableId))
        if (!each.payment && isAskedOrder(command, each.command))
          this.end(tableId, each, 'answered', result.rejections);
    return result;
  }

  /**
   * Finds an open question that a person asked or has to answer.
   *
   * @param tableId - The table ID.
   * @param userId - The person.
   * @param questionId - The question's ID.
   * @throws ApiError `not_found` when there is none.
   */
  require(tableId: string, userId: string, questionId: string): OpenQuestion {
    const question = this.of(tableId).find(({ id }) => id === questionId);
    if (question === undefined || (question.askerId !== userId && question.playerId !== userId)) {
      throw this.cancelled.refusal(tableId, userId, questionId);
    }
    return question;
  }

  /**
   * The open questions that a person asked or has to answer, oldest first.
   *
   * @param tableId - The table ID.
   * @param userId - The person.
   */
  forPerson(tableId: string, userId: string): OrderQuestion[] {
    return this.of(tableId)
      .filter(({ askerId, playerId }) => askerId === userId || playerId === userId)
      .map(describe);
  }

  /**
   * The people who have a question to answer, whether they are here or not, and when each one's oldest opened. It never
   * asks who is here, because {@link AwayService} calls it to decide that.
   *
   * @param tableId - The table ID.
   */
  unanswered(tableId: string): Map<string, number> {
    const since = new Map<string, number>();
    for (const { playerId, askedAt } of this.of(tableId))
      if (!since.has(playerId)) since.set(playerId, askedAt);
    return since;
  }

  /**
   * Ends the questions that an order answers: the member's player, or someone who stands in for them, gave it without the
   * card.
   *
   * @param tableId - The table ID.
   * @param command - The order, which the game accepted.
   */
  given(tableId: string, command: Command): void {
    for (const question of this.of(tableId))
      if (!question.payment && isAskedOrder(command, question.command))
        this.end(tableId, question, 'answered');
  }

  /**
   * Ends the questions that no longer fit the game.
   *
   * @param tableId - The table ID.
   * @param live - The game now, or `null` when none runs.
   */
  review(tableId: string, live: LiveGame | null): void {
    const questions = this.of(tableId);
    if (questions.length === 0) return;
    const seats = live === null ? [] : readSeats(this.ctx.db, tableId, live.sessionId);
    const situation = live === null ? null : situationOf(live.view);
    for (const question of questions) {
      if (question.payment) {
        const { payment } = question;
        if (
          payment.answer !== 'sending' &&
          (live === null ||
            live.ended ||
            live.sessionId !== question.sessionId ||
            live.number !== question.gameNumber ||
            live.revision !== payment.revision ||
            payment.price.payers.some(
              (id, index) => orderedBy(live.view, seats, id) !== payment.players[index],
            ))
        )
          this.end(tableId, question, 'over');
        continue;
      }
      const { command, playerId, sessionId } = question;
      const stands =
        live !== null &&
        !live.ended &&
        live.sessionId === sessionId &&
        situation === question.situation &&
        canStillAct(live.view, command.character_id) &&
        orderedBy(live.view, seats, command.character_id) === playerId;
      if (!stands) this.end(tableId, question, 'over');
    }
  }

  /**
   * Ends the questions that a person asked or has to answer, when another profile takes their place in the game. The server
   * can't tell that the person at that profile is the one who asked.
   *
   * @param tableId - The game's table ID.
   * @param userId - The profile that had the place.
   */
  memberMoved(tableId: string, userId: string): void {
    for (const question of this.of(tableId)) {
      if (question.askerId === userId) this.end(tableId, question, 'withdrawn');
      else if (question.playerId === userId || question.payment?.players.includes(userId))
        this.end(tableId, question, 'over');
    }
  }

  /**
   * Forgets the questions of a table that was deleted.
   *
   * @param tableId - The table ID.
   */
  forgetTable(tableId: string): void {
    this.open.delete(tableId);
  }

  /** The open questions of a table. {@link end} replaces the list, so a loop over it can end them. */
  private of(tableId: string): readonly OpenQuestion[] {
    return this.open.get(tableId) ?? [];
  }

  /** Ends a question, if it is still open, and tells its two people how, and why the game refused the order if it did. */
  private end(
    tableId: string,
    question: OpenQuestion,
    reason: OrderQuestionEnd['reason'],
    rejections: Rejection[] = [],
    result?: CommandResult,
  ): void {
    const questions = this.of(tableId);
    if (!questions.includes(question)) return;
    const left = questions.filter((each) => each !== question);
    if (left.length === 0) this.open.delete(tableId);
    else this.open.set(tableId, left);
    const { id, askerId, playerId } = question;
    this.send(
      tableId,
      question,
      {
        id,
        user_id: askerId,
        player_id: playerId,
        reason,
        rejections,
        ...(question.payment ? { payment: true } : {}),
      },
      result,
    );
  }

  /** Sends the two people of a question the questions that each of them has now. */
  private send(
    tableId: string,
    { askerId, playerId }: OpenQuestion,
    ended: OrderQuestionEnd | null,
    result?: CommandResult,
  ): void {
    this.ctx.hub.send(tableId, ({ userId }) =>
      userId === askerId || userId === playerId
        ? {
            type: 'order_questions',
            questions: this.forPerson(tableId, userId),
            ended: result && ended && userId === askerId ? { ...ended, payment_result: result } : ended,
          }
        : null,
    );
  }

  private sweep(): void {
    const { away, tables } = this.ctx;
    for (const [tableId, questions] of [...this.open]) {
      try {
        for (const question of questions) {
          if (question.payment?.answer != null) continue;
          const { askerId, playerId } = question;
          if (tables.roleOf(tableId, askerId) === null || away.isAway(tableId, askerId))
            this.end(tableId, question, 'withdrawn');
          else if (tables.roleOf(tableId, playerId) === null) this.end(tableId, question, 'over');
          else if (away.isAway(tableId, playerId)) {
            if (!question.payment) this.end(tableId, question, 'away');
            else
              void this.pay(tableId, question, 'away', newId('req')).catch((error: unknown) => {
                this.ctx.log.warn({ err: error, table: tableId }, 'could not finish a purchase');
              });
          }
        }
      } catch (error) {
        this.ctx.log.error({ err: error, table: tableId }, 'could not look at a question about an order');
      }
    }
  }
}

/** A question as its two people see it. */
function describe(question: OpenQuestion): OrderQuestion {
  const { id, askerId, playerId, askedAt } = question;
  const base = { id, user_id: askerId, player_id: playerId, asked_at: now(askedAt) };
  return question.payment
    ? { ...base, command: question.order, payment: share(question) }
    : { ...base, command: question.command };
}

/** The path parameters of a table route. */
const TableParams = z.object({ tableId: z.string() });
/** The path parameters of an answer. */
const QuestionParams = z.object({ tableId: z.string(), questionId: z.string() });

/**
 * Registers the routes with which a member of a game with no referee asks a friend for an order and answers one. A refereed
 * table has no such questions.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerOrderQuestionRoutes(app: FastifyInstance, ctx: Context): void {
  app.post('/api/tables/:tableId/order-questions', async (request, reply) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    ctx.tables.requireMember(tableId, user);
    if (ctx.tables.isRefereed(tableId)) notFound('game', tableId);
    const body = parseBody(AskOrderRequestSchema, request);
    return reply.status(201).send({ question: await ctx.game.orderQuestions.ask(tableId, user, body) });
  });

  app.post('/api/tables/:tableId/order-questions/:questionId/answer', async (request) => {
    const { tableId, questionId } = QuestionParams.parse(request.params);
    const user = ctx.auth.user(request);
    ctx.tables.requireMember(tableId, user);
    const { answer } = parseBody(AnswerOrderRequestSchema, request);
    const { orderQuestions } = ctx.game;
    return {
      result: await orderQuestions.answer(tableId, user, questionId, answer, request.id, request.signInId),
    };
  });
}
