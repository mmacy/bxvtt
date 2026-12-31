import { z } from 'zod';
import { GameNumber, MemberId, Timestamp, UserId } from './common';
import type { PaymentPreview } from '../bxapi';
import { CommandResult, type Rejection } from './game';

/**
 * In a game with no referee you can ask a friend to have their character talk or search. The friend gives the order.
 * When you spend a friend's coins or goods the server asks them to agree, and you still give the order.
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

/**
 * What the payer can read about a purchase. Keep only the fields the card needs. The server
 * holds the original command and never takes a replacement from the person who answers.
 */
export const PaymentOrder = z.discriminatedUnion('command_type', [
  z.object({
    command_type: z.literal('purchase_equipment'),
    character_id: MemberId,
    item_ids: z.array(z.string()),
  }),
  z.object({
    command_type: z.literal('purchase_healing'),
    character_id: MemberId,
    service: z.string(),
    spell_mode: z.string().nullish(),
  }),
  z.object({ command_type: z.literal('seek_retainers') }),
  z.object({ command_type: z.literal('use_feature'), feature_id: z.string(), use_id: z.string().nullish() }),
]);
export type PaymentOrder = z.infer<typeof PaymentOrder>;

/** An open question. Only the person who asked and the person who is asked receive it. */
const Question = z.strictObject({
  id: z.string(),
  /** Who asked. */
  user_id: UserId,
  /** Who gives the member's orders, and so answers. */
  player_id: UserId,
  asked_at: Timestamp,
});
/** A friend can give an order or agree to pay their share of a purchase or service. */
export const OrderQuestion = z.union([
  Question.extend({ command: AskedOrder, payment: z.undefined().optional() }),
  Question.extend({ command: PaymentOrder, payment: z.custom<PaymentPreview>((value) => value != null) }),
]);
/** An open question to a friend. */
export type OrderQuestion = z.infer<typeof OrderQuestion>;

/** How an {@link OrderQuestion} ended. */
export const OrderQuestionEnd = z.strictObject({
  payment: z.literal(true).optional(),
  /** Only the person who placed the order receives the result of a payment. */
  payment_result: CommandResult.optional(),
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
  game_number: GameNumber,
});
/** Body of a question to a friend. */
export type AskOrderRequest = z.infer<typeof AskOrderRequest>;

/** Response of `POST /api/tables/{table_id}/order-questions`. */
export const AskOrderResponse = z.strictObject({ question: OrderQuestion });
/** Response of a question to a friend. */
export type AskOrderResponse = z.infer<typeof AskOrderResponse>;

/**
 * Body of `POST /api/tables/{table_id}/order-questions/{question_id}/answer`. The person who asked sends `withdraw`, and
 * the member's player sends `agree` for an order, `pay` for a payment, or `refuse` for either.
 */
export const AnswerOrderRequest = z.strictObject({ answer: z.enum(['agree', 'pay', 'refuse', 'withdraw']) });
/** Body of an answer to an {@link OrderQuestion}. */
export type AnswerOrderRequest = z.infer<typeof AnswerOrderRequest>;

/** Only an agreement to talk or search returns a command result here. The buyer receives a payment result in `order_questions`. */
export const AnswerOrderResponse = z.object({ result: CommandResult.nullable() });
/** Response of an answer to an {@link OrderQuestion}. */
export type AnswerOrderResponse = z.infer<typeof AnswerOrderResponse>;
