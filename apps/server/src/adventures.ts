import type { FastifyInstance, FastifyRequest } from 'fastify';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { z } from 'zod';
import type {
  Adventure,
  DungeonDesignTables,
  FieldError,
  GeneratedAdventureResponse,
  InvalidAdventure,
  ValidAdventure,
} from '@bxvtt/shared/bxapi';
import type {
  AdventureInfo,
  AdventureListing,
  AdventureProblem,
  AdventureValidation,
  RefereeTextCounts,
  RolledDungeon as RolledDungeonType,
  Stocking as StockingType,
  User,
} from '@bxvtt/shared/protocol';
import {
  ADVENTURE_PROBLEMS_MAX,
  AdventureDocument,
  LIMITS,
  RollDungeonRequest,
  RolledDungeon,
  type RollPlayableRequest,
  Stocking,
} from '@bxvtt/shared/protocol';
import { BxapiProblem, REFUSED_DOCUMENT, callBxapi, callBxapiWithDocument, engineDetail } from './bxapi';
import type { Context } from './context';
import type { Row } from './db';
import { json, num, str, strOrNull } from './db';
import { ApiError, notFound, parseBody } from './errors';
import { isBxapiCurrent } from './health';
import { hostKeyHeader, requireHostKey } from './host-key';
import { now, secretsEqual } from './ids';
import { finishUpload, JsonBody, sendJsonBody } from './web';
import { countOf } from './util';
import { buildStocking, defaultDungeonName, settingName } from './stocking';
import { placeInSentence } from '@bxvtt/shared/text';
import type { GameRecord } from './tables';

/** The prefix of a sample adventure's ID in the adventure list. */
const SAMPLE_PREFIX = 'sample:';

/** bxapi's info about an adventure, and the name of its map. */
interface DescribedDocument {
  info: AdventureInfo;
  mapName: string | null;
}

/** A sample adventure file. */
interface Sample extends DescribedDocument {
  fileName: string;
  hash: string;
  text: string;
}

/** The ID of a sample in every adventure list. */
function sampleId({ fileName }: Sample): string {
  return SAMPLE_PREFIX + fileName.replace(/\.json$/, '');
}

/** The listing of an adventure whose info bxapi gave, which has every field. */
type StoredListing = AdventureListing & { info: AdventureInfo };

/** An adventure that a game can start: the bxapi ID and the facts the server keeps about it. */
export interface ResolvedAdventure {
  bxapiId: string;
  info: AdventureInfo;
}

/**
 * bxapi's info from its answer to an upload, without the review of the adventure and its length, which bxapi sends since
 * 0.25.0. Both tell the reader what is in rooms that nobody has entered.
 *
 * @param stored - bxapi's answer to `POST /v1/adventures`.
 */
export function infoOf<T extends AdventureInfo & { review?: unknown; length?: unknown }>(
  stored: T,
): Omit<T, 'review' | 'length'> {
  const { review: _review, length: _length, ...info } = stored;
  return info;
}

/**
 * The version of the rules by which bxapi made a stored copy of an adventure's info. Since bxapi 0.27.0, the info of an
 * adventure with a map leaves out each dungeon that the players' chart doesn't show. Raise it when a newer bxapi leaves
 * more out, and {@link PersonalAdventures.refreshInfo} reads each older copy again.
 */
export const INFO_VERSION = 1;

/**
 * The JSON of an adventure's info as a row stores it, with the version of the rules it follows.
 *
 * @param info - bxapi's info.
 * @param mapName - The name of the adventure's map, from {@link mapNameOf}.
 * @param current - Whether the bxapi that gave it is new enough for bxvtt. The info of an older one gets no version, so
 *   {@link storedInfo} shows none of its dungeons and the server reads it again.
 */
export function infoToStore(info: AdventureInfo, mapName: string | null, current: boolean): string {
  const stored = { ...info, map_name: mapName };
  return JSON.stringify(current ? { ...stored, info_version: INFO_VERSION } : stored);
}

/** The JSON that {@link infoToStore} writes. A row from an earlier bxvtt has no `map_name`. */
type StoredInfo = AdventureInfo & { info_version?: number; map_name?: string | null };

/**
 * An adventure's info from its row. A copy from an older bxapi can name a dungeon that the players have to find, so it
 * has no dungeons until the server has read it again.
 */
export function storedInfo(row: Row): AdventureInfo {
  const { info_version, map_name: _mapName, ...info } = json<StoredInfo>(row, 'info_json');
  return info_version === INFO_VERSION ? info : { ...info, dungeons: [] };
}

/**
 * The name of an adventure's map from its row, or `null` for an adventure with no map. It's also `null` for a row that an
 * earlier bxvtt wrote, until {@link PersonalAdventures.refreshInfo} reads the adventure again.
 */
export function storedMapName(row: Row): string | null {
  return json<StoredInfo>(row, 'info_json').map_name ?? null;
}

/**
 * The name of the map of the wilderness that an adventure has. bxapi's info about an adventure doesn't say that it has a
 * map (mmacy/bxapi#144), so the server reads the name from the adventure itself.
 *
 * @param adventure - The adventure, parsed or as the `payload` of its file has it.
 * @returns The name, which can be empty, or `null` for an adventure with no map.
 */
export function mapNameOf(adventure: unknown): string | null {
  const name = member(member(adventure, 'setting'), 'name');
  return typeof name === 'string' ? name : null;
}

/**
 * The ID of the adventure being played in a table's list, as `GameState.adventure_id` has it. A restored game whose save
 * doesn't say which adventure it started on has an empty one.
 */
function playedId(record: GameRecord): string {
  return record.adventure_id ?? '';
}

/** What a game under way says of its adventure: the name of its map, and the dungeons that the party can know of. */
type PlayedAdventure = Pick<AdventureListing, 'map_name'> & Pick<AdventureInfo, 'dungeons'>;

/**
 * The listing of the adventure being played, with only what the party's screens read: its name, its map's name, and its
 * dungeons. A rolled one counts as uploaded, so a player doesn't learn that the referee rolled it.
 */
function playedListing(record: GameRecord, { map_name, dungeons }: PlayedAdventure): AdventureListing {
  const id = playedId(record);
  const builtin = id.startsWith('builtin-');
  return {
    id,
    source: builtin ? 'builtin' : id.startsWith(SAMPLE_PREFIX) ? 'sample' : 'uploaded',
    info: {
      id: null,
      name: record.adventure_name,
      description: '',
      hooks: [],
      party: null,
      town: { name: '', description: '' },
      dungeons,
      builtin,
      created_at: null,
      author: '',
      based_on: '',
      license_notice: '',
      document_version: '',
      cover: '',
    },
    map_name,
    uploaded_by: null,
    uploaded_at: null,
  };
}

/** The codes of a game that the server can't read, however often it asks. */
const UNREADABLE_GAME: ReadonlySet<string> = new Set(['bxapi_outdated', 'game_missing', 'game_unreadable']);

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

/** The envelope of an adventure file, whose `payload` is the adventure. */
const Envelope = z.object({ payload: z.record(z.string(), z.unknown()) });

/**
 * The parts of an adventure that {@link countRefereeText} reads. A sample's file can leave out every field that
 * bxapi 0.12.0 added, so each one takes the default that osrlib plays the adventure with.
 */
const CountedAdventure = z.object({
  referee_sections: z.array(z.unknown()).default([]),
  roster: z.array(z.object({ kind: z.string().default('npc') })).default([]),
  dungeons: z.array(
    z.object({
      levels: z.array(z.object({ areas: z.array(z.object({ referee_notes: z.string().default('') })) })),
    }),
  ),
});

/**
 * Counts the text an adventure's author wrote for the referee.
 *
 * @param adventure - The adventure, parsed or as its file has it.
 * @returns The counts, or `null` for a value that isn't an adventure.
 */
export function countRefereeText(adventure: unknown): RefereeTextCounts | null {
  const parsed = CountedAdventure.safeParse(adventure);
  if (!parsed.success) return null;
  const { referee_sections, roster, dungeons } = parsed.data;
  const areas = dungeons.flatMap((dungeon) => dungeon.levels.flatMap((level) => level.areas));
  return {
    sections: referee_sections.length,
    npcs: roster.filter((entry) => entry.kind === 'npc').length,
    factions: roster.filter((entry) => entry.kind === 'faction').length,
    rooms: areas.length,
    rooms_with_notes: areas.filter((area) => area.referee_notes.trim() !== '').length,
  };
}

/** The most characters of a name from an uploaded file that the place of a problem prints. */
const PLACE_NAME_MAX = 80;
/** The most characters of the game service's message for one problem, which is bxapi's own limit. */
const PROBLEM_MESSAGE_MAX = 256;
/** The plain words for a field of an adventure whose name isn't its name with spaces. */
const FIELD_WORDS = new Map([
  ['referee_notes', 'referee notes'],
  ['guidance', 'narration notes'],
]);
/** The fields of an adventure whose value is a mapping, so the step after one is a key that the author wrote. */
const MAPPING_FIELDS = new Set(['travel_turns', 'edges', 'healing_prices', 'energy', 'params', 'dimensions']);

/**
 * A member of a value from an uploaded file: an item of a list, or an object's own property, never an inherited one
 * such as `constructor`.
 *
 * @returns The member, or `undefined` when the value has none by that key.
 */
function member(value: unknown, key: string | number): unknown {
  if (typeof key === 'number') return Array.isArray(value) ? (value[key] as unknown) : undefined;
  return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

/**
 * A name or a key from an uploaded file, made fit for one line: format characters, such as a right-to-left override
 * or a zero-width space, are removed, control characters and runs of whitespace become one space, and a name longer
 * than {@link PLACE_NAME_MAX} characters is cut with an ellipsis.
 *
 * @returns The name, or `null` when the value isn't a string or is blank.
 */
function printedName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value
    .replace(/\p{Cf}/gu, '')
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim();
  if (text === '') return null;
  const characters = Array.from(text);
  return characters.length > PLACE_NAME_MAX
    ? `${characters
        .slice(0, PLACE_NAME_MAX - 1)
        .join('')
        .trimEnd()}…`
    : text;
}

/** `{label} “{name}”`, or the label alone when the name is blank or isn't a string. */
function named(label: string, name: unknown): string {
  const printed = printedName(name);
  return printed === null ? label : `${label} “${printed}”`;
}

/** A field's name in plain words: its own words for a few fields, and otherwise its name with spaces. */
function fieldWords(step: string): string {
  return FIELD_WORDS.get(step) ?? printedName(step.replaceAll('_', ' ')) ?? '';
}

/**
 * The steps of a problem's location after the part that names a place, in plain words. A field reads as its name, a
 * key the author wrote in a mapping reads in quotes after its field, and a position in a list reads "item {n}". A
 * key of `travel_turns` names its dungeon when the document has a dungeon with that ID.
 */
function plainSteps(steps: readonly (string | number)[], adventure: unknown): string[] {
  const parts: string[] = [];
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (step === undefined) continue;
    if (typeof step === 'number') {
      parts.push(`item ${step + 1}`);
      continue;
    }
    // pydantic marks a problem with a mapping's key, not its value, with this step after the key.
    if (step === '[key]') continue;
    const key = steps[index + 1];
    if (!MAPPING_FIELDS.has(step) || typeof key !== 'string') {
      parts.push(fieldWords(step));
      continue;
    }
    index += 1;
    const printedKey = printedName(key);
    const dungeons = member(adventure, 'dungeons');
    const dungeon =
      step === 'travel_turns' && Array.isArray(dungeons)
        ? dungeons.find((candidate) => member(candidate, 'id') === key)
        : undefined;
    const dungeonName = printedName(member(dungeon, 'name'));
    if (dungeonName !== null) parts.push(`${fieldWords(step)} to ${placeInSentence(dungeonName)}`);
    else parts.push(printedKey === null ? fieldWords(step) : `${fieldWords(step)} “${printedKey}”`);
  }
  return parts;
}

/**
 * Names the place of a problem in an adventure that the game service refused, by `final/content.md` part 5.2: in
 * the author's words, outermost first, with the names that the uploaded file gives each part.
 *
 * @param loc - bxapi's location of the problem, which starts inside the document's `payload`.
 * @param adventure - The uploaded document's `payload`, which can be anything.
 * @returns The place, or `null` for a problem with the adventure as a whole.
 */
export function problemPlace(loc: readonly (string | number)[], adventure: unknown): string | null {
  if (loc.length === 0) return null;
  const isIndex = (step: string | number | undefined): step is number =>
    typeof step === 'number' && Number.isInteger(step) && step >= 0;
  const [head, second] = loc;
  const parts: string[] = [];
  let next = 1;
  if (head === 'referee_sections' && isIndex(second)) {
    const section = member(member(adventure, head), second);
    parts.push(named(`Section ${second + 1}`, member(section, 'title')));
    next = 2;
  } else if (head === 'roster' && isIndex(second)) {
    const entry = member(member(adventure, head), second);
    parts.push(named(`NPCs and factions, entry ${second + 1}`, member(entry, 'name')));
    next = 2;
  } else if (head === 'hooks' && isIndex(second)) {
    parts.push(`Hook ${second + 1}`);
    next = 2;
  } else if (head === 'town') {
    parts.push(printedName(member(member(adventure, 'town'), 'name')) ?? 'Town');
  } else if (head === 'dungeons' && isIndex(second)) {
    const dungeon = member(member(adventure, head), second);
    parts.push(printedName(member(dungeon, 'name')) ?? `Dungeon ${second + 1}`);
    next = 2;
    const levelIndex = loc[3];
    if (loc[2] === 'levels' && isIndex(levelIndex)) {
      const level = member(member(dungeon, 'levels'), levelIndex);
      const number = member(level, 'number');
      const shown =
        typeof number === 'number' && Number.isInteger(number) && number >= 1 ? number : levelIndex + 1;
      parts.push(named(`level ${shown}`, member(level, 'name')));
      next = 4;
      const areaIndex = loc[5];
      if (loc[4] === 'areas' && isIndex(areaIndex)) {
        const area = member(member(level, 'areas'), areaIndex);
        const name = printedName(member(area, 'name'));
        parts.push(name === null ? `room ${areaIndex + 1}` : `room “${name}”`);
        next = 6;
      }
      const featureIndex = loc[next + 1];
      if (loc[next] === 'features' && isIndex(featureIndex)) {
        parts.push(`feature ${featureIndex + 1}`);
        next += 2;
      } else if (loc[next] === 'wandering' && loc[next + 1] === 'table') {
        const rowIndex = loc[next + 3];
        if (loc[next + 2] === 'rows' && isIndex(rowIndex)) {
          parts.push(`wandering table, row ${rowIndex + 1}`);
          next += 4;
        } else {
          parts.push('wandering table');
          next += 2;
        }
      }
    }
  } else if (head === 'quests' && isIndex(second)) {
    const quest = member(member(adventure, head), second);
    parts.push(named(`Quest ${second + 1}`, member(quest, 'name')));
    next = 2;
    const objectiveIndex = loc[3];
    if (loc[2] === 'objectives' && isIndex(objectiveIndex)) {
      parts.push(`objective ${objectiveIndex + 1}`);
      next = 4;
    }
  } else if (head === 'triggers' && isIndex(second)) {
    const trigger = member(member(adventure, head), second);
    parts.push(named(`Trigger ${second + 1}`, member(trigger, 'name')));
    next = 2;
  } else {
    next = 0;
  }
  parts.push(...plainSteps(loc.slice(next), adventure));
  const place = parts.filter((part) => part !== '').join(', ');
  if (place === '') return null;
  // A place made of fields alone starts with a capital. A name from the file keeps the author's case.
  return next === 0 ? place.charAt(0).toUpperCase() + place.slice(1) : place;
}

/**
 * The problems of a refused adventure, from the list that bxapi sends, with each place named from the uploaded
 * document. The message is bxapi's, without osrlib's `Value error, ` prefix.
 *
 * @param errors - bxapi's `errors`.
 * @param errorCount - bxapi's `error_count`, which can exceed the number of `errors`.
 * @param document - The uploaded document.
 * @returns The problems, at most {@link ADVENTURE_PROBLEMS_MAX}, and how many more there are.
 */
export function adventureProblems(
  errors: readonly FieldError[],
  errorCount: number,
  document: unknown,
): { problems: AdventureProblem[]; problems_more: number } {
  const adventure = member(document, 'payload');
  const problems = errors.slice(0, ADVENTURE_PROBLEMS_MAX).map((error) => {
    const message = error.msg.replace(/^Value error, /, '');
    return {
      place: problemPlace(error.loc, adventure),
      message:
        message.length > PROBLEM_MESSAGE_MAX ? `${message.slice(0, PROBLEM_MESSAGE_MAX - 1)}…` : message,
    };
  });
  return { problems, problems_more: Math.max(0, errorCount - problems.length) };
}

/** The most adventure documents the server keeps in memory for the lobby. */
const DOCUMENT_CACHE_SIZE = 100;
/** How long the server keeps a built-in adventure's document and counts, which can change when bxapi is updated. */
const BUILTIN_DOCUMENT_MS = 5 * 60_000;
/**
 * How long a listing or an upload waits for what it reads from the adventures' documents. After that it answers without
 * it, and the reads go on and fill the cache for the next listing.
 */
const DOCUMENT_WAIT_MS = 2_000;
/** How long the server remembers that it couldn't read an adventure's document before it tries again. */
const DOCUMENT_RETRY_MS = 60_000;

/** What a listing says of an adventure's document, or the time the server failed to read it. */
interface DocumentFacts {
  counts: RefereeTextCounts | null;
  /** The name of the map. After a failure it's the name from the last document that the server read. */
  mapName: string | null;
  at: number;
  expires: boolean;
  failed: boolean;
}

/** Whether the facts of a document are still good. */
function factsFresh(entry: DocumentFacts): boolean {
  const age = Date.now() - entry.at;
  if (entry.failed) return age < DOCUMENT_RETRY_MS;
  return !entry.expires || age < BUILTIN_DOCUMENT_MS;
}

/**
 * Waits for a promise for at most `ms` milliseconds.
 *
 * @returns The promise's value, or `fallback` when it takes longer.
 */
async function within<T, F>(promise: Promise<T>, ms: number, fallback: F): Promise<T | F> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<F>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** An adventure's document as the server sends it before a game, with what a listing says of it. */
interface DocumentEntry {
  body: JsonBody;
  facts: DocumentFacts;
}

/** Where the server reads an adventure's document before a game. */
interface DocumentSource {
  /** The cache key: bxapi's adventure ID, or a sample file's content hash. */
  key: string;
  /** Whether the document can change, as a built-in's can when bxapi is updated. */
  expires: boolean;
  /** Reads the adventure. */
  load: () => Promise<unknown>;
}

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
  private readonly validated = new Map<string, Promise<DescribedDocument | null>>();
  private readonly documents = new Map<string, { entry: Promise<DocumentEntry>; at: number }>();
  private readonly facts = new Map<string, DocumentFacts>();
  /** The dungeons of each session's adventure that has no map, by the document that the game service keeps. */
  private readonly withoutMap = new WeakMap<object, AdventureInfo['dungeons']>();

  /**
   * @param ctx - The server's services.
   */
  constructor(private readonly ctx: Context) {}

  /**
   * Lists the adventures a table can play. The list leaves out each licence, whose length has no limit of its own.
   *
   * @param tableId - The table ID.
   * @param samples - The sample files, when the caller has read them.
   */
  async list(tableId: string, samples?: Sample[]): Promise<StoredListing[]> {
    const until = Date.now() + DOCUMENT_WAIT_MS;
    const listings = await this.listings(tableId, samples);
    return Promise.all(listings.map((listing) => this.withMapName(listing, until)));
  }

  /** The listings of {@link AdventureCatalog.list}, before the server reads the names of the built-ins' maps. */
  private async listings(tableId: string, samples?: Sample[]): Promise<StoredListing[]> {
    const uploaded = this.ctx.db
      .all(`${LISTING_SELECT} WHERE table_id = ? ORDER BY uploaded_at DESC, rowid DESC`, tableId)
      .map((row) => this.listing(row));
    return [...(await this.unnamedServerListings(samples)), ...uploaded].map((listing) => ({
      ...listing,
      info: { ...listing.info, license_notice: '' },
    }));
  }

  /**
   * Finds one of the server's own adventures, a built-in or a sample, for a table that doesn't exist yet. It uploads
   * nothing.
   *
   * @param adventureId - An `id` from {@link AdventureCatalog.list}.
   * @throws ApiError `not_found` when the server has no such adventure.
   */
  async serverAdventure(adventureId: string): Promise<AdventureInfo> {
    const listing = (await this.serverListings()).find((candidate) => candidate.id === adventureId);
    if (listing === undefined) notFound('adventure', adventureId);
    return listing.info;
  }

  /**
   * Lists the adventures that come with the server, which every table can play: the built-ins and the samples.
   *
   * @param samples - The sample files, when the caller has read them.
   */
  async serverListings(samples?: Sample[]): Promise<StoredListing[]> {
    const until = Date.now() + DOCUMENT_WAIT_MS;
    const listings = await this.unnamedServerListings(samples);
    return Promise.all(listings.map((listing) => this.withMapName(listing, until)));
  }

  /** The listings of {@link AdventureCatalog.serverListings}, before the server reads the names of the built-ins' maps. */
  private async unnamedServerListings(samples?: Sample[]): Promise<StoredListing[]> {
    const builtins = (await this.builtinInfo()).map((info) => ({
      id: info.id ?? '',
      source: 'builtin' as const,
      info,
      map_name: null,
      uploaded_by: null,
      uploaded_at: null,
    }));
    const sampleListings = (samples ?? (await this.samples())).map((sample) => ({
      id: sampleId(sample),
      source: 'sample' as const,
      info: sample.info,
      map_name: sample.mapName,
      uploaded_by: null,
      uploaded_at: null,
    }));
    return [...builtins, ...sampleListings];
  }

  /** Adds the name of a built-in's map to its listing. The server stores the name for every other adventure. */
  private async withMapName(listing: StoredListing, until: number): Promise<StoredListing> {
    if (listing.source !== 'builtin') return listing;
    return { ...listing, map_name: await this.builtinMapName(listing.id, until) };
  }

  /** The name of a built-in's map, or `null` when it has none or the server can't read its document in time. */
  private async builtinMapName(adventureId: string, until: number): Promise<string | null> {
    try {
      const read = await this.factsOf(this.builtinSource(adventureId), adventureId, until);
      return (read ?? this.facts.get(adventureId))?.mapName ?? null;
    } catch {
      return this.facts.get(adventureId)?.mapName ?? null;
    }
  }

  /**
   * Lists the server's own adventures with the hash of each sample file, and `null` for a built-in.
   */
  async serverListingsWithHashes(): Promise<{ listing: StoredListing; hash: string | null }[]> {
    const samples = await this.samples();
    const hashes = new Map(samples.map((sample) => [sampleId(sample), sample]));
    const listings = await this.serverListings(samples);
    return listings.map((listing) => ({
      listing,
      hash: hashes.get(listing.id)?.hash ?? null,
    }));
  }

  /**
   * Reads a sample file.
   *
   * @param hash - The hash of the file.
   * @returns The text, or `null` when no sample has that hash.
   */
  async sampleText(hash: string): Promise<string | null> {
    return (await this.samples()).find((sample) => sample.hash === hash)?.text ?? null;
  }

  /**
   * Lists the adventures a table can play, for a referee: {@link AdventureCatalog.list}, with the counts of each
   * adventure's referee text, except a rolled one's.
   *
   * @param tableId - The table ID.
   */
  async listForReferee(tableId: string): Promise<AdventureListing[]> {
    await this.ctx.personalAdventures.refreshInfo();
    const samples = await this.samples();
    const listings = await this.listings(tableId, samples);
    // The server reads every document in one wait, so a slow one costs no other adventure its counts.
    const until = Date.now() + DOCUMENT_WAIT_MS;
    const counted = await Promise.all(
      listings.map(async (listing) => {
        const [{ map_name }, withCounts] = await Promise.all([
          this.withMapName(listing, until),
          this.withCounts(tableId, listing, samples, until),
        ]);
        return { ...withCounts, map_name };
      }),
    );
    return this.withPlayed(tableId, counted);
  }

  /**
   * Adds the counts of an adventure's referee text to a referee's listing. A rolled adventure gets none. Neither
   * does one whose document the server can't read, which it logs and doesn't read again for a minute, nor one whose
   * document takes more than a few seconds to read.
   *
   * @param tableId - The table ID.
   * @param listing - The listing.
   * @param samples - The sample files, when the caller has read them.
   * @param until - When to stop waiting for the document, in milliseconds since the epoch.
   */
  async withCounts(
    tableId: string,
    listing: AdventureListing,
    samples?: Sample[],
    until = Date.now() + DOCUMENT_WAIT_MS,
  ): Promise<AdventureListing> {
    if (listing.source === 'rolled') return listing;
    let counts: RefereeTextCounts | null;
    try {
      const source = await this.documentSource(tableId, listing.id, samples);
      counts = (await this.factsOf(source, listing.id, until))?.counts ?? null;
    } catch {
      return listing;
    }
    return counts === null ? listing : { ...listing, referee_text: counts };
  }

  /**
   * What a listing says of an adventure's document, from the cache or from the document itself.
   *
   * @param source - Where the document comes from.
   * @param adventureId - The adventure, for the log.
   * @param until - When to stop waiting, in milliseconds since the epoch.
   * @returns The facts, or `null` when the document takes longer.
   * @throws When the server can't read the document.
   */
  private async factsOf(
    source: DocumentSource,
    adventureId: string,
    until: number,
  ): Promise<DocumentFacts | null> {
    const cached = this.facts.get(source.key);
    if (cached !== undefined && factsFresh(cached)) return cached;
    const load = this.documentEntry(source).then((entry) => entry.facts);
    load.catch((error: unknown) => {
      const known = this.facts.get(source.key);
      if (known?.failed === true && factsFresh(known)) return;
      this.facts.set(source.key, {
        counts: null,
        mapName: known?.mapName ?? null,
        at: Date.now(),
        expires: true,
        failed: true,
      });
      this.ctx.log.warn({ err: error, adventure: adventureId }, "couldn't read an adventure's document");
    });
    return within(load, Math.max(0, until - Date.now()), null);
  }

  /**
   * Reads an adventure's document for a referee before a game: the adventure as osrlib reads it, with no envelope.
   * For an adventure that bxapi stores, which is a built-in, an upload, or a sample that a table has played, it's
   * bxapi's parsed adventure, with every default filled in. For a sample that no table has played, it's the
   * `payload` of the sample's file, which can leave out any field with a default.
   *
   * @param tableId - The table ID.
   * @param adventureId - An `id` from {@link AdventureCatalog.list}.
   * @throws ApiError `not_found` for an adventure the table can't play, and for a rolled dungeon, whose stocking a
   *   referee reads instead, after its unread confirmation.
   */
  async document(tableId: string, adventureId: string): Promise<JsonBody> {
    return (await this.documentEntry(await this.documentSource(tableId, adventureId))).body;
  }

  /**
   * Finds where an adventure's document comes from.
   *
   * @param samples - The sample files, when the caller has read them.
   */
  private async documentSource(
    tableId: string,
    adventureId: string,
    samples?: Sample[],
  ): Promise<DocumentSource> {
    if (adventureId.startsWith(SAMPLE_PREFIX)) {
      const name = `${adventureId.slice(SAMPLE_PREFIX.length)}.json`;
      const sample = (samples ?? (await this.samples())).find((candidate) => candidate.fileName === name);
      if (sample === undefined) notFound('adventure', adventureId);
      const fromFile = async () => {
        let value: unknown;
        try {
          value = JSON.parse(sample.text);
        } catch {
          value = null;
        }
        const envelope = Envelope.safeParse(value);
        // bxapi validated the file, so this is a fault in the server, not in the request.
        if (!envelope.success) throw new Error(`The sample adventure ${sample.fileName} has no payload.`);
        return envelope.data.payload;
      };
      const known = this.ctx.db.get(
        'SELECT adventure_id FROM samples WHERE file_name = ? AND content_hash = ?',
        sample.fileName,
        sample.hash,
      );
      if (known === undefined) return { key: `sample:${sample.hash}`, expires: false, load: fromFile };
      // Once a table has played the sample, bxapi stores it, and its parsed adventure is the one a game reads. If
      // bxapi has lost it, the next game uploads it again, and until then the file has the same adventure.
      const bxapiId = str(known, 'adventure_id');
      return {
        key: bxapiId,
        expires: false,
        load: () =>
          this.parsed(bxapiId).catch((error: unknown) => {
            if (error instanceof BxapiProblem && error.code === 'not_found') return fromFile();
            throw error;
          }),
      };
    }
    if ((await this.builtinInfo()).some((info) => info.id === adventureId))
      return this.builtinSource(adventureId);
    const row = this.row(tableId, adventureId);
    // A rolled dungeon's referee reads its stocking, which keeps the confirmation before an unread one opens.
    if (str(row, 'source') === 'rolled') notFound('adventure document', adventureId);
    return { key: adventureId, expires: false, load: () => this.parsedOrNotFound(adventureId) };
  }

  /** Reads an adventure from bxapi as osrlib parses it. */
  private builtinSource(adventureId: string): DocumentSource {
    return { key: adventureId, expires: true, load: () => this.parsedOrNotFound(adventureId) };
  }

  private parsed(bxapiId: string): Promise<Adventure> {
    return this.ctx.bxapi.get<Adventure>(`/v1/adventures/${encodeURIComponent(bxapiId)}/parsed`);
  }

  /**
   * Reads an adventure from bxapi as osrlib parses it.
   *
   * @throws ApiError `not_found` when bxapi doesn't have it.
   */
  private parsedOrNotFound(bxapiId: string): Promise<Adventure> {
    return this.parsed(bxapiId).catch((error: unknown) => {
      if (error instanceof BxapiProblem && error.code === 'not_found') notFound('adventure', bxapiId);
      throw error;
    });
  }

  /**
   * Reads a document from the cache or its source, with what a listing says of it. The cache keeps the documents read
   * most recently, and a built-in's for a few minutes.
   */
  private documentEntry(source: DocumentSource): Promise<DocumentEntry> {
    const cached = this.documents.get(source.key);
    if (cached !== undefined && (!source.expires || Date.now() - cached.at < BUILTIN_DOCUMENT_MS)) {
      this.documents.delete(source.key);
      this.documents.set(source.key, cached);
      return cached.entry;
    }
    const entry = callBxapi(source.load).then((adventure) => {
      const facts: DocumentFacts = {
        counts: countRefereeText(adventure),
        mapName: mapNameOf(adventure),
        at: Date.now(),
        expires: source.expires,
        failed: false,
      };
      this.facts.set(source.key, facts);
      return { body: new JsonBody(JSON.stringify(adventure)), facts };
    });
    // A refreshed entry goes to the newest end, so the cache doesn't evict it first.
    this.documents.delete(source.key);
    this.documents.set(source.key, { entry, at: Date.now() });
    entry.catch(() => {
      if (this.documents.get(source.key)?.entry === entry) this.documents.delete(source.key);
    });
    if (this.documents.size > DOCUMENT_CACHE_SIZE) {
      const oldest = this.documents.keys().next().value;
      if (oldest !== undefined) this.documents.delete(oldest);
    }
    return entry;
  }

  /**
   * A referee's listing of a table's own adventure. A rolled one adds whether it's unread, and its setting's name
   * once a referee may read it.
   */
  private listing(row: Row): StoredListing {
    const base = {
      id: str(row, 'id'),
      info: storedInfo(row),
      map_name: storedMapName(row),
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
   * Gives a referee's listing of the adventure being played the map's name and the dungeons of the game itself, and adds
   * the listing when the table no longer has the adventure. The table's copy isn't the game's: bxapi can lose it, a
   * referee can delete it or upload another with the same title, and a sample's file can change.
   */
  private async withPlayed(tableId: string, listings: AdventureListing[]): Promise<AdventureListing[]> {
    const game = this.ctx.tables.game(tableId);
    if (game === null || game.record.ended) return listings;
    const played = await this.played(tableId);
    if (played === null) return listings;
    const { map_name, dungeons } = played;
    const id = playedId(game.record);
    if (!listings.some((listing) => listing.id === id))
      return [...listings, playedListing(game.record, played)];
    return listings.map((listing) =>
      listing.id === id ? { ...listing, map_name, info: { ...listing.info, dungeons } } : listing,
    );
  }

  /**
   * The name of the map of a table's game, and the dungeons that the party can know of, by bxapi's rules for
   * a game under way. The view has `travel` in a game on a map, and its chart has the map's name and the dungeons that the
   * party knows. With no map the party can go to every dungeon of the adventure from town, and none is hidden.
   *
   * Never ask `POST /v1/adventures/validate` about a session's adventure. It checks a new upload, and refuses the reserved
   * IDs that bxapi still plays in an older save.
   *
   * @returns The name and the dungeons, or `null` when the game can't be read.
   */
  private async played(tableId: string): Promise<PlayedAdventure | null> {
    try {
      const { view } = await this.ctx.game.require(tableId);
      if (view.travel != null) {
        const { name: map_name, sites } = view.travel.chart;
        return { map_name, dungeons: sites.map(({ dungeon_id, name }) => ({ id: dungeon_id, name })) };
      }
      const document = await this.ctx.game.adventureDocument(tableId);
      let dungeons = this.withoutMap.get(document);
      if (dungeons === undefined) {
        const adventure = JSON.parse(document.body) as Adventure;
        // A map with no chart in the view would be a fault, and naming a dungeon could then give it away.
        const hasMap = adventure.setting != null || adventure.placement != null;
        dungeons = hasMap ? [] : adventure.dungeons.map(({ id, name }) => ({ id, name }));
        this.withoutMap.set(document, dungeons);
      }
      return { map_name: null, dungeons };
    } catch (error) {
      // The table says so itself, and its referee still needs the list.
      if (error instanceof ApiError && UNREADABLE_GAME.has(error.code)) return null;
      throw error;
    }
  }

  /**
   * Lists the adventures a player at a table may read: none before a game starts, and the adventure being played
   * after, with only what the party's screens read from it, which is the adventure's name, its map's name, and each
   * dungeon's ID and name (the town lists the dungeons the party can set out for, and the level switcher names them). The
   * description, the hooks, the party recommendation, and the town's name and description are empty, because the
   * lobby shows a player none of them. A referee reads the whole list from {@link AdventureCatalog.listForReferee}.
   *
   * It comes from the game's own copy of the adventure and never from the table's list, whose adventure can be gone or
   * be another one by now. See {@link AdventureCatalog.played}.
   *
   * @param tableId - The table ID.
   */
  async listForPlayer(tableId: string): Promise<AdventureListing[]> {
    const game = this.ctx.tables.game(tableId);
    if (game === null) return [];
    const played = await this.played(tableId);
    return played === null ? [] : [playedListing(game.record, played)];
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
      const info = infoOf(
        await callBxapiWithDocument(
          () => this.ctx.bxapi.request<AdventureInfo>('POST', '/v1/adventures', { rawBody: sample.text }),
          REFUSED_DOCUMENT.serverAdventure,
        ),
      );
      this.ctx.db.run(
        `INSERT OR REPLACE INTO samples (file_name, content_hash, adventure_id, info_json, uploaded_at)
         VALUES (?, ?, ?, ?, ?)`,
        sample.fileName,
        sample.hash,
        info.id ?? '',
        // A stored copy from an earlier bxvtt has no name of the map, so the name comes from the file.
        infoToStore(
          info,
          mapNameOf(member(JSON.parse(sample.text), 'payload')),
          await isBxapiCurrent(this.ctx),
        ),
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
    const personal = this.ctx.personalAdventures.ofGame(tableId);
    if (personal !== null && personal.id === adventureId) return { bxapiId: adventureId, info: personal };
    const row = this.ctx.db.get(
      'SELECT * FROM adventures WHERE id = ? AND table_id = ?',
      adventureId,
      tableId,
    );
    if (row === undefined) notFound('adventure', adventureId);
    return { bxapiId: adventureId, info: storedInfo(row) };
  }

  /**
   * Validates an adventure document with bxapi, storing nothing. A valid document comes with the counts of its
   * referee text. A refused one comes with its problems, each with its place in the document, when bxapi lists them.
   *
   * @param document - The document.
   */
  async validate(document: unknown): Promise<AdventureValidation> {
    const result = await callBxapi(() =>
      this.ctx.bxapi.post<ValidAdventure | InvalidAdventure>('/v1/adventures/validate', document),
    );
    const unknown = {
      ...(result.unknown_fields === undefined ? {} : { unknown_fields: result.unknown_fields }),
      ...(result.unknown_field_count === undefined
        ? {}
        : { unknown_field_count: result.unknown_field_count }),
    };
    if (result.valid) {
      const counts = countRefereeText(member(document, 'payload'));
      return {
        valid: true,
        adventure: result.adventure,
        ...(counts === null ? {} : { referee_text: counts }),
        ...unknown,
      };
    }
    if (result.code !== 'content_invalid') {
      return {
        valid: false,
        code: result.code,
        detail: REFUSED_DOCUMENT.newerAdventureFile,
        engine_detail: engineDetail(result.detail),
        ...unknown,
      };
    }
    const errors = result.errors ?? [];
    return {
      valid: false,
      code: result.code,
      detail: REFUSED_DOCUMENT.adventureFile,
      engine_detail: engineDetail(result.detail),
      ...(errors.length === 0
        ? {}
        : adventureProblems(errors, result.error_count ?? errors.length, document)),
      ...unknown,
    };
  }

  /**
   * Uploads an adventure document for a table, and returns its listing with the counts of its referee text.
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
    const listing = await this.store(tableId, user, info, document, null);
    // bxapi accepted the document, so its counts are the ones the listing would read back from bxapi.
    const counts = countRefereeText(member(document, 'payload'));
    if (counts === null) return this.withCounts(tableId, listing);
    this.facts.set(listing.id, {
      counts,
      mapName: listing.map_name,
      at: Date.now(),
      expires: false,
      failed: false,
    });
    return { ...listing, referee_text: counts };
  }

  /** Refuses another adventure when the table has as many as its quota allows. */
  private requireRoom(tableId: string): void {
    const count = this.ctx.db.all('SELECT id FROM adventures WHERE table_id = ?', tableId).length;
    if (count >= this.ctx.config.quotas.adventuresPerTable) {
      throw new ApiError(
        'forbidden',
        `This table can keep ${countOf(this.ctx.config.quotas.adventuresPerTable, 'uploaded adventure')}. Delete one first.`,
      );
    }
  }

  /**
   * Records an adventure that bxapi stored for a table, with the stocking of a rolled dungeon.
   *
   * @param document - The document.
   * @param rolled - The stocking and whether the dungeon is unread, or `null` for an uploaded document.
   */
  private async store(
    tableId: string,
    user: User,
    info: AdventureInfo,
    document: unknown,
    rolled: { stocking: StockingType; unread: boolean } | null,
  ): Promise<AdventureListing> {
    const current = await isBxapiCurrent(this.ctx);
    this.ctx.db.run(
      `INSERT INTO adventures (id, table_id, info_json, uploaded_by, uploaded_at, source, unread, stocking_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      info.id ?? '',
      tableId,
      infoToStore(infoOf(info), mapNameOf(member(document, 'payload')), current),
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
   * Rolls a dungeon with bxapi's generator and stores nothing. bxapi draws the seed, and the server never asks for
   * one. When the name is empty, the server names the dungeon after its rolled setting before the document leaves it.
   *
   * @param choices - The choices, parsed.
   * @param taken - Reads the names that a dungeon with no name of its own can't have.
   * @param requestId - The request ID, for bxapi's log.
   * @returns bxapi's answer, which has the document and what the dice put in each room. Only a referee may read it.
   */
  async generate(
    choices: z.output<typeof RollPlayableRequest>,
    taken: () => Promise<string[]>,
    requestId?: string,
  ): Promise<GeneratedAdventureResponse> {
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
      const name = defaultDungeonName(settingName(response.setting.name), choices.town, await taken());
      // The generated document names the dungeon in these two places and nowhere else.
      const payload = response.document.payload;
      payload.name = name;
      const [dungeon] = payload.dungeons;
      if (dungeon !== undefined) dungeon.name = name;
    }
    return response;
  }

  /**
   * Rolls a dungeon for a table with {@link AdventureCatalog.generate}. With `unread`, it stores the dungeon at once
   * and returns only the listing, so no browser receives its document or stocking. Otherwise it stores nothing and
   * returns the dungeon for the referee to read.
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
    const taken = async () => (await this.list(tableId)).map((listing) => listing.info.name);
    const response = await this.generate(choices, taken, requestId);
    const stocking = buildStocking(response, await this.trapNames());
    const document = AdventureDocument.parse(response.document);
    if (!choices.unread) return { rolled: { document, stocking, seal: this.seal(document) } };
    const info = await callBxapi(() => this.ctx.bxapi.post<AdventureInfo>('/v1/adventures', document));
    return { listing: await this.store(tableId, user, info, document, { stocking, unread: true }) };
  }

  private readonly sealKey = randomBytes(32);

  /** A keyed hash of a document that bxapi wrote, which only this run of the server can make. */
  private seal(document: RolledDungeonType['document']): string {
    return createHmac('sha256', this.sealKey).update(JSON.stringify(document)).digest('base64url');
  }

  /**
   * Whether a rolled dungeon's document is one that bxapi wrote, unchanged. A document rolled before the server
   * restarted counts as changed.
   *
   * @param rolled - The dungeon, as the browser sent it back.
   */
  isSealed(rolled: RolledDungeonType): boolean {
    return rolled.seal !== undefined && secretsEqual(rolled.seal, this.seal(rolled.document));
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
      REFUSED_DOCUMENT.rolledDungeon,
    );
    return this.store(tableId, user, info, rolled.document, { stocking: rolled.stocking, unread: false });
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
      throw new ApiError('adventure_unread', 'Nobody has read this dungeon.');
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
    return { rolled, changed, name: storedInfo(row).name };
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
        throw new ApiError('adventure_read_only', "Built-in adventures can't be deleted.");
      }
      notFound('adventure', adventureId);
    }
    await this.deleteFromBxapi(adventureId);
    this.ctx.db.run('DELETE FROM adventures WHERE id = ?', adventureId);
    this.documents.delete(adventureId);
    this.facts.delete(adventureId);
  }

  /**
   * Deletes every adventure a table uploaded from bxapi. The rows go with the table. It also deletes a personal
   * adventure that its owner removed and that only this table still refers to.
   *
   * @param tableId - The table ID.
   */
  async removeAll(tableId: string): Promise<void> {
    for (const row of this.ctx.db.all('SELECT id FROM adventures WHERE table_id = ?', tableId)) {
      const id = str(row, 'id');
      this.documents.delete(id);
      this.facts.delete(id);
      // A deletion that fails is remembered and tried again later.
      await this.ctx.janitor.remove('adventure', id);
    }
    await this.ctx.personalAdventures.purge(tableId);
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
    // bxapi lists its built-in adventures first, then the uploads. A page that ends with an upload, or the last
    // page, has the last built-in.
    const found: AdventureInfo[] = [];
    for (let offset = 0; ;) {
      const page = await callBxapi(() =>
        this.ctx.bxapi.get<{ items: AdventureInfo[]; total: number }>('/v1/adventures', {
          limit: 200,
          offset,
        }),
      );
      const builtins = page.items.filter((info) => info.builtin);
      found.push(...builtins);
      offset += page.items.length;
      if (builtins.length < page.items.length || page.items.length === 0 || offset >= page.total) break;
    }
    this.builtins = { items: found, at: Date.now() };
    return found;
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
          info: storedInfo(stored),
          mapName: storedMapName(stored),
        });
        continue;
      }
      // Two requests at once share one validation. What an older bxapi said of the file ends with that bxapi.
      const current = await isBxapiCurrent(this.ctx);
      const key = current ? hash : `${hash}:old`;
      let validation = this.validated.get(key);
      if (validation === undefined) {
        validation = this.validateSample(path, text);
        this.validated.set(key, validation);
        validation.catch(() => this.validated.delete(key));
      }
      const described = await validation;
      if (described === null) continue;
      const { info, mapName } = described;
      samples.push({
        fileName: basename(name),
        hash,
        text,
        info: current ? info : { ...info, dungeons: [] },
        mapName,
      });
    }
    return samples;
  }

  private async validateSample(path: string, text: string): Promise<DescribedDocument | null> {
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
    return { info: result.adventure, mapName: mapNameOf(member(document, 'payload')) };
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
  /** The options of a route that takes a whole adventure file. */
  const fileRoute = {
    bodyLimit: LIMITS.adventureBodyBytes,
    // What this throws goes on to the server's error handler.
    errorHandler: async (error: Error, request: FastifyRequest): Promise<never> => {
      await finishUpload(request);
      throw error;
    },
  };

  /**
   * Returns the referee whose own file a request sends on to bxapi. The person needs the host key too, because a
   * referee can make anyone at the table a referee, and a file of invalid values can take gigabytes of bxapi's memory
   * (osrlib-python issue 979).
   */
  const requireFileSender = (request: FastifyRequest, tableId: string): User => {
    const user = ctx.auth.user(request);
    ctx.tables.requireReferee(tableId, user);
    requireHostKey(ctx, request, hostKeyHeader(request), 'add_adventure');
    return user;
  };

  app.get('/api/tables/:tableId/adventures', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const role = ctx.tables.requireMember(tableId, ctx.auth.user(request));
    // The lobby shows the adventures to a referee only, so a player's answer holds only what play reads.
    return {
      items:
        role === 'referee'
          ? await ctx.adventures.listForReferee(tableId)
          : await ctx.adventures.listForPlayer(tableId),
    };
  });

  app.post('/api/tables/:tableId/adventures/validate', fileRoute, async (request) => {
    const { tableId } = TableParams.parse(request.params);
    requireFileSender(request, tableId);
    return ctx.adventures.validate(parseBody(AdventureDocument, request));
  });

  app.post('/api/tables/:tableId/adventures', fileRoute, async (request, reply) => {
    const { tableId } = TableParams.parse(request.params);
    const user = requireFileSender(request, tableId);
    const listing = await ctx.adventures.upload(tableId, user, parseBody(AdventureDocument, request));
    // The name of an adventure the referee hasn't played is the referee's to share.
    ctx.feed.refereeNotice(tableId, user.id, 'adventure_uploaded', {
      adventure_id: listing.id,
      name: listing.info.name,
    });
    return reply.status(201).send(listing);
  });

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

  app.post('/api/tables/:tableId/adventures/rolled', fileRoute, async (request, reply) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    ctx.tables.requireReferee(tableId, user);
    const rolled = parseBody(RolledDungeon, request);
    if (!ctx.adventures.isSealed(rolled)) requireFileSender(request, tableId);
    const listing = await ctx.adventures.addRolled(tableId, user, rolled);
    ctx.feed.refereeNotice(tableId, user.id, 'adventure_uploaded', {
      adventure_id: listing.id,
      name: listing.info.name,
      source: 'rolled',
    });
    return reply.status(201).send(listing);
  });

  app.get('/api/tables/:tableId/adventures/:adventureId/stocking', async (request) => {
    const { tableId, adventureId } = AdventureParams.parse(request.params);
    ctx.tables.requireReferee(tableId, ctx.auth.user(request));
    return ctx.adventures.readRolled(tableId, adventureId);
  });

  app.get('/api/tables/:tableId/adventures/:adventureId/document', async (request, reply) => {
    const { tableId, adventureId } = AdventureParams.parse(request.params);
    ctx.tables.requireReferee(tableId, ctx.auth.user(request));
    return sendJsonBody(request, reply, await ctx.adventures.document(tableId, adventureId));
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
