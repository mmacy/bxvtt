import { z } from 'zod';
import { LIMITS, SaveId, Timestamp, UserId, displayString } from './common';
import { GameState } from './game';
import { ProblemCodeSchema } from './problems';

/** A saved game of the table. `autosave` marks a save the server made by itself. */
export const SaveEntry = z.object({
  current: z.boolean().optional(),
  restore: z.enum(['game', 'visit', 'apart', 'new_game', 'busy']).optional(),
  lobby_return: z.boolean().optional(),
  last_for_visit: z.boolean().optional(),
  party: z.array(z.string()).optional(),
  id: SaveId,
  session_id: z.string(),
  label: z.string().nullable(),
  autosave: z.boolean(),
  mode: z.string(),
  clock: z.object({ rounds: z.number().int(), turns: z.number().int(), days: z.number().int() }),
  /**
   * The game's start hour when the save was made (see `GameState.start_hour`), or `null` for a save from before the
   * server recorded it or from a game before osrlib 2.19.0. Pass it to `formatGameClock` with `clock.rounds`.
   * Optional in the type so that older fixtures still compile. This server always sends it.
   */
  start_hour: z.number().int().min(0).max(23).nullable().optional(),
  adventure_name: z.string(),
  created_by: UserId.nullable(),
  created_at: Timestamp,
});
/** A saved game of the table. */
export type SaveEntry = z.infer<typeof SaveEntry>;

/** Response of `GET /api/tables/{table_id}/saves`: every save of the table's games, newest first. */
export const SaveList = z.object({ items: z.array(SaveEntry) });
/** Response of `GET /api/tables/{table_id}/saves`. */
export type SaveList = z.infer<typeof SaveList>;

/** Body of `POST /api/tables/{table_id}/saves`. Any member may save. */
export const CreateSaveRequest = z.strictObject({
  label: displayString(LIMITS.saveLabel).optional(),
});
/** Body of `POST /api/tables/{table_id}/saves`. */
export type CreateSaveRequest = z.infer<typeof CreateSaveRequest>;

/** Body of `PATCH /api/tables/{table_id}/saves/{save_id}`. `null` removes the label. The save's creator or a referee may send it. */
export const RenameSaveRequest = z.strictObject({
  label: displayString(LIMITS.saveLabel).nullable(),
});
/** Body of `PATCH /api/tables/{table_id}/saves/{save_id}`. */
export type RenameSaveRequest = z.infer<typeof RenameSaveRequest>;

/**
 * A question to the people in a `no_referee` game: someone wants to restore a save, and everyone else who is here has
 * to agree. Play goes on while it is open. The server holds it in memory, one for each game, so a restart ends it.
 */
export const RestoreQuestion = z.strictObject({
  id: z.string(),
  /** The save that the person wants to restore. */
  save: SaveEntry,
  /** Who asked. Only they take the question back. */
  user_id: UserId,
  asked_at: Timestamp,
  /** When the question ends by itself. */
  ends_at: Timestamp,
  /**
   * Who hasn't answered, of the people whom the question waits for. Someone who becomes away or leaves drops off the
   * list, and someone who was asked is on it again once they are back. Someone who is away only because a round or the
   * party waited for them stays on it for the first 2 minutes. When it is empty, the server restores the save.
   */
  waiting: z.array(UserId),
  /** Who agreed. */
  agreed: z.array(UserId),
});
/** A question to the people in a `no_referee` game about restoring a save. */
export type RestoreQuestion = z.infer<typeof RestoreQuestion>;

/** How a {@link RestoreQuestion} ended. */
export const RestoreQuestionEnd = z.strictObject({
  id: z.string(),
  /** Who asked. */
  user_id: UserId,
  /**
   * - `restored`: the save, or another one, was restored. `by_user_id` is who asked for it.
   * - `refused`: `by_user_id` wants to keep playing.
   * - `withdrawn`: the person who asked took the question back or left the game, and `by_user_id` is them. Or the game
   *   finished, so nobody has to agree any more, and `by_user_id` is `null`.
   * - `lapsed`: the time ran out. `unanswered` lists who was here and didn't answer.
   * - `failed`: everyone agreed and the restore failed, or somebody deleted the save, so nothing changed. `problem` says
   *   why. After a deletion its code is `not_found`, and `by_user_id` is who deleted the save, or `null` when the server
   *   doesn't know.
   */
  reason: z.enum(['restored', 'refused', 'withdrawn', 'lapsed', 'failed']),
  by_user_id: UserId.nullable(),
  unanswered: z.array(UserId),
  problem: z.strictObject({ code: ProblemCodeSchema, detail: z.string() }).nullable(),
});
/** How a {@link RestoreQuestion} ended. */
export type RestoreQuestionEnd = z.infer<typeof RestoreQuestionEnd>;

/**
 * Response of `POST /api/tables/{table_id}/saves/{save_id}/restore` in a `no_referee` game. When nobody else has to agree,
 * the server restores the save and answers 201 with `game`. Otherwise it asks the others and answers 202 with `question`.
 * At a `refereed` table the response is the {@link GameState} itself.
 */
export const RestoreAnswer = z.strictObject({
  game: GameState.nullable(),
  question: RestoreQuestion.nullable(),
});
/** Response of a request to restore a save in a `no_referee` game. */
export type RestoreAnswer = z.infer<typeof RestoreAnswer>;

/**
 * Body of `POST /api/tables/{table_id}/restore-question/{question_id}/answer`. The person who asked sends `withdraw`, and
 * anyone else who is here sends `agree` or `refuse`.
 */
export const AnswerRestoreRequest = z.strictObject({ answer: z.enum(['agree', 'refuse', 'withdraw']) });
/** Body of an answer to a {@link RestoreQuestion}. */
export type AnswerRestoreRequest = z.infer<typeof AnswerRestoreRequest>;

/** Response of an answer: the question as it is now, or `null` when the answer ended it. */
export const RestoreQuestionResponse = z.strictObject({ question: RestoreQuestion.nullable() });
/** Response of an answer to a {@link RestoreQuestion}. */
export type RestoreQuestionResponse = z.infer<typeof RestoreQuestionResponse>;
