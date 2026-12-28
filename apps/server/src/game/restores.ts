import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  AnswerRestoreRequest,
  RestoreAnswer,
  RestoreQuestion,
  RestoreQuestionEnd,
  SaveEntry,
  User,
} from '@bxvtt/shared/protocol';
import { AnswerRestoreRequest as AnswerRestoreRequestSchema } from '@bxvtt/shared/protocol';
import type { Context } from '../context';
import { ApiError, parseBody } from '../errors';
import { inGame, NOT_OFFERED } from '../game-words';
import { newId, now } from '../ids';
import { checkHere, personName, restoreNeedsAgreement } from './authority';
import { CancelledQuestions } from './cancelled-questions';
import type { SaveService } from './saves';

/** How long a question about restoring a save stays open. */
export const QUESTION_MS = 5 * 60_000;
/** How often the server looks at the open questions. */
const SWEEP_MS = 1000;

/** An open question, in memory. */
interface OpenQuestion {
  id: string;
  save: SaveEntry;
  askerId: string;
  /** The sign-in of the browser that asked, or `null` when the server doesn't know it. */
  signInId: string | null;
  askedAt: number;
  /** Who has a say: the people who were here when the question opened, and anyone who answered it since. */
  asked: Set<string>;
  agreed: Set<string>;
  /** Whether a restore waits for the table's lock. */
  settling: boolean;
  /** What the members were last sent. */
  sent: string;
}

/**
 * Restores saves in games with no referee, by agreement of the people who are here. When nobody else is here, a request
 * restores at once. Otherwise it opens a question, one for each game, and play goes on.
 *
 * The server restores when everyone asked who is still here has agreed. One refusal, a withdrawal, {@link QUESTION_MS},
 * or a restart of the server ends the question. {@link AwayService} counts an open question as the game waiting for each
 * person who hasn't answered, so nobody's silence holds it up for long.
 */
export class RestoreQuestions {
  private readonly open = new Map<string, OpenQuestion>();
  private readonly cancelled: CancelledQuestions;
  private readonly stopSweep: () => void;

  /**
   * @param ctx - The server's services.
   * @param saves - The save service.
   */
  constructor(
    private readonly ctx: Context,
    private readonly saves: SaveService,
  ) {
    this.cancelled = new CancelledQuestions(ctx);
    this.stopSweep = ctx.config.clock.every(SWEEP_MS, () => this.sweep());
  }

  /** Stops looking at the open questions. */
  close(): void {
    this.stopSweep();
  }

  /**
   * Restores a save, or asks the others who are here.
   *
   * @param tableId - The game's table ID.
   * @param user - The person who wants to restore it.
   * @param saveId - The save ID.
   * @param signInId - The sign-in of the person's browser, which gets no notice of the restore when they play alone.
   * @param madeFor - The number of the game that the person chose the save in.
   * @returns The restored game, or the question.
   * @throws ApiError `revision_conflict` when the table has another game by now, `not_found` for a save of another game,
   *   `forbidden` when the person stepped away, `restore_pending` while another question is open, or what the restore failed
   *   with.
   */
  async ask(
    tableId: string,
    user: User,
    saveId: string,
    signInId: string | null,
    madeFor: number,
  ): Promise<RestoreAnswer> {
    this.ctx.away.ordered(tableId, user.id);
    return this.ctx.game.lockedOrder(tableId, user.id, madeFor, async () => {
      this.ctx.game.checkNumber(tableId, madeFor);
      this.ctx.tables.requireMember(tableId, user);
      this.ctx.campaigns?.requireFree(tableId, user.id);
      this.saves.checkVisit(tableId, saveId);
      const save = this.saves.entry(tableId, saveId);
      if (restoreNeedsAgreement(this.ctx, tableId)) {
        const others = this.ctx.away.here(tableId).filter((id) => id !== user.id);
        checkHere(this.ctx, tableId, user, 'restore');
        if (others.length > 0)
          return { game: null, question: this.start(tableId, user, save, others, signInId) };
      }
      const game = await this.saves.restoreLocked(tableId, user, saveId, signInId);
      this.end(tableId, 'restored', { by: user.id });
      return { game, question: null };
    });
  }

  /**
   * Takes a person's answer to the open question, and restores the save when it was the last one needed.
   *
   * @param tableId - The game's table ID.
   * @param user - The person.
   * @param questionId - The question's ID.
   * @param answer - The answer.
   * @returns The question as it is now, or `null` when it ended.
   * @throws ApiError `not_found` when the question isn't open, and `forbidden` when the person stepped away or the
   *   answer isn't theirs to give.
   */
  async answer(
    tableId: string,
    user: User,
    questionId: string,
    answer: AnswerRestoreRequest['answer'],
  ): Promise<RestoreQuestion | null> {
    this.ctx.tables.requireMember(tableId, user);
    const question = this.open.get(tableId);
    if (question?.id !== questionId) {
      throw this.cancelled.refusal(tableId, user.id, questionId);
    }
    this.ctx.away.ordered(tableId, user.id);
    // The screens offer the asker only a way to take it back, and nobody else that way.
    if ((answer === 'withdraw') !== (user.id === question.askerId))
      throw new ApiError('forbidden', NOT_OFFERED, { reason: 'not_offered' });
    if (answer === 'withdraw') {
      this.cancelled.add(questionId, { tableId, askerId: user.id, playerId: null });
      this.end(tableId, 'withdrawn', { by: user.id });
      return null;
    }
    this.ctx.away.update(tableId);
    checkHere(this.ctx, tableId, user, 'restore');
    if (answer === 'refuse') {
      this.end(tableId, 'refused', { by: user.id });
      return null;
    }
    question.asked.add(user.id);
    question.agreed.add(user.id);
    this.push(tableId, question);
    await this.settle(tableId, question);
    return this.question(tableId);
  }

  /**
   * The open question of a game, as its members see it.
   *
   * @param tableId - The table ID.
   * @returns The question, or `null` when none is open.
   */
  question(tableId: string): RestoreQuestion | null {
    const question = this.open.get(tableId);
    return question === undefined ? null : this.describe(tableId, question);
  }

  /**
   * The save that the open question of a game is about, which the server keeps while the question is open.
   *
   * @param tableId - The table ID.
   */
  savedFor(tableId: string): string | null {
    return this.open.get(tableId)?.save.id ?? null;
  }

  /**
   * The people whose answer the open question of a game lacks, whether they are here or not, and when it opened. It
   * never asks who is here, because {@link AwayService} calls it to decide that.
   *
   * @param tableId - The table ID.
   */
  unanswered(tableId: string): { userIds: string[]; since: number } | null {
    const question = this.open.get(tableId);
    if (question === undefined) return null;
    return {
      userIds: [...question.asked].filter((id) => !question.agreed.has(id)),
      since: question.askedAt,
    };
  }

  /**
   * Carries a person's say in the open question over to the profile that has their place in the game now. The person at that
   * profile answers anew, because the server can't tell that they are the one who agreed.
   *
   * A question that the person asked ends as withdrawn. Otherwise the others could agree to a restore in the name of someone
   * who never asked for it, such as a person who has just taken their place back.
   *
   * Call it after {@link AwayService.memberMoved}, which knows whether the person is here.
   *
   * @param tableId - The game's table ID.
   * @param fromId - The profile that had the place.
   * @param toId - The profile that has it now.
   */
  memberMoved(tableId: string, fromId: string, toId: string): void {
    const question = this.open.get(tableId);
    if (question === undefined) return;
    if (question.askerId === fromId) {
      this.end(tableId, 'withdrawn', { by: fromId });
      return;
    }
    if (!question.asked.delete(fromId)) return;
    question.agreed.delete(fromId);
    question.asked.add(toId);
    this.push(tableId, question);
  }

  /**
   * Ends the open question about a save that a person deleted.
   *
   * @param tableId - The game's table ID.
   * @param saveId - The save.
   * @param user - Who deleted it.
   */
  saveDeleted(tableId: string, saveId: string, user: User): void {
    const question = this.open.get(tableId);
    if (question === undefined || question.save.id !== saveId || question.settling) return;
    this.end(tableId, 'failed', saveGone(user.id, personName(this.ctx, user.id)));
  }

  /**
   * Forgets the question of a table that was deleted.
   *
   * @param tableId - The table ID.
   */
  forgetTable(tableId: string): void {
    this.open.delete(tableId);
  }

  private time(): number {
    return this.ctx.config.clock.now();
  }

  /** Opens a question. The caller holds the table's lock. */
  private start(
    tableId: string,
    user: User,
    save: SaveEntry,
    others: string[],
    signInId: string | null,
  ): RestoreQuestion {
    const pending = this.open.get(tableId);
    if (pending !== undefined) throw this.pending(pending, user);
    const question: OpenQuestion = {
      id: newId('rsq'),
      save,
      askerId: user.id,
      signInId,
      askedAt: this.time(),
      asked: new Set(others),
      agreed: new Set(),
      settling: false,
      sent: '',
    };
    this.open.set(tableId, question);
    this.push(tableId, question);
    return this.describe(tableId, question);
  }

  /** The refusal of a second question while one is open. */
  private pending({ askerId }: OpenQuestion, user: User): ApiError {
    const own = askerId === user.id;
    const name = personName(this.ctx, askerId);
    const subject = own ? "You've" : `${name ?? 'Someone else'} has`;
    return new ApiError(
      'restore_pending',
      `${subject} already asked to restore a save.`,
      own ? {} : { name },
    );
  }

  /** The people with a say who still have to answer. */
  private waiting(tableId: string, question: OpenQuestion): string[] {
    return this.ctx.away
      .withSay(tableId, question.askedAt)
      .filter((id) => question.asked.has(id) && !question.agreed.has(id) && id !== question.askerId);
  }

  private describe(tableId: string, question: OpenQuestion): RestoreQuestion {
    return {
      id: question.id,
      save: question.save,
      user_id: question.askerId,
      asked_at: now(question.askedAt),
      ends_at: now(question.askedAt + QUESTION_MS),
      waiting: this.waiting(tableId, question),
      agreed: [...question.agreed],
    };
  }

  /** Sends the question to everyone in the game when it changed. */
  private push(tableId: string, question: OpenQuestion): void {
    const message = {
      type: 'restore_question',
      question: this.describe(tableId, question),
      ended: null,
    } as const;
    const text = JSON.stringify(message);
    if (text === question.sent) return;
    question.sent = text;
    this.ctx.hub.broadcast(tableId, message);
  }

  /** Ends the open question of a game, if there is one, and tells everyone how. */
  private end(
    tableId: string,
    reason: RestoreQuestionEnd['reason'],
    { by = null, unanswered = [], problem = null }: EndDetails = {},
  ): void {
    const question = this.open.get(tableId);
    if (question === undefined) return;
    this.open.delete(tableId);
    this.tellEnd(tableId, question, reason, { by, unanswered, problem });
  }

  private tellEnd(
    tableId: string,
    question: OpenQuestion,
    reason: RestoreQuestionEnd['reason'],
    { by = null, unanswered = [], problem = null }: EndDetails,
  ): void {
    const ended: RestoreQuestionEnd = {
      id: question.id,
      user_id: question.askerId,
      reason,
      by_user_id: by,
      unanswered,
      problem,
    };
    this.ctx.hub.broadcast(tableId, { type: 'restore_question', question: null, ended });
  }

  private sweep(): void {
    for (const [tableId, question] of [...this.open]) {
      try {
        this.check(tableId, question);
      } catch (error) {
        this.ctx.log.error({ err: error, table: tableId }, 'could not look at a question about a restore');
      }
    }
  }

  /**
   * Ends a question whose asker left, whose game finished, whose save is gone, or whose time ran out, and restores when
   * nobody is left to answer.
   */
  private check(tableId: string, question: OpenQuestion): void {
    if (this.ctx.tables.roleOf(tableId, question.askerId) === null) {
      this.end(tableId, 'withdrawn', { by: question.askerId });
      return;
    }
    // The adventure ended meanwhile, so nobody's agreement is needed, and everyone has the end screen's saves.
    if (!question.settling && !restoreNeedsAgreement(this.ctx, tableId)) {
      this.end(tableId, 'withdrawn');
      return;
    }
    if (!question.settling) {
      try {
        this.saves.row(tableId, question.save.id);
      } catch (error) {
        const gone = error instanceof ApiError && error.code === 'not_found';
        this.end(tableId, 'failed', gone ? saveGone(null, null) : { problem: problemOf(error) });
        return;
      }
    }
    if (!question.settling && this.time() - question.askedAt >= QUESTION_MS) {
      this.end(tableId, 'lapsed', { unanswered: this.waiting(tableId, question) });
      return;
    }
    this.push(tableId, question);
    void this.settle(tableId, question);
  }

  /**
   * Whether everyone asked who is here has agreed. Someone who wants the restore has to be here too, so that it doesn't
   * happen when the last person closes their browser.
   */
  private agreed(tableId: string, question: OpenQuestion): boolean {
    return (
      this.ctx.tables.roleOf(tableId, question.askerId) !== null &&
      this.waiting(tableId, question).length === 0 &&
      this.ctx.away.here(tableId).some((id) => id === question.askerId || question.agreed.has(id))
    );
  }

  /** Restores the save when everyone has agreed. A failure goes to everyone, because no one request caused it. */
  private async settle(tableId: string, question: OpenQuestion): Promise<void> {
    if (question.settling || !this.agreed(tableId, question)) return;
    question.settling = true;
    try {
      await this.ctx.game.locked(tableId, async () => {
        // Someone may have refused, come back, or left while this waited for the lock.
        if (this.open.get(tableId) !== question || !this.agreed(tableId, question)) return;
        const asker = this.ctx.users.get(question.askerId);
        if (asker === null) return;
        // Nobody can take their agreement back from here on.
        this.open.delete(tableId);
        await this.saves.restoreLocked(tableId, asker, question.save.id, question.signInId, {
          kind: 'agreement',
          id: question.id,
          version: question.save.id,
          people: [question.askerId, ...question.agreed],
        });
        this.tellEnd(tableId, question, 'restored', { by: question.askerId });
      });
    } catch (error) {
      if (!(error instanceof ApiError))
        this.ctx.log.error({ err: error, table: tableId }, 'a restore failed');
      this.tellEnd(tableId, question, 'failed', { problem: problemOf(error) });
    } finally {
      question.settling = false;
    }
  }
}

/** What there is to say about the end of a question. */
interface EndDetails {
  by?: string | null;
  unanswered?: string[];
  problem?: RestoreQuestionEnd['problem'];
}

/** The end of a question whose save is gone, by who deleted it, when the server knows. */
function saveGone(userId: string | null, name: string | null): EndDetails {
  const how = name === null ? 'The save was deleted' : `${name} deleted the save`;
  return { by: userId, problem: { code: 'not_found', detail: `${how}, so it can't be restored.` } };
}

/** What everyone hears of an error that ended a question. */
function problemOf(error: unknown): RestoreQuestionEnd['problem'] {
  return error instanceof ApiError
    ? { code: error.code, detail: inGame(error).message }
    : {
        code: 'internal_error',
        detail: 'Something went wrong on the server. Ask the server host to check its log.',
      };
}

/** The path parameters of an answer. */
const QuestionParams = z.object({ tableId: z.string(), questionId: z.string() });

/**
 * Registers `POST /api/tables/{table_id}/restore-question/{question_id}/answer`, with which a member of a game with no
 * referee answers the open question. A refereed table has no questions.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerRestoreRoutes(app: FastifyInstance, ctx: Context): void {
  app.post('/api/tables/:tableId/restore-question/:questionId/answer', async (request) => {
    const { tableId, questionId } = QuestionParams.parse(request.params);
    const user = ctx.auth.user(request);
    ctx.tables.requireMember(tableId, user);
    const { answer } = parseBody(AnswerRestoreRequestSchema, request);
    return { question: await ctx.game.restores.answer(tableId, user, questionId, answer) };
  });
}
