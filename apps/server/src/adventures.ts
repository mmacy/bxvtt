import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { z } from 'zod';
import type { DungeonDesignTables, GeneratedAdventureResponse } from '@bxvtt/shared/bxapi';
import type {
  AdventureInfo,
  AdventureListing,
  AdventureValidation,
  RolledDungeon as RolledDungeonType,
  Stocking as StockingType,
  User,
} from '@bxvtt/shared/protocol';
import {
  AdventureDocument,
  LIMITS,
  RollDungeonRequest,
  RolledDungeon,
  Stocking,
} from '@bxvtt/shared/protocol';
import { BxapiProblem, REFUSED_DOCUMENT, callBxapi, callBxapiWithDocument, engineDetail } from './bxapi';
import type { Context } from './context';
import type { Row } from './db';
import { json, num, str, strOrNull } from './db';
import { ApiError, notFound, parseBody } from './errors';
import { now } from './ids';
import { buildStocking, defaultDungeonName, settingName } from './stocking';

/** The prefix of a sample adventure's ID in the adventure list. */
const SAMPLE_PREFIX = 'sample:';

/** A sample adventure file. */
interface Sample {
  fileName: string;
  hash: string;
  text: string;
  info: AdventureInfo;
}

/** An adventure that a game can start: the bxapi ID and the facts the server keeps about it. */
export interface ResolvedAdventure {
  bxapiId: string;
  info: AdventureInfo;
}

/** The path parameters of an adventure route. */
const AdventureParams = z.object({ tableId: z.string(), adventureId: z.string() });
/** The path parameters of a table route. */
const TableParams = z.object({ tableId: z.string() });

/**
 * The columns of a table's adventure that its listing reads. The list reads the setting's name from the stored
 * stocking without parsing the whole stocking.
 */
const LISTING_SELECT = `SELECT id, info_json, uploaded_by, uploaded_at, source, unread,
  json_extract(stocking_json, '$.setting.name') AS setting_name FROM adventures`;

/** The part of an adventure document that names its dungeons' areas. */
const DocumentAreas = z.object({
  payload: z.object({
    dungeons: z.array(
      z.object({
        id: z.string(),
        levels: z.array(z.object({ number: z.number(), areas: z.array(z.object({ id: z.string() })) })),
      }),
    ),
  }),
});

/**
 * Refuses a rolled dungeon whose stocking names a dungeon, a level, or a room that its document doesn't have, so a
 * stored stocking describes the document stored beside it.
 *
 * @param rolled - The document and stocking a referee posted.
 * @throws ApiError `validation_error` when the stocking names something the document lacks.
 */
function requireRoomsInDocument(rolled: RolledDungeonType): void {
  const parsed = DocumentAreas.safeParse(rolled.document);
  const dungeon = parsed.success
    ? parsed.data.payload.dungeons.find((candidate) => candidate.id === rolled.stocking.dungeon_id)
    : undefined;
  const missing = rolled.stocking.levels.flatMap((level, levelIndex) => {
    const areas = new Set(
      dungeon?.levels.find((candidate) => candidate.number === level.number)?.areas.map((area) => area.id) ??
        [],
    );
    return level.rooms.flatMap((room, roomIndex) =>
      areas.has(room.area_id) ? [] : [['stocking', 'levels', levelIndex, 'rooms', roomIndex, 'area_id']],
    );
  });
  if (dungeon === undefined || missing.length > 0) {
    throw new ApiError(
      'validation_error',
      "The stocking names rooms that the adventure document doesn't have.",
      {
        errors: (dungeon === undefined ? [['stocking', 'dungeon_id']] : missing).map((path) => ({
          path,
          message: 'must name an area of the document',
        })),
      },
    );
  }
}

/**
 * The adventures a table can play: bxapi's built-in adventures, the sample documents in the repository's
 * `adventures/` directory, and the documents a table's referees uploaded. The server uploads a sample to bxapi
 * the first time a table plays it and remembers the bxapi ID by the file's content hash.
 */
export class AdventureCatalog {
  private builtins: { items: AdventureInfo[]; at: number } | null = null;
  private readonly validated = new Map<string, AdventureInfo | null>();

  /**
   * @param ctx - The server's services.
   */
  constructor(private readonly ctx: Context) {}

  /**
   * Lists the adventures a table can play.
   *
   * @param tableId - The table ID.
   */
  async list(tableId: string): Promise<AdventureListing[]> {
    const builtins = (await this.builtinInfo()).map((info) => ({
      id: info.id ?? '',
      source: 'builtin' as const,
      info,
      uploaded_by: null,
      uploaded_at: null,
    }));
    const samples = (await this.samples()).map((sample) => ({
      id: SAMPLE_PREFIX + sample.fileName.replace(/\.json$/, ''),
      source: 'sample' as const,
      info: sample.info,
      uploaded_by: null,
      uploaded_at: null,
    }));
    const uploaded = this.ctx.db
      .all(`${LISTING_SELECT} WHERE table_id = ? ORDER BY uploaded_at DESC, rowid DESC`, tableId)
      .map((row) => this.listing(row));
    return [...builtins, ...samples, ...uploaded];
  }

  /**
   * A referee's listing of a table's own adventure. A rolled one adds whether it's unread, and its setting's name
   * once a referee may read it.
   */
  private listing(row: Row): AdventureListing {
    const base = {
      id: str(row, 'id'),
      info: json<AdventureInfo>(row, 'info_json'),
      uploaded_by: str(row, 'uploaded_by'),
      uploaded_at: str(row, 'uploaded_at'),
    };
    if (str(row, 'source') !== 'rolled') return { ...base, source: 'uploaded' };
    const unread = num(row, 'unread') === 1;
    return {
      ...base,
      source: 'rolled',
      unread,
      setting_name: unread ? null : strOrNull(row, 'setting_name'),
    };
  }

  /** The stocking stored in a row, or `null` for an adventure without one. */
  private storedStocking(row: Row): StockingType | null {
    const text = strOrNull(row, 'stocking_json');
    if (text === null) return null;
    const parsed = Stocking.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  }

  /**
   * Lists the adventures a player at a table may read: none before a game starts, and the adventure being played
   * after, with only what the party's screens read from it, which is the adventure's name and each dungeon's ID and
   * name (the town lists the dungeons the party can set out for, and the level switcher names them). The
   * description, the hooks, the party recommendation, and the town's name and description are empty, because the
   * lobby shows a player none of them. A referee reads the whole list from {@link AdventureCatalog.list}.
   *
   * @param tableId - The table ID.
   */
  async listForPlayer(tableId: string): Promise<AdventureListing[]> {
    const game = this.ctx.tables.game(tableId);
    if (game === null) return [];
    const { adventure_id: playedId, adventure_name: playedName } = game.record;
    const listings = await this.list(tableId);
    const played =
      listings.find((listing) => listing.id === playedId) ??
      listings.find((listing) => listing.info.name === playedName);
    if (played === undefined) return [];
    const { info } = played;
    return [
      {
        id: played.id,
        // A player doesn't learn that the referee rolled the dungeon.
        source: played.source === 'rolled' ? 'uploaded' : played.source,
        info: {
          id: info.id,
          name: info.name,
          description: '',
          hooks: [],
          party: null,
          town: { name: '', description: '' },
          dungeons: info.dungeons.map(({ id, name }) => ({ id, name })),
          builtin: info.builtin,
          created_at: null,
        },
        uploaded_by: null,
        uploaded_at: null,
      },
    ];
  }

  /**
   * Finds the bxapi adventure for an ID from a table's list, uploading a sample when needed.
   *
   * @param tableId - The table ID.
   * @param adventureId - An `id` from {@link AdventureCatalog.list}.
   * @param forceUpload - Upload a sample again even when the server remembers it, after bxapi lost it.
   * @throws ApiError `not_found` when the table can't play that adventure.
   */
  async resolve(tableId: string, adventureId: string, forceUpload = false): Promise<ResolvedAdventure> {
    if (adventureId.startsWith(SAMPLE_PREFIX)) {
      const name = `${adventureId.slice(SAMPLE_PREFIX.length)}.json`;
      const sample = (await this.samples()).find((candidate) => candidate.fileName === name);
      if (sample === undefined) notFound('adventure', adventureId);
      const known = this.ctx.db.get(
        'SELECT adventure_id FROM samples WHERE file_name = ? AND content_hash = ?',
        sample.fileName,
        sample.hash,
      );
      if (known !== undefined && !forceUpload)
        return { bxapiId: str(known, 'adventure_id'), info: sample.info };
      const info = await callBxapiWithDocument(
        () => this.ctx.bxapi.request<AdventureInfo>('POST', '/v1/adventures', { rawBody: sample.text }),
        REFUSED_DOCUMENT.serverAdventure,
      );
      this.ctx.db.run(
        `INSERT OR REPLACE INTO samples (file_name, content_hash, adventure_id, info_json, uploaded_at)
         VALUES (?, ?, ?, ?, ?)`,
        sample.fileName,
        sample.hash,
        info.id ?? '',
        JSON.stringify(info),
        now(),
      );
      this.ctx.log.info(
        { sample: sample.fileName, adventure: info.id },
        'sample adventure uploaded to bxapi',
      );
      return { bxapiId: info.id ?? '', info };
    }
    const builtin = (await this.builtinInfo()).find((info) => info.id === adventureId);
    if (builtin !== undefined) return { bxapiId: adventureId, info: builtin };
    const row = this.ctx.db.get(
      'SELECT * FROM adventures WHERE id = ? AND table_id = ?',
      adventureId,
      tableId,
    );
    if (row === undefined) notFound('adventure', adventureId);
    return { bxapiId: adventureId, info: json<AdventureInfo>(row, 'info_json') };
  }

  /**
   * Validates an adventure document with bxapi, storing nothing.
   *
   * @param document - The document.
   */
  async validate(document: unknown): Promise<AdventureValidation> {
    const result = await callBxapi(() =>
      this.ctx.bxapi.post<AdventureValidation>('/v1/adventures/validate', document),
    );
    if (result.valid || result.code !== 'content_invalid') return result;
    return {
      valid: false,
      code: result.code,
      detail: REFUSED_DOCUMENT.adventureFile,
      engine_detail: engineDetail(result.detail),
      ...(result.unknown_fields === undefined ? {} : { unknown_fields: result.unknown_fields }),
      ...(result.unknown_field_count === undefined
        ? {}
        : { unknown_field_count: result.unknown_field_count }),
    };
  }

  /**
   * Uploads an adventure document for a table.
   *
   * @param tableId - The table ID.
   * @param user - The referee who uploads it.
   * @param document - The document.
   */
  async upload(tableId: string, user: User, document: unknown): Promise<AdventureListing> {
    this.requireRoom(tableId);
    const info = await callBxapiWithDocument(
      () => this.ctx.bxapi.post<AdventureInfo>('/v1/adventures', document),
      REFUSED_DOCUMENT.adventureFile,
    );
    return this.store(tableId, user, info, null);
  }

  /** Refuses another adventure when the table has as many as its quota allows. */
  private requireRoom(tableId: string): void {
    const count = this.ctx.db.all('SELECT id FROM adventures WHERE table_id = ?', tableId).length;
    if (count >= this.ctx.config.quotas.adventuresPerTable) {
      throw new ApiError(
        'forbidden',
        `This table already has ${count} uploaded adventures, which is the limit. Delete an uploaded adventure first.`,
      );
    }
  }

  /**
   * Records an adventure that bxapi stored for a table, with the stocking of a rolled dungeon.
   *
   * @param rolled - The stocking and whether the dungeon is unread, or `null` for an uploaded document.
   */
  private store(
    tableId: string,
    user: User,
    info: AdventureInfo,
    rolled: { stocking: StockingType; unread: boolean } | null,
  ): AdventureListing {
    this.ctx.db.run(
      `INSERT INTO adventures (id, table_id, info_json, uploaded_by, uploaded_at, source, unread, stocking_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      info.id ?? '',
      tableId,
      JSON.stringify(info),
      user.id,
      now(),
      rolled === null ? 'uploaded' : 'rolled',
      rolled?.unread === true ? 1 : 0,
      rolled === null ? null : JSON.stringify(rolled.stocking),
    );
    const row = this.ctx.db.get(`${LISTING_SELECT} WHERE id = ? AND table_id = ?`, info.id ?? '', tableId);
    if (row === undefined) notFound('adventure', info.id ?? '');
    return this.listing(row);
  }

  /** A table's own adventure row. */
  private row(tableId: string, adventureId: string): Row {
    const row = this.ctx.db.get(
      'SELECT * FROM adventures WHERE id = ? AND table_id = ?',
      adventureId,
      tableId,
    );
    if (row === undefined) notFound('adventure', adventureId);
    return row;
  }

  /**
   * Rolls a dungeon with bxapi's generator. bxapi draws the seed, and the server never asks for one. When the
   * referee left the name empty, the server names the dungeon after its rolled setting before the document leaves
   * it. With `unread`, it stores the dungeon at once and returns only the listing, so no browser receives its
   * document or stocking. Otherwise it stores nothing and returns the dungeon for the referee to read.
   *
   * @param tableId - The table ID.
   * @param user - The referee.
   * @param choices - The choices, parsed.
   * @param requestId - The request ID, for bxapi's log.
   */
  async roll(
    tableId: string,
    user: User,
    choices: z.output<typeof RollDungeonRequest>,
    requestId?: string,
  ): Promise<{ listing: AdventureListing } | { rolled: RolledDungeonType }> {
    if (choices.unread) this.requireRoom(tableId);
    const named = choices.name !== '';
    const response = await callBxapi(() =>
      this.ctx.bxapi.post<GeneratedAdventureResponse>(
        '/v1/generate/adventure',
        {
          name: named ? choices.name : 'Random dungeon',
          town: { name: choices.town },
          size: choices.size,
          top_level: choices.top_level,
          setting: choices.setting,
        },
        requestId === undefined ? {} : { requestId },
      ),
    );
    if (!named) {
      const taken = (await this.list(tableId)).map((listing) => listing.info.name);
      const name = defaultDungeonName(settingName(response.setting.name), choices.town, taken);
      // The generated document names the dungeon in these two places and nowhere else.
      const payload = response.document.payload;
      payload.name = name;
      const [dungeon] = payload.dungeons;
      if (dungeon !== undefined) dungeon.name = name;
    }
    const stocking = buildStocking(response, await this.trapNames());
    const document = AdventureDocument.parse(response.document);
    if (!choices.unread) return { rolled: { document, stocking } };
    const info = await callBxapi(() => this.ctx.bxapi.post<AdventureInfo>('/v1/adventures', document));
    return { listing: this.store(tableId, user, info, { stocking, unread: true }) };
  }

  /**
   * Adds a dungeon that a referee rolled and read to the table.
   *
   * @param tableId - The table ID.
   * @param user - The referee.
   * @param rolled - The document and stocking from {@link AdventureCatalog.roll}.
   */
  async addRolled(tableId: string, user: User, rolled: RolledDungeonType): Promise<AdventureListing> {
    this.requireRoom(tableId);
    requireRoomsInDocument(rolled);
    const info = await callBxapiWithDocument(
      () => this.ctx.bxapi.post<AdventureInfo>('/v1/adventures', rolled.document),
      REFUSED_DOCUMENT.adventureFile,
    );
    return this.store(tableId, user, info, { stocking: rolled.stocking, unread: false });
  }

  /**
   * Reads a rolled dungeon's document and stocking for a referee.
   *
   * @param tableId - The table ID.
   * @param adventureId - The adventure ID.
   * @throws ApiError `adventure_unread` for a dungeon no referee has read, and `not_found` for one that isn't rolled.
   */
  async readRolled(tableId: string, adventureId: string): Promise<RolledDungeonType> {
    const row = this.row(tableId, adventureId);
    if (num(row, 'unread') === 1) {
      throw new ApiError(
        'adventure_unread',
        'Nobody has read this dungeon yet. Confirm that you want to read it.',
      );
    }
    return this.rolledOf(row);
  }

  /**
   * Marks a rolled dungeon as read and returns its document and stocking.
   *
   * @param tableId - The table ID.
   * @param adventureId - The adventure ID.
   * @returns The dungeon, and whether this call ended its being unread.
   */
  async markRead(
    tableId: string,
    adventureId: string,
  ): Promise<{ rolled: RolledDungeonType; changed: boolean; name: string }> {
    const row = this.row(tableId, adventureId);
    const rolled = await this.rolledOf(row);
    const changed =
      this.ctx.db.run(
        'UPDATE adventures SET unread = 0 WHERE id = ? AND table_id = ? AND unread = 1',
        adventureId,
        tableId,
      ) > 0;
    return { rolled, changed, name: json<AdventureInfo>(row, 'info_json').name };
  }

  /**
   * Ends a rolled dungeon's being unread because a game started on it.
   *
   * @param tableId - The table ID.
   * @param adventureId - The ID the game started from.
   * @returns Whether the dungeon was unread.
   */
  markStarted(tableId: string, adventureId: string): boolean {
    return (
      this.ctx.db.run(
        'UPDATE adventures SET unread = 0 WHERE id = ? AND table_id = ? AND unread = 1',
        adventureId,
        tableId,
      ) > 0
    );
  }

  /**
   * The stocking of a table's adventure, or `null` for an adventure that wasn't rolled or is no longer on the table.
   *
   * @param tableId - The table ID.
   * @param adventureId - The adventure ID, or `null`.
   */
  stockingOf(tableId: string, adventureId: string | null): StockingType | null {
    if (adventureId === null) return null;
    const row = this.ctx.db.get(
      'SELECT * FROM adventures WHERE id = ? AND table_id = ?',
      adventureId,
      tableId,
    );
    return row === undefined ? null : this.storedStocking(row);
  }

  private async rolledOf(row: Row): Promise<RolledDungeonType> {
    const stocking = this.storedStocking(row);
    if (str(row, 'source') !== 'rolled' || stocking === null) notFound('stocking', str(row, 'id'));
    const document = await callBxapi(() =>
      this.ctx.bxapi.get<RolledDungeonType['document']>(
        `/v1/adventures/${encodeURIComponent(str(row, 'id'))}/document`,
      ),
    );
    return { document, stocking };
  }

  private trapTable: Promise<ReadonlyMap<string, string>> | null = null;

  /** The names of the SRD's example room traps by ID, read from bxapi once. */
  private trapNames(): Promise<ReadonlyMap<string, string>> {
    if (this.trapTable === null) {
      const load = callBxapi(() =>
        this.ctx.bxapi.get<DungeonDesignTables>('/v1/rules/tables/dungeon-design'),
      ).then((tables) => new Map(tables.room_traps.map((trap) => [trap.id, trap.name])));
      this.trapTable = load;
      load.catch(() => {
        this.trapTable = null;
      });
    }
    return this.trapTable;
  }

  /**
   * Deletes an adventure a table uploaded, from bxapi and from the table.
   *
   * @param tableId - The table ID.
   * @param adventureId - The bxapi adventure ID.
   */
  async remove(tableId: string, adventureId: string): Promise<void> {
    const row = this.ctx.db.get(
      'SELECT id FROM adventures WHERE id = ? AND table_id = ?',
      adventureId,
      tableId,
    );
    if (row === undefined) {
      if (adventureId.startsWith(SAMPLE_PREFIX) || adventureId.startsWith('builtin-')) {
        throw new ApiError('adventure_read_only', 'You can delete only adventures uploaded to this table.');
      }
      notFound('adventure', adventureId);
    }
    await this.deleteFromBxapi(adventureId);
    this.ctx.db.run('DELETE FROM adventures WHERE id = ?', adventureId);
  }

  /**
   * Deletes every adventure a table uploaded from bxapi. The rows go with the table.
   *
   * @param tableId - The table ID.
   */
  async removeAll(tableId: string): Promise<void> {
    for (const row of this.ctx.db.all('SELECT id FROM adventures WHERE table_id = ?', tableId)) {
      // A deletion that fails is remembered and tried again later.
      await this.ctx.janitor.remove('adventure', str(row, 'id'));
    }
  }

  private async deleteFromBxapi(adventureId: string): Promise<void> {
    try {
      await this.ctx.bxapi.request('DELETE', `/v1/adventures/${encodeURIComponent(adventureId)}`);
    } catch (error) {
      if (!(error instanceof BxapiProblem && error.code === 'not_found')) {
        await callBxapi(() => Promise.reject(error));
      }
    }
  }

  private async builtinInfo(): Promise<AdventureInfo[]> {
    if (this.builtins !== null && Date.now() - this.builtins.at < 5 * 60_000) return this.builtins.items;
    const page = await callBxapi(() =>
      this.ctx.bxapi.get<{ items: AdventureInfo[] }>('/v1/adventures', { limit: 200 }),
    );
    const items = page.items.filter((info) => info.builtin);
    this.builtins = { items, at: Date.now() };
    return items;
  }

  /** Reads the valid sample files. An invalid file is logged once and left out. */
  private async samples(): Promise<Sample[]> {
    let names: string[];
    try {
      names = (await readdir(this.ctx.config.adventuresDir)).filter((name) => name.endsWith('.json')).sort();
    } catch {
      return [];
    }
    const samples: Sample[] = [];
    for (const name of names) {
      const path = join(this.ctx.config.adventuresDir, name);
      let text: string;
      try {
        text = await readFile(path, 'utf8');
      } catch {
        continue;
      }
      if (Buffer.byteLength(text) > LIMITS.adventureBodyBytes) {
        this.warnOnce(
          `${name}:size`,
          { file: path },
          'sample adventure is larger than the upload limit; skipped',
        );
        continue;
      }
      const hash = createHash('sha256').update(text).digest('hex');
      const stored = this.ctx.db.get(
        'SELECT info_json FROM samples WHERE file_name = ? AND content_hash = ?',
        name,
        hash,
      );
      if (stored !== undefined) {
        samples.push({
          fileName: basename(name),
          hash,
          text,
          info: json<AdventureInfo>(stored, 'info_json'),
        });
        continue;
      }
      let info = this.validated.get(hash);
      if (info === undefined) {
        info = await this.validateSample(path, text);
        this.validated.set(hash, info);
      }
      if (info !== null) samples.push({ fileName: basename(name), hash, text, info });
    }
    return samples;
  }

  private async validateSample(path: string, text: string): Promise<AdventureInfo | null> {
    let document: unknown;
    try {
      document = JSON.parse(text);
    } catch {
      this.ctx.log.warn({ file: path }, 'sample adventure is not valid JSON; skipped');
      return null;
    }
    const result = await this.validate(document);
    if (!result.valid) {
      this.ctx.log.warn(
        { file: path, code: result.code, detail: result.engine_detail ?? result.detail },
        'sample adventure is invalid; skipped',
      );
      return null;
    }
    return result.adventure;
  }

  private readonly warned = new Set<string>();

  private warnOnce(key: string, data: Record<string, unknown>, message: string): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.ctx.log.warn(data, message);
  }
}

/**
 * Registers the adventure routes under `/api/tables/{table_id}/adventures`.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerAdventureRoutes(app: FastifyInstance, ctx: Context): void {
  app.get('/api/tables/:tableId/adventures', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const role = ctx.tables.requireMember(tableId, ctx.auth.user(request));
    // The lobby shows the adventures to a referee only, so a player's answer holds only what play reads.
    return {
      items:
        role === 'referee' ? await ctx.adventures.list(tableId) : await ctx.adventures.listForPlayer(tableId),
    };
  });

  app.post(
    '/api/tables/:tableId/adventures/validate',
    { bodyLimit: LIMITS.adventureBodyBytes },
    async (request) => {
      const { tableId } = TableParams.parse(request.params);
      ctx.tables.requireReferee(tableId, ctx.auth.user(request));
      return ctx.adventures.validate(parseBody(z.record(z.string(), z.unknown()), request));
    },
  );

  app.post(
    '/api/tables/:tableId/adventures',
    { bodyLimit: LIMITS.adventureBodyBytes },
    async (request, reply) => {
      const { tableId } = TableParams.parse(request.params);
      const user = ctx.auth.user(request);
      ctx.tables.requireReferee(tableId, user);
      const listing = await ctx.adventures.upload(tableId, user, parseBody(AdventureDocument, request));
      // The name of an adventure the referee hasn't played is the referee's to share.
      ctx.feed.refereeNotice(tableId, user.id, 'adventure_uploaded', {
        adventure_id: listing.id,
        name: listing.info.name,
      });
      return reply.status(201).send(listing);
    },
  );

  app.post('/api/tables/:tableId/adventures/roll', async (request, reply) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    ctx.tables.requireReferee(tableId, user);
    const result = await ctx.adventures.roll(
      tableId,
      user,
      parseBody(RollDungeonRequest, request),
      request.id,
    );
    if ('rolled' in result) return result.rolled;
    // The name of an unread dungeon is the referee's to share, as an upload's is.
    ctx.feed.refereeNotice(tableId, user.id, 'adventure_uploaded', {
      adventure_id: result.listing.id,
      name: result.listing.info.name,
      source: 'rolled',
    });
    return reply.status(201).send(result.listing);
  });

  app.post(
    '/api/tables/:tableId/adventures/rolled',
    { bodyLimit: LIMITS.adventureBodyBytes },
    async (request, reply) => {
      const { tableId } = TableParams.parse(request.params);
      const user = ctx.auth.user(request);
      ctx.tables.requireReferee(tableId, user);
      const listing = await ctx.adventures.addRolled(tableId, user, parseBody(RolledDungeon, request));
      ctx.feed.refereeNotice(tableId, user.id, 'adventure_uploaded', {
        adventure_id: listing.id,
        name: listing.info.name,
        source: 'rolled',
      });
      return reply.status(201).send(listing);
    },
  );

  app.get('/api/tables/:tableId/adventures/:adventureId/stocking', async (request) => {
    const { tableId, adventureId } = AdventureParams.parse(request.params);
    ctx.tables.requireReferee(tableId, ctx.auth.user(request));
    return ctx.adventures.readRolled(tableId, adventureId);
  });

  app.post('/api/tables/:tableId/adventures/:adventureId/read', async (request) => {
    const { tableId, adventureId } = AdventureParams.parse(request.params);
    const user = ctx.auth.user(request);
    ctx.tables.requireReferee(tableId, user);
    const { rolled, changed, name } = await ctx.adventures.markRead(tableId, adventureId);
    if (changed)
      ctx.feed.refereeNotice(tableId, user.id, 'stocking_read', { adventure_id: adventureId, name });
    return rolled;
  });

  app.delete('/api/tables/:tableId/adventures/:adventureId', async (request, reply) => {
    const { tableId, adventureId } = AdventureParams.parse(request.params);
    ctx.tables.requireReferee(tableId, ctx.auth.user(request));
    await ctx.adventures.remove(tableId, adventureId);
    return reply.status(204).send();
  });
}
