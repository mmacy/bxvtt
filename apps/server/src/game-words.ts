import type { FastifyRequest } from 'fastify';
import type { Context } from './context';
import { ApiError } from './errors';

/**
 * What a refusal says when nothing on screen offers the act that was refused, in a game with no referee: a screen that is
 * out of date, or a request that no screen sends.
 */
export const NOT_OFFERED = "That didn't work.";

const NO_LONGER_HERE = "That's no longer here. Reload the page to see the game as it is now.";

const STORAGE_FULL =
  "Server storage is full, so new characters, games, actions, and saves can't be stored. Delete games and saves you no longer need, or ask the server host to raise the storage limit.";

/**
 * Why an act that lost a race wasn't applied, in a game with no referee: `named` when the refusal says whose act came
 * first, and `unnamed` when the server doesn't know or nobody else acted.
 */
export const CHANGED_BEFORE = {
  named: 'The game changed before your action went through. Look at what changed, then try again.',
  unnamed: 'The game changed before you acted.',
} as const;

/** What bxapi's `session_busy` says at a table, and in a game with no referee. */
export const BUSY = {
  table: 'This table is busy processing another action. Try again in a moment.',
  game: 'The game is busy with another action. Try again in a moment.',
} as const;

/**
 * The sentence of a refusal in a game with no referee, where code with no table at hand wrote one for a table.
 *
 * @param error - The refusal.
 * @param ownAdventures - Whether the request chose from the person's own adventures.
 */
function sentenceInGame({ code, extras, message }: ApiError, ownAdventures: boolean): string {
  if (message === BUSY.table) return BUSY.game;
  if (code === 'bxapi_storage_full') return STORAGE_FULL;
  if (code === 'not_found') {
    const { resource } = extras;
    if (resource === 'adventure' && ownAdventures) return "This adventure isn't in your adventures.";
    // The other sentences name a part of a table, such as a seat, a member, or a roster entry.
    if (resource !== undefined && resource !== 'question') return NO_LONGER_HERE;
  }
  // Nobody in the game is a referee, and no screen offers a referee's act.
  const forReferee = code === 'referee_required' || code === 'referee_command';
  return forReferee && /\breferee/i.test(message) ? NOT_OFFERED : message;
}

/**
 * Words a refusal for a person in a game with no referee, and marks it with `no_referee`, so that the browser picks its
 * own words for such a game too. Most sentences are right already, because the code that throws them knows the table.
 *
 * @param error - The refusal.
 * @param ownAdventures - Whether the request chose from the person's own adventures.
 */
export function inGame(error: ApiError, ownAdventures = false): ApiError {
  return new ApiError(
    error.code,
    sentenceInGame(error, ownAdventures),
    { ...error.extras, no_referee: true },
    { status: error.status, headers: error.headers },
  );
}

/**
 * Whether an ability roll is one that a person made in a game with no referee.
 *
 * @param ctx - The server's services.
 * @param rollId - The roll's ID, as a request states it.
 * @param userId - The person.
 */
export function isRollOfGame(ctx: Context, rollId: unknown, userId: string): boolean {
  const row =
    typeof rollId === 'string'
      ? ctx.db.get(
          `SELECT 1 FROM ability_rolls r JOIN tables t ON t.id = r.table_id
            WHERE r.id = ? AND r.owner_user_id = ? AND t.refereed = 0`,
          rollId,
          userId,
        )
      : undefined;
  return row !== undefined;
}

/**
 * Whether a request is about a game with no referee that its sender is in, or that they are creating. A sender who isn't
 * in the game learns nothing about it, not even which kind it is.
 *
 * @param ctx - The server's services.
 * @param request - The request.
 */
function isAboutGame(ctx: Context, request: FastifyRequest): boolean {
  const { url = '' } = request.routeOptions;
  // Only a game with no referee starts from a person's own adventures.
  if (url.startsWith('/api/adventures')) return true;
  const params = (request.params ?? {}) as Record<string, unknown>;
  const body = (typeof request.body === 'object' && request.body !== null ? request.body : {}) as Record<
    string,
    unknown
  >;
  if (url === '/api/tables') return body.kind === 'no_referee';
  const userId = request.user?.id;
  if (userId === undefined) return false;
  if (url.startsWith('/api/ability-rolls/:rollId')) return isRollOfGame(ctx, params.rollId, userId);
  if (url === '/api/characters' || url === '/api/characters/check')
    return isRollOfGame(ctx, body.ability_roll_id, userId);
  const { tableId } = params;
  if (typeof tableId !== 'string' || !url.startsWith('/api/tables/:tableId')) return false;
  if (ctx.tables.isRefereed(tableId)) return false;
  return ctx.tables.roleOf(tableId, userId) !== null || ctx.places.claim(tableId, userId) !== null;
}

/**
 * Words a refusal for its reader: in a game with no referee as {@link inGame} does, and otherwise as it is.
 *
 * @param ctx - The server's services.
 * @param request - The refused request.
 * @param error - The refusal.
 */
export function wordedFor(ctx: Context, request: FastifyRequest, error: ApiError): ApiError {
  if (!isAboutGame(ctx, request)) return error;
  // The other routes about a game name the adventure that the game already has.
  const { url = '' } = request.routeOptions;
  return inGame(error, url.startsWith('/api/adventures') || url === '/api/tables');
}
