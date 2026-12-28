import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { GeneratorKind } from '@bxvtt/shared/protocol';
import {
  DiceRollRequest,
  GeneratorKind as GeneratorKindSchema,
  HighLevelPartyGeneratorRequest,
  MonstersGeneratorRequest,
  NpcPartyGeneratorRequest,
  RoomGeneratorRequest,
  ENCOUNTER_TABLE_QUERY_PARAMETERS,
  RULES_QUERY_PARAMETERS,
  TreasureGeneratorRequest,
  CharacterRequest,
  WanderingEncounterGeneratorRequest,
  WILDERNESS_EVASION_QUERY_PARAMETERS,
  WILDERNESS_MARCH_QUERY_PARAMETERS,
  WildernessRollRequest,
} from '@bxvtt/shared/protocol';
import { limitVisitorRead } from './auth';
import type { BxapiClient } from './bxapi';
import { BxapiProblem, callBxapi, toApiError } from './bxapi';
import type { Context } from './context';
import { notFound, parseBody } from './errors';

/** A cached rules response. */
interface CacheEntry {
  etag: string;
  body: string;
  checkedAt: number;
}

/**
 * What a browser does with a rules response: it keeps the body, and asks each time whether it's current. After an update a
 * browser with an hour-old command schema would offer what the game now refuses.
 */
export const RULES_CACHE_CONTROL = 'private, no-cache';

/** How long the server serves a cached rules response before it revalidates it with bxapi. */
const FRESH_MS = 5 * 60_000;
/** The most rules responses the cache holds. */
const MAX_ENTRIES = 2000;

/**
 * The rules paths the proxy serves: a catalog, and optionally one entry of it, the standard wandering table for a
 * dungeon level (`encounter-table?level_number=3`), the sizes of a rolled dungeon (`adventure-sizes`), or the rules of the
 * wilderness, the time of a march there, and the chance to escape there. Only the catalogs have entries.
 */
const RULES_PATH =
  /^((classes|monsters|spells|equipment|magic-items|languages|tables|commands|license)(\/[A-Za-z0-9_.-]{1,100})?|encounter-table|adventure-sizes|wilderness(\/(march|evasion))?)$/;

/** The query parameters of each rules path that isn't a catalog. */
const PATH_PARAMETERS: Readonly<Record<string, readonly string[]>> = {
  'encounter-table': ENCOUNTER_TABLE_QUERY_PARAMETERS,
  'adventure-sizes': [],
  wilderness: [],
  'wilderness/march': WILDERNESS_MARCH_QUERY_PARAMETERS,
  'wilderness/evasion': WILDERNESS_EVASION_QUERY_PARAMETERS,
};

/** The rules paths that bxapi serves outside `/v1/rules/`, with their paths there. */
const PATHS_OUTSIDE_RULES: Readonly<Record<string, string>> = {
  'adventure-sizes': '/v1/generate/adventure-sizes',
};

/**
 * An in-memory cache of bxapi's rules catalogs. It serves a response for five minutes, and then revalidates it
 * with `If-None-Match`, so bxapi sends a body only when the rules changed.
 */
export class RulesCache {
  private readonly entries = new Map<string, CacheEntry>();
  private size = 0;

  /**
   * @param bxapi - The bxapi client.
   * @param maxBytes - The most bytes of response bodies the cache holds. A user can vary the query string, so the
   *   cache evicts its least recently stored entries past this budget.
   */
  constructor(
    private readonly bxapi: BxapiClient,
    private readonly maxBytes = 32 * 1024 * 1024,
  ) {}

  /** The bytes of response bodies the cache holds. */
  get bytes(): number {
    return this.size;
  }

  /**
   * Reads a rules path, from the cache when it's fresh.
   *
   * @param path - The path under `/v1/rules/`, with its query string.
   * @returns The response body as text, and its `ETag`.
   * @throws BxapiProblem or BxapiUnreachable when bxapi fails.
   */
  async fetch(path: string): Promise<CacheEntry> {
    const cached = this.entries.get(path);
    if (cached !== undefined && Date.now() - cached.checkedAt < FRESH_MS) return cached;
    const response = await this.bxapi.raw('GET', PATHS_OUTSIDE_RULES[path] ?? `/v1/rules/${path}`, {
      headers: cached === undefined ? {} : { 'If-None-Match': cached.etag },
    });
    if (response.status === 304 && cached !== undefined) {
      cached.checkedAt = Date.now();
      return cached;
    }
    if (response.status !== 200) {
      throw new BxapiProblem(
        response.status,
        (response.body as BxapiProblem['body'] | null) ?? {
          code: 'unknown',
          detail: `bxapi answered ${response.status}.`,
          status: response.status,
        },
        retryAfterSeconds(response.headers.get('retry-after')),
      );
    }
    const entry: CacheEntry = {
      etag: response.headers.get('etag') ?? '',
      body: JSON.stringify(response.body),
      checkedAt: Date.now(),
    };
    this.forget(path);
    if (Buffer.byteLength(entry.body) > this.maxBytes) return entry;
    this.entries.set(path, entry);
    this.size += Buffer.byteLength(entry.body);
    while (this.entries.size > MAX_ENTRIES || this.size > this.maxBytes) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.forget(oldest);
    }
    return entry;
  }

  private forget(path: string): void {
    const entry = this.entries.get(path);
    if (entry === undefined) return;
    this.entries.delete(path);
    this.size -= Buffer.byteLength(entry.body);
  }

  /**
   * Reads and parses a rules path.
   *
   * @param path - The path under `/v1/rules/`, with its query string.
   */
  async json<T>(path: string): Promise<T> {
    return JSON.parse((await this.fetch(path)).body) as T;
  }

  /**
   * Reads every entry of a catalog's list, page by page.
   *
   * @param catalog - The catalog, such as `equipment`.
   * @returns The list entries in bxapi's order, and the `ETag` of each page.
   */
  async list<T>(catalog: string): Promise<{ items: T[]; etags: string[] }> {
    const items: T[] = [];
    const etags: string[] = [];
    for (let offset = 0; ; offset += LIST_PAGE) {
      const entry = await this.fetch(`${catalog}?limit=${LIST_PAGE}&offset=${offset}`);
      const page = JSON.parse(entry.body) as { items: T[]; total?: number };
      items.push(...page.items);
      etags.push(entry.etag);
      if (page.items.length < LIST_PAGE || (page.total !== undefined && items.length >= page.total)) break;
    }
    return { items, etags };
  }
}

/** Reads a `Retry-After` header in seconds, or `null`. */
function retryAfterSeconds(header: string | null): number | null {
  const seconds = Number(header);
  return header !== null && Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

/** The page size {@link RulesCache.list} asks bxapi for, the largest bxapi allows. */
const LIST_PAGE = 200;

/** Whether an `If-None-Match` header matches an `ETag`, ignoring weak prefixes. */
export function etagMatches(header: string | undefined, etag: string): boolean {
  if (header === undefined || etag === '') return false;
  const bare = etag.replace(/^W\//, '');
  return header.split(',').some((tag) => {
    const trimmed = tag.trim();
    return trimmed === '*' || trimmed.replace(/^W\//, '') === bare;
  });
}

/** The schemas of the generator request bodies. */
const GENERATOR_BODIES: Record<GeneratorKind, z.ZodType> = {
  treasure: TreasureGeneratorRequest,
  'npc-party': NpcPartyGeneratorRequest,
  room: RoomGeneratorRequest,
  monsters: MonstersGeneratorRequest,
  character: CharacterRequest,
  'wilderness-roll': WildernessRollRequest,
  'wandering-encounter': WanderingEncounterGeneratorRequest,
  'high-level-party': HighLevelPartyGeneratorRequest,
};

/** The path parameters of a generator route. */
const GeneratorParams = z.object({ tableId: z.string(), kind: GeneratorKindSchema });

/**
 * Registers the rules proxy (`GET /api/rules/*`), the dice roller, and the referee generators.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerRulesRoutes(app: FastifyInstance, ctx: Context): void {
  /** Sends the cached rules response for a cache key, or `304` when the client's copy is current. */
  async function sendRules(request: FastifyRequest, reply: FastifyReply, key: string) {
    let entry: CacheEntry;
    try {
      entry = await ctx.rules.fetch(key);
    } catch (error) {
      throw toApiError(error, { passNotFound: true });
    }
    reply.header('Cache-Control', RULES_CACHE_CONTROL);
    if (entry.etag !== '') reply.header('ETag', entry.etag);
    if (etagMatches(request.headers['if-none-match'], entry.etag)) return reply.status(304).send();
    return reply.type('application/json').send(entry.body);
  }

  // The license of the rules content needs no token, so anyone who opens the app can read it, even before they
  // choose a name. It takes no query, so every request shares one cache entry.
  app.get('/api/rules/license', async (request, reply) => sendRules(request, reply, 'license'));

  // A visitor chooses a setting in the form that rolls a dungeon, before the server makes a user for them.
  app.get('/api/rules/tables/dungeon-design', async (request, reply) =>
    sendRules(request, reply, 'tables/dungeon-design'),
  );

  // A visitor reads the rules reference too. Every path here is the rulebook's own text, the same for everyone.
  app.get('/api/rules/*', async (request, reply) => {
    limitVisitorRead(ctx, request);
    const [rawPath = '', rawQuery = ''] = request.url.slice('/api/rules/'.length).split('?');
    const path = decodeURIComponent(rawPath);
    if (!RULES_PATH.test(path)) notFound('rules path', path);
    const incoming = new URLSearchParams(rawQuery);
    const query = new URLSearchParams();
    // The catalogs take a page, and each other path takes its own parameters.
    for (const name of PATH_PARAMETERS[path] ?? RULES_QUERY_PARAMETERS) {
      const value = incoming.get(name);
      if (value !== null) query.set(name, value.slice(0, 200));
    }
    query.sort();
    return sendRules(request, reply, query.size === 0 ? path : `${path}?${query.toString()}`);
  });

  app.post('/api/dice/roll', async (request) => {
    ctx.auth.user(request);
    const body = parseBody(DiceRollRequest, request);
    return callBxapi(() => ctx.bxapi.post('/v1/dice/roll', body, { requestId: request.id }));
  });

  app.post('/api/tables/:tableId/generate/:kind', async (request) => {
    const params = GeneratorParams.safeParse(request.params);
    if (!params.success) notFound('generator', String((request.params as { kind?: unknown }).kind));
    const { tableId, kind } = params.data;
    ctx.tables.requireReferee(tableId, ctx.auth.user(request));
    const body = parseBody(GENERATOR_BODIES[kind], request) as Record<string, unknown>;
    if (kind === 'character') delete body.ability_roll_id;
    return callBxapi(() => ctx.bxapi.post(`/v1/generate/${kind}`, body, { requestId: request.id }));
  });
}
