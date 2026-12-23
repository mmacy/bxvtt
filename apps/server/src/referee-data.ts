import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Context } from './context';
import { ApiError } from './errors';

/**
 * What makes a field of an outgoing object referee data. Each test looks at the value too, because an adventure's
 * author chooses the keys of some maps, such as the dungeon IDs of the town's travel times.
 */
const REFEREE_FIELDS: Record<string, (value: unknown) => boolean> = {
  // The referee's part of a game state, and the referee's notes in a snapshot.
  referee: isObject,
  started_unread: (value) => typeof value === 'boolean',
  referee_text: isObject,
  stocking: isObject,
  engine_detail: (value) => typeof value === 'string',
  // An event's visibility, and a feed entry's or an annotation's.
  visibility: (value) => value === 'referee' || value === 'referees',
  // A command that only a referee sends, and the referee's notes.
  kind: (value) => value === 'referee',
  // The parts of an adventure document and of bxapi's referee view that the player view never has.
  referee_notes: (value) => typeof value === 'string',
  referee_sections: Array.isArray,
  command_log: Array.isArray,
  event_log: Array.isArray,
  listener_state: isObject,
  // The rest of the referee view, because `RefereeState` leaves out the adventure and the logs above.
  allocator: isObject,
  ledger: isObject,
  dungeon_state: isObject,
  flag_rounds: isObject,
  fired_triggers: Array.isArray,
  joined_characters: isObject,
  held_commands: Array.isArray,
  death_records: isObject,
  defeated_monsters: Array.isArray,
  treasure_baselines_cp: isObject,
  feature_handles: isObject,
  hooks_in_journal: Array.isArray,
  // An adventure's triggers, and what each one does.
  triggers: Array.isArray,
  consequences: Array.isArray,
};

/** The fields that {@link assertNoRefereeData} tests. */
export const REFEREE_FIELD_NAMES: readonly string[] = Object.keys(REFEREE_FIELDS);

function isObject(value: unknown): boolean {
  return typeof value === 'object' && value !== null;
}

/** An object that a member of a game with no referee was about to receive holds referee data. */
export class RefereeDataError extends Error {
  /** @param path - Where the data is, such as `game.referee`. It holds field names and positions, never values. */
  constructor(readonly path: string) {
    super(`An outgoing object holds referee data at ${path}.`);
    this.name = 'RefereeDataError';
  }
}

/**
 * Checks an object that the server is about to send to a member of a game with no referee. Nobody in such a game may
 * receive referee data, so the caller sends nothing when this throws. The role of each member already keeps the data
 * out, and this check catches a mistake there. It reads fields, never text.
 *
 * @param value - The object, before the server serializes it.
 * @throws RefereeDataError when a field holds referee data.
 */
export function assertNoRefereeData(value: unknown): void {
  const stack: { value: unknown; path: string }[] = [{ value, path: '' }];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    if (typeof next.value !== 'object' || next.value === null) continue;
    for (const [key, child] of Object.entries(next.value)) {
      const path = next.path === '' ? key : `${next.path}.${key}`;
      if (Object.hasOwn(REFEREE_FIELDS, key) && REFEREE_FIELDS[key]?.(child) === true) {
        throw new RefereeDataError(path);
      }
      if (typeof child === 'object' && child !== null) stack.push({ value: child, path });
    }
  }
}

/**
 * The table a request is about, when that table is a game with no referee.
 *
 * @param ctx - The server's services.
 * @param request - The request.
 * @returns The table ID, or `null` for a refereed table and for a route that isn't about one table.
 */
function gameOf(ctx: Context, request: FastifyRequest): string | null {
  if (request.routeOptions.url?.startsWith('/api/tables/:tableId') !== true) return null;
  const { tableId } = request.params as { tableId?: string };
  return tableId === undefined || ctx.tables.isRefereed(tableId) ? null : tableId;
}

/**
 * Checks every response about a game with no referee with {@link assertNoRefereeData} before it leaves the server. A
 * response that holds referee data becomes `internal_error`. Fastify runs `preSerialization` only for an object, so a
 * response that a handler serialized itself is parsed and checked as it goes out.
 *
 * @param app - The Fastify instance. Register the routes after this.
 * @param ctx - The server's services.
 */
export function registerRefereeDataCheck(app: FastifyInstance, ctx: Context): void {
  const checked = new WeakSet<FastifyRequest>();
  app.addHook('preSerialization', async (request, _reply, payload) => {
    if (gameOf(ctx, request) === null) return payload;
    assertNoRefereeData(payload);
    checked.add(request);
    return payload;
  });
  app.addHook('onSend', async (request, reply, payload) => {
    if (payload === null || payload === undefined || checked.has(request)) return payload;
    if (gameOf(ctx, request) === null) return payload;
    // A body that the server can't read, such as a compressed adventure document, never goes to a game's members.
    if (reply.getHeader('content-encoding') !== undefined || !isText(payload)) {
      throw new RefereeDataError("a response body that the server can't read");
    }
    const text = payload.toString();
    if (text !== '') assertNoRefereeData(JSON.parse(text));
    return payload;
  });
}

function isText(payload: unknown): payload is string | Buffer {
  return typeof payload === 'string' || Buffer.isBuffer(payload);
}

/**
 * Takes the game service's own message out of a refusal in a game with no referee. A message about an adventure
 * document can name rooms that the party hasn't found.
 *
 * @param ctx - The server's services.
 * @param request - The refused request.
 * @param error - The refusal.
 * @returns The refusal to send.
 */
export function withoutEngineDetail(ctx: Context, request: FastifyRequest, error: ApiError): ApiError {
  if (!('engine_detail' in error.extras) || gameOf(ctx, request) === null) return error;
  const { engine_detail: _dropped, ...extras } = error.extras;
  return new ApiError(error.code, error.message, extras, { status: error.status, headers: error.headers });
}
