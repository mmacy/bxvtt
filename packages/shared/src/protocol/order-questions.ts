import { z } from 'zod';
import { GameNumber, MemberId, Timestamp, UserId } from './common';
import { CommandResult, type Rejection } from './game';

/**
 * Questions to a friend in a `no_referee` game. Talking and searching are the named member's own order, so a person who
 * wants a friend's character to do it asks the friend. The friend's answer sends the command as the friend's own.
 */

/** The orders that a person can ask a friend for, with the fields of the commands that bxapi takes. */
export const AskedOrder = z.discriminatedUnion('command_type', [
  z.strictObject({ command_type: z.literal('parley'), character_id: MemberId }),
  z.strictObject({
    command_type: z.literal('search'),
    character_id: MemberId,
    kind: z.enum(['secret_doors', 'room_traps', 'construction']),
  }),
]);
/** An order that a person asks a friend for. */
export type AskedOrder = z.infer<typeof AskedOrder>;

/** An open question. Only the person who asked and the person who is asked receive it. */
export const OrderQuestion = z.strictObject({
  id: z.string(),
  /** Who asked. */
  user_id: UserId,
  /** Who gives the member's orders, and so answers. */
  player_id: UserId,
  command: AskedOrder,
  asked_at: Timestamp,
});
/** An open question to a friend. */
export type OrderQuestion = z.infer<typeof OrderQuestion>;

/** How an {@link OrderQuestion} ended. */
export const OrderQuestionEnd = z.strictObject({
  id: z.string(),
  user_id: UserId,
  player_id: UserId,
  /**
   * - `answered`: the member's player gave the order. The game may still have refused it, and `rejections` says why.
   * - `refused`: the member's player said no.
   * - `withdrawn`: the person who asked took it back, asked something else, went away, or left the game.
   * - `over`: the question no longer fits the game. The encounter changed or ended, the party moved, or the member's
   *   player left or plays the member no more.
   * - `away`: the member's player is away, so anyone here gives the order themselves.
   */
  reason: z.enum(['answered', 'refused', 'withdrawn', 'over', 'away']),
  /** Why the game refused the order that the player agreed to, and otherwise empty. */
  rejections: z.array(z.custom<Rejection>()),
});
/** How an {@link OrderQuestion} ended. */
export type OrderQuestionEnd = z.infer<typeof OrderQuestionEnd>;

/**
 * Body of `POST /api/tables/{table_id}/order-questions`. A person has one open question at a time, so a new one takes the
 * place of the last. `expected_revision` and `game_number` work as for a command.
 */
export const AskOrderRequest = z.strictObject({
  command: AskedOrder,
  expected_revision: z.number().int().min(0).optional(),
  game_number: GameNumber.optional(),
});
/** Body of a question to a friend. */
export type AskOrderRequest = z.infer<typeof AskOrderRequest>;

/** Response of `POST /api/tables/{table_id}/order-questions`. */
export const AskOrderResponse = z.strictObject({ question: OrderQuestion });
/** Response of a question to a friend. */
export type AskOrderResponse = z.infer<typeof AskOrderResponse>;

/**
 * Body of `POST /api/tables/{table_id}/order-questions/{question_id}/answer`. The person who asked sends `withdraw`, and
 * the member's player sends `agree` or `refuse`.
 */
export const AnswerOrderRequest = z.strictObject({ answer: z.enum(['agree', 'refuse', 'withdraw']) });
/** Body of an answer to an {@link OrderQuestion}. */
export type AnswerOrderRequest = z.infer<typeof AnswerOrderRequest>;

/** Response of an answer. After `agree`, `result` is what the command did, as for any command, and otherwise `null`. */
export const AnswerOrderResponse = z.object({ result: CommandResult.nullable() });
/** Response of an answer to an {@link OrderQuestion}. */
export type AnswerOrderResponse = z.infer<typeof AnswerOrderResponse>;
