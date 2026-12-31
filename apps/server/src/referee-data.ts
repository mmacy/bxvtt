import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Context } from './context';
import { ApiError } from './errors';

/**
 * The maps whose keys an adventure's author chooses: the IDs of items, spells, dungeons, and levels. A key of one is an
 * ID and not a field, so a spell with the ID `ledger` isn't the referee's `ledger`. The check reads the fields inside
 * each value as usual. A list with one of these names, such as an adventure document's `dungeons`, isn't a map, so the
 * check reads it as usual too.
 */
const KEYED_BY_AUTHORED_ID = new Set([
  // Events and the player view.
  'entrances',
  'item_names',
  'item_names_plural',
  'item_quantities',
  'destroyed_item_names',
  'destroyed_item_names_plural',
  'saved_item_names',
  'saved_item_names_plural',
  'spell_names',
  'spell_levels',
  'spell_ranges',
  'spell_range_texts',
  'spell_modes',
  'reversed_spell_names',
  'reversed_spell_ranges',
  'reversed_spell_range_texts',
  'reversed_spell_modes',
  'missile_counts',
  'mode_missile_counts',
  'reversed_missile_counts',
  'reversed_mode_missile_counts',
  // The check of a battle choice, whose candidates can be weapons and spells.
  'attack_kinds',
  'rejections',
  // The names in a feed entry.
  'items',
  'items_plural',
  'valuable_phrases',
  'dungeons',
  'levels',
]);

/** The maps in {@link KEYED_BY_AUTHORED_ID}. */
export const AUTHORED_ID_MAPS: readonly string[] = [...KEYED_BY_AUTHORED_ID];

/**
 * The parents of a `kind` that an author can choose. An effect's `kind` is the ID of the spell that made it, and a
 * rejection's `params` can repeat it.
 */
const PARENTS_OF_AUTHORED_KIND = new Set(['effects', 'params']);

/**
 * What makes a field of an outgoing object referee data. Each test looks at the value, and at the name of the field
 * that holds the object, `''` for the outgoing object itself.
 */
const REFEREE_FIELDS: Record<string, (value: unknown, parent: string) => boolean> = {
  // The referee's part of a game state, and the referee's notes in a snapshot.
  opening_digest: () => true,
  opened: (value) => typeof value === 'boolean',
  placed: (value) => typeof value === 'boolean',
  published: (value) => typeof value === 'boolean',
  referee: isObject,
  started_unread: (value) => typeof value === 'boolean',
  referee_text: isObject,
  stocking: isObject,
  engine_detail: (value) => typeof value === 'string',
  // An event's visibility, and a feed entry's or an annotation's.
  visibility: (value) => value === 'referee' || value === 'referees',
  // A command that only a referee sends, and the referee's notes.
  kind: (value, parent) => value === 'referee' && !PARENTS_OF_AUTHORED_KIND.has(parent),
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
  winning_quests: Array.isArray,
  joined_characters: isObject,
  held_commands: Array.isArray,
  death_records: isObject,
  defeated_monsters: Array.isArray,
  treasure_baselines_cp: isObject,
  feature_handles: isObject,
  hooks_in_journal: Array.isArray,
  // Where the party truly is on the map. The player view's `travel` has where the party believes it is.
  journey: isObject,
  // The whole map of an adventure, and the hex of each dungeon, found or not.
  region: isObject,
  placement: isObject,
  // An adventure's triggers, and what each one does.
  triggers: Array.isArray,
  consequences: Array.isArray,
  // What bxapi's review of an adventure finds, which names rooms, creatures, and flags.
  findings: Array.isArray,
  // The review's counts. A browser gets a verdict in their place.
  never_happens: (value) => typeof value === 'number',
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
  // `field` is the name of the nearest field that holds the value, through any list and any map keyed by an ID.
  const stack: { value: unknown; path: string; field: string; keysAreIds: boolean }[] = [
    { value, path: '', field: '', keysAreIds: false },
  ];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    if (typeof next.value !== 'object' || next.value === null) continue;
    const isList = Array.isArray(next.value);
    for (const [key, child] of Object.entries(next.value)) {
      const path = next.path === '' ? key : `${next.path}.${key}`;
      const isField = !isList && !next.keysAreIds;
      if (
        isField &&
        Object.hasOwn(REFEREE_FIELDS, key) &&
        REFEREE_FIELDS[key]?.(child, next.field) === true
      ) {
        throw new RefereeDataError(path);
      }
      if (typeof child !== 'object' || child === null) continue;
      stack.push({
        value: child,
        path,
        field: isField ? key : next.field,
        keysAreIds: isField && !Array.isArray(child) && KEYED_BY_AUTHORED_ID.has(key),
      });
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
 * Whether nobody who receives a response may read referee data: it's about a game with no referee, or about the
 * adventures that a person can start one from.
 *
 * @param ctx - The server's services.
 * @param request - The request.
 */
function isForPlayersOnly(ctx: Context, request: FastifyRequest): boolean {
  return request.routeOptions.url?.startsWith('/api/adventures') === true || gameOf(ctx, request) !== null;
}

/**
 * Checks every response about a game with no referee, and about the adventures that a person can start one from, with
 * {@link assertNoRefereeData} before it leaves the server. A response that holds referee data becomes
 * `internal_error`. Fastify runs `preSerialization` only for an object, so a response that a handler serialized itself
 * is parsed and checked as it goes out.
 *
 * @param app - The Fastify instance. Register the routes after this.
 * @param ctx - The server's services.
 */
export function registerRefereeDataCheck(app: FastifyInstance, ctx: Context): void {
  const checked = new WeakSet<FastifyRequest>();
  app.addHook('preSerialization', async (request, _reply, payload) => {
    if (!isForPlayersOnly(ctx, request)) return payload;
    assertNoRefereeData(payload);
    checked.add(request);
    return payload;
  });
  app.addHook('onSend', async (request, reply, payload) => {
    if (payload === null || payload === undefined || checked.has(request)) return payload;
    if (!isForPlayersOnly(ctx, request)) return payload;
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
 * Takes the game service's own message out of a refusal that only players receive. A message about an adventure
 * document can name rooms that the party hasn't found.
 *
 * @param ctx - The server's services.
 * @param request - The refused request.
 * @param error - The refusal.
 * @returns The refusal to send.
 */
export function withoutEngineDetail(ctx: Context, request: FastifyRequest, error: ApiError): ApiError {
  if (!('engine_detail' in error.extras) || !isForPlayersOnly(ctx, request)) return error;
  const { engine_detail: _dropped, ...extras } = error.extras;
  return new ApiError(error.code, error.message, extras, { status: error.status, headers: error.headers });
}
