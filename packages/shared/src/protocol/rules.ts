import { z } from 'zod';
import type {
  DiceRollResponse,
  MonstersResponse,
  NpcPartyResponse,
  paths,
  RoomResponse,
  SpellTemplate,
  TreasureResponse,
} from '../bxapi';

export type {
  DiceRollResponse,
  MonstersResponse,
  NpcPartyResponse,
  RoomResponse,
  SpellTemplate,
  TreasureResponse,
};

/**
 * The most characters of a spell ID. bxapi counts up to 242 in the ID of a spell from another adventure, and a character
 * outside the basic plane, such as an emoji, counts twice here.
 */
export const SPELL_ID_MAX = 484;

/**
 * A spell ID in a path, such as `magic_missile` or an adventure's own `ember_dart`. The author of an adventure chooses
 * it, so it can have any characters, and bxapi says whether a spell has it. `.` and `..` alone don't count, because they
 * name a path segment, not a spell. A spell that the party brought from another adventure has that adventure's key in
 * front, such as `@mines/glow`. Encode the whole ID for the path, so the slash is `%2F`.
 */
export const SpellId = z
  .string()
  .min(1)
  .max(SPELL_ID_MAX)
  .refine((id) => id !== '.' && id !== '..');

/**
 * Path of `GET /api/tables/{table_id}/game/rules/spells/{spell_id}`. Any member of the table, player or referee,
 * may read it. It returns bxapi's `SpellTemplate` for a spell that the game's player view names in
 * `spell_names`, from the session's own catalog, so it answers for a spell the adventure bundles, which
 * `GET /api/rules/spells/{spell_id}` doesn't. A spell the player view doesn't name gets 404 `not_found`, as an ID
 * that no catalog has does. The response carries an `ETag`, and a request with a matching `If-None-Match` gets
 * 304.
 */
export const SessionSpellParams = z.object({ tableId: z.string(), spellId: SpellId });
/** Path of `GET /api/tables/{table_id}/game/rules/spells/{spell_id}`. */
export type SessionSpellParams = z.infer<typeof SessionSpellParams>;

/** A seed for a stateless roll: an integer from 0 to 2^53 - 1. */
const Seed = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/**
 * Body of `POST /api/dice/roll`: a dice expression, such as `2d6+1`, rolled through bxapi. The roll isn't
 * posted to the feed. To roll at the table, post `/roll 2d6+1` to the feed.
 */
export const DiceRollRequest = z.strictObject({
  expression: z.string().trim().min(1).max(100),
  times: z.number().int().min(1).max(100).optional(),
  seed: Seed.optional(),
});
/** Body of `POST /api/dice/roll`. */
export type DiceRollRequest = z.infer<typeof DiceRollRequest>;

/**
 * The generators a referee can run with `POST /api/tables/{table_id}/generate/{kind}`. Each takes the body of
 * bxapi's `POST /v1/generate/{kind}` and returns its response unchanged.
 */
export const GeneratorKind = z.enum([
  'treasure',
  'npc-party',
  'room',
  'monsters',
  'character',
  'wilderness-roll',
  'wandering-encounter',
  'high-level-party',
]);
/** A generator a referee can run. */
export type GeneratorKind = z.infer<typeof GeneratorKind>;

/** Body of `POST /api/tables/{table_id}/generate/treasure`. */
export const TreasureGeneratorRequest = z.strictObject({
  treasure_type: z.string().min(1).max(2),
  tier: z.enum(['basic', 'expert']),
  seed: Seed.optional(),
});

/** Body of `POST /api/tables/{table_id}/generate/npc-party`. */
export const NpcPartyGeneratorRequest = z.strictObject({
  kind: z.enum(['basic', 'expert']),
  count: z.number().int().min(1).max(100),
  seed: Seed.optional(),
});

/** Body of `POST /api/tables/{table_id}/generate/room`. */
export const RoomGeneratorRequest = z.strictObject({
  level_number: z.number().int().min(1).max(1000),
  seed: Seed.optional(),
});

/** Body of `POST /api/tables/{table_id}/generate/monsters`. */
export const MonstersGeneratorRequest = z.strictObject({
  monster_id: z.string().min(1).max(100),
  count: z.number().int().min(1).max(100).optional(),
  seed: Seed.optional(),
});

/** A terrain, which is a key of `terrains` in `GET /api/rules/wilderness`. bxapi says which ones it knows. */
const TerrainId = z.string().min(1).max(100);

/**
 * Body of `POST /api/tables/{table_id}/generate/wilderness-roll`: one roll of a journey, by `kind`. bxapi refuses a
 * chance or a rate that is out of range.
 */
export const WildernessRollRequest = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('losing_direction'), terrain: TerrainId, seed: Seed.optional() }),
  z.strictObject({ kind: z.literal('foraging'), seed: Seed.optional() }),
  z.strictObject({ kind: z.literal('encounter_hour'), seed: Seed.optional() }),
  z.strictObject({
    kind: z.literal('encounter_check'),
    chance_in_six: z.number().int(),
    seed: Seed.optional(),
  }),
  z.strictObject({ kind: z.literal('encounter_distance'), surprised: z.boolean(), seed: Seed.optional() }),
  z.strictObject({ kind: z.literal('evasion'), chance: z.number().int(), seed: Seed.optional() }),
  z.strictObject({
    kind: z.literal('catch_up'),
    fleeing_rate: z.number().int(),
    pursuit_rate: z.number().int(),
    seed: Seed.optional(),
  }),
  z.strictObject({ kind: z.literal('flight_direction'), seed: Seed.optional() }),
]);

/**
 * Body of `POST /api/tables/{table_id}/generate/wandering-encounter`: which row of a table appears. Send exactly one of
 * `terrain`, `level_number`, and `encounter_table`, which is a whole table such as that of a zone on the map. bxapi checks
 * the table.
 */
export const WanderingEncounterGeneratorRequest = z.strictObject({
  terrain: TerrainId.optional(),
  level_number: z.number().int().optional(),
  encounter_table: z.record(z.string(), z.unknown()).optional(),
  seed: Seed.optional(),
});

/**
 * Body of `POST /api/tables/{table_id}/generate/high-level-party`. `row` is the whole `row` of a `wandering-encounter`
 * answer that has `role_counts`.
 */
export const HighLevelPartyGeneratorRequest = z.strictObject({
  row: z.record(z.string(), z.unknown()),
  seed: Seed.optional(),
});

/**
 * The rules catalog paths that `GET /api/rules/{path}` serves. Each is a read-only proxy for the bxapi path of
 * the same name under `/v1/rules/`, with the same query parameters and response. The server caches responses
 * and answers `If-None-Match` with 304.
 */
export const RULES_PATHS = [
  'classes',
  'classes/{class_id}',
  'monsters',
  'monsters/{monster_id}',
  'spells',
  'spells/{spell_id}',
  'equipment',
  'equipment/{item_id}',
  'magic-items',
  'magic-items/{item_id}',
  'languages',
  'tables',
  'tables/{name}',
  'commands',
  'commands/{command_type}',
  'encounter-table',
  'adventure-sizes',
  'wilderness',
  'wilderness/march',
  'wilderness/evasion',
  'license',
] as const;

/** The query parameters the rules proxy passes to bxapi. The server drops any other parameter. */
export const RULES_QUERY_PARAMETERS = [
  'q',
  'class_id',
  'level',
  'item_type',
  'category',
  'kind',
  'mode',
  'limit',
  'offset',
] as const;

/**
 * The only query parameter the rules proxy passes to bxapi for `encounter-table`, which takes a level and no list
 * parameters. Every other path never receives it.
 */
export const ENCOUNTER_TABLE_QUERY_PARAMETERS = ['level_number'] as const;

/** The query parameters that the rules proxy passes to bxapi for `wilderness/march`, the time to cross a hex. */
export const WILDERNESS_MARCH_QUERY_PARAMETERS = ['terrain', 'rate', 'road', 'crossed', 'rounds'] as const;

/** The query parameters that the rules proxy passes to bxapi for `wilderness/evasion`, the chance to escape outdoors. */
export const WILDERNESS_EVASION_QUERY_PARAMETERS = [
  'terrain',
  'fleeing',
  'pursuers',
  'fleeing_rate',
  'pursuit_rate',
  'fleeing_surprised',
  'pursuers_surprised',
] as const;

/**
 * The catalogs that `GET /api/catalogs/{catalog}` serves whole: every full entry in one response, instead of one
 * `GET /api/rules/{catalog}/{id}` request per entry.
 */
export const FULL_CATALOGS = ['classes', 'equipment', 'monsters', 'spells', 'magic-items'] as const;
/** A catalog that `GET /api/catalogs/{catalog}` serves whole. */
export type FullCatalogName = (typeof FULL_CATALOGS)[number];
/** A catalog name, as a zod schema. */
export const FullCatalogNameSchema = z.enum(FULL_CATALOGS);

/** The body of a bxapi `GET` route's 200 response. */
type BxapiGetResponse<P extends keyof paths> = paths[P] extends {
  get: { responses: { 200: { content: { 'application/json': infer T } } } };
}
  ? T
  : never;

/** The full entry of each catalog, as bxapi's `GET /v1/rules/{catalog}/{id}` returns it. */
export interface FullCatalogEntries {
  classes: BxapiGetResponse<'/v1/rules/classes/{class_id}'>;
  equipment: BxapiGetResponse<'/v1/rules/equipment/{item_id}'>;
  monsters: BxapiGetResponse<'/v1/rules/monsters/{monster_id}'>;
  spells: BxapiGetResponse<'/v1/rules/spells/{spell_id}'>;
  'magic-items': BxapiGetResponse<'/v1/rules/magic-items/{item_id}'>;
}

/**
 * Response of `GET /api/catalogs/{catalog}`: every entry of one rules catalog, each exactly as
 * `GET /api/rules/{catalog}/{id}` returns it, in the order of bxapi's list. The response has an `ETag` and
 * `Cache-Control: private, max-age=3600`, and the server answers `If-None-Match` with 304 and gzips the body
 * for a client that accepts it.
 */
export interface FullCatalog<C extends FullCatalogName = FullCatalogName> {
  catalog: C;
  /** How many entries `items` holds. */
  total: number;
  items: FullCatalogEntries[C][];
}
