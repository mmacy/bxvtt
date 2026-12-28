import type { Context } from '../context';
import { ApiError } from '../errors';
import { personName } from './authority';

/** How many cancelled questions the server remembers. An answer that crosses a cancellation arrives within seconds. */
const KEPT = 200;

/** A question that the person who asked it cancelled. */
interface Cancelled {
  tableId: string;
  askerId: string;
  /** The person it was for, or `null` when it was for everyone in the game. */
  playerId: string | null;
}

/**
 * The questions that the people who asked them cancelled lately, in memory, so a friend whose answer comes too late reads
 * who cancelled it.
 */
export class CancelledQuestions {
  private readonly cancelled = new Map<string, Cancelled>();

  /** @param ctx - The server's services. */
  constructor(private readonly ctx: Context) {}

  /**
   * Remembers a question that its asker cancelled.
   *
   * @param questionId - The question's ID.
   * @param question - Its game, who asked it, and whom.
   */
  add(questionId: string, question: Cancelled): void {
    this.cancelled.set(questionId, question);
    const [oldest] = this.cancelled.keys();
    if (this.cancelled.size > KEPT && oldest !== undefined) this.cancelled.delete(oldest);
  }

  /**
   * The refusal of an answer to a question that isn't open. It names the person who cancelled the question to anyone else
   * whom the question was for.
   *
   * @param tableId - The game's table ID.
   * @param userId - The person who answered.
   * @param questionId - The question's ID.
   */
  refusal(tableId: string, userId: string, questionId: string): ApiError {
    const question = this.cancelled.get(questionId);
    const told =
      question?.tableId === tableId &&
      question.askerId !== userId &&
      (question.playerId ?? userId) === userId;
    const name = told ? personName(this.ctx, question.askerId) : null;
    return new ApiError(
      'not_found',
      name === null ? 'The question closes before you can answer.' : `${name} cancels the question.`,
      { resource: 'question', id: questionId, ...(name === null ? {} : { name }) },
    );
  }
}
