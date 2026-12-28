import type { Adventure, ReviewSummary } from '@bxvtt/shared/bxapi';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type {
  AddedAdventure,
  AdventureInfo,
  InvitedAdventure,
  ListedAdventure,
  PlayableAdventure,
  PlayableSource,
  RefusedAdventureReason,
  User,
} from '@bxvtt/shared/protocol';
import { AdventureDocument, LIMITS, RollPlayableRequest } from '@bxvtt/shared/protocol';
import { adventureFileProblem } from '@bxvtt/shared/text';
import { sampleKey } from './adventure-checks';
import { INFO_VERSION, infoOf, infoToStore, mapNameOf, storedInfo, storedMapName } from './adventures';
import { BxapiProblem, REFUSED_DOCUMENT, toApiError } from './bxapi';
import type { Context } from './context';
import type { Row } from './db';
import { json, num, str } from './db';
import { ApiError, notFound, parseBody } from './errors';
import { checkHealth, isBxapiCurrent } from './health';
import { hostKeyHeader, requireHostKey } from './host-key';
import { now } from './ids';
import { KeyedMutex, countOf } from './util';
import { finishUpload } from './web';

/**
 * What bxapi answers for a stored adventure: its info, the fields of the document that the game ignores, and its review.
 */
export function ignoredPlacement(fields: unknown) {
  return Array.isArray(fields)
    ? fields.filter(
        (f: unknown) =>
          f &&
          typeof f === 'object' &&
          'path' in f &&
          Array.isArray(f.path) &&
          (f.path[0] === 'placement' || (f.path[0] === 'payload' && f.path[1] === 'placement')),
      )
    : [];
}
type StoredAdventure = AdventureInfo & {
  unknown_fields?: unknown;
  unknown_field_count?: number;
  review?: { combat_mode: 'abstract' | 'tactical'; summary: ReviewSummary };
};

/** What the file of an adventure says about it, which is the same for everyone. */
type DescribedAdventure = Omit<PlayableAdventure, 'check'>;

/** The path parameters of a route about one adventure. */
const AdventureParams = z.object({ adventureId: z.string() });

/** The envelope of an adventure file. bxapi checks everything inside it. */
const AdventureFile = z.looseObject({
  kind: z.literal('adventure'),
  payload: z.record(z.string(), z.unknown()),
});

/** One of the server's own adventures, with its key in {@link AdventureChecks}. */
interface IncludedAdventure {
  adventure: DescribedAdventure;
  checkKey: string;
}

/**
 * How long the server keeps its own adventures for the list. Anyone can ask for the list with no sign-in, and reading
 * it reads every sample file.
 */
const INCLUDED_MS = 5_000;
/** How long the readers of an adventure's info wait to ask bxapi again after it didn't answer. */
const REFRESH_WAIT_MS = 10_000;

/**
 * What a person may read about an adventure before play. It copies each field by name, so a field that bxapi adds
 * never reaches a player by itself. The dungeons stay out, because a player would learn how many there are.
 *
 * A copy of the info that bxapi 0.24.0 or earlier wrote has no size and no credit until
 * {@link PersonalAdventures.refreshInfo} reads it again.
 *
 * @param info - bxapi's info.
 * @param id - The ID that starts a game of the adventure.
 * @param source - Where the adventure comes from.
 * @param mapName - The name of its map, or `null` for an adventure with no map.
 * @param own - When the person added it, how many fields of the file the game ignores, and whether the party wins only once
 *   it's back in town.
 */
export function playable(
  info: AdventureInfo,
  id: string,
  source: PlayableSource,
  mapName: string | null,
  own: { addedAt: string | null; ignoredFields: number; winsOnReturn: boolean | null } = {
    addedAt: null,
    ignoredFields: 0,
    winsOnReturn: false,
  },
): DescribedAdventure {
  const { party, town } = info;
  const { size, author, based_on, license_notice, document_version }: Partial<AdventureInfo> = info;
  return {
    id,
    source,
    name: info.name,
    description: info.description,
    hooks: [...info.hooks],
    party:
      party === null
        ? null
        : {
            min_level: party.min_level,
            max_level: party.max_level,
            min_size: party.min_size ?? null,
            max_size: party.max_size ?? null,
          },
    size: size ?? null,
    author: author ?? '',
    based_on: based_on ?? '',
    license_notice: license_notice ?? '',
    document_version: document_version ?? '',
    town: { name: town.name, description: town.description },
    map_name: mapName,
    added_at: own.addedAt,
    ignored_fields: own.ignoredFields,
    wins_on_return: own.winsOnReturn,
  };
}

/** An adventure as a list has it, without its licence, and with a verdict only where its card has a badge. */
export function listed({
  license_notice: _licence,
  check,
  ...adventure
}: PlayableAdventure): ListedAdventure {
  const verdict = check?.verdict ?? null;
  return { ...adventure, check: verdict === 'some_gaps' ? null : verdict };
}

/** What the file of a person's own adventure says about it. */
export function fromRow(row: Row): DescribedAdventure {
  const source = str(row, 'source') as PlayableSource;
  return playable(storedInfo(row), str(row, 'id'), source, storedMapName(row), {
    addedAt: str(row, 'added_at'),
    ignoredFields: num(row, 'ignored_fields'),
    // Until the server has read the file's quests, it doesn't know.
    winsOnReturn: row.source === 'added' && row.wins_on_return === null ? null : row.wins_on_return === 1,
  });
}

/**
 * The refusal of a file, with a reason and a count. bxapi's own message names rooms and creatures, and the person who
 * added the file may be about to play it, so nothing of that message goes into the refusal or its extra members.
 */
function refusedFile(reason: 'not_adventure' | 'problems', count = 0): ApiError {
  if (reason === 'not_adventure')
    return new ApiError('content_invalid', "This file isn't an adventure.", { reason });
  return new ApiError('content_invalid', adventureFileProblem(count), { reason, problem_count: count });
}

/** The refusal of a file for one of its texts, with the server's limit for that text. */
function refusedText(reason: RefusedAdventureReason, cause: string, limit?: number): ApiError {
  return new ApiError('content_invalid', `This adventure can't be added. ${cause}`, {
    reason,
    ...(limit === undefined ? {} : { limit }),
  });
}

// Only the home town appears on the adventure's page. bxapi checks the placement itself.
const MappedTown = z.object({
  placement: z.object({ town: z.string() }),
  setting: z.object({
    towns: z.array(z.object({ id: z.string(), town: z.record(z.string(), z.unknown()) })),
  }),
});

/**
 * Looks for a text of an adventure file that the server doesn't store: a name that is empty or longer than a table's name
 * may be, a description, a hook, or the town's name or description that is longer than {@link LIMITS.adventureText}, and
 * more hooks than {@link LIMITS.adventureHooks}. bxapi judges a value that isn't text, and everything else.
 *
 * @param payload - The file's `payload`.
 * @returns The refusal for the first cause, in the order above, or `null` when every text fits.
 */
function unfitText(payload: Record<string, unknown>): ApiError | null {
  const { name, description, hooks, town } = payload;
  const { adventureText: limit, adventureHooks, tableName } = LIMITS;
  const tooLong = (text: unknown) => typeof text === 'string' && text.length > limit;
  const lines = Array.isArray(hooks) ? (hooks as unknown[]) : [];
  const mapped = MappedTown.safeParse(payload).data;
  const home = mapped?.setting.towns.find(({ id }) => id === mapped.placement.town)?.town ?? town;
  const place = typeof home === 'object' && home !== null ? (home as Record<string, unknown>) : {};
  if (typeof name === 'string' && name.trim() === '') return refusedText('name_empty', 'It has no name.');
  if (typeof name === 'string' && name.trim().length > tableName)
    return refusedText('name_too_long', `Its name is longer than ${tableName} characters.`, tableName);
  if (tooLong(description))
    return refusedText(
      'description_too_long',
      `Its description is longer than ${limit.toLocaleString('en-US')} characters.`,
      limit,
    );
  if (lines.length > adventureHooks) {
    const cause = `It has more than ${adventureHooks} lines under Why go.`;
    return refusedText('too_many_hooks', cause, adventureHooks);
  }
  if (lines.some(tooLong))
    return refusedText(
      'hook_too_long',
      `A line under Why go is longer than ${limit.toLocaleString('en-US')} characters.`,
      limit,
    );
  if (tooLong(place.name) || tooLong(place.description)) {
    const cause = `Its town's name or description is longer than ${limit.toLocaleString('en-US')} characters.`;
    return refusedText('town_too_long', cause, limit);
  }
  return null;
}

/** Converts what went wrong when bxapi stored a file that a person added. */
function fileError(error: unknown): unknown {
  if (error instanceof BxapiProblem && error.code === 'version_unsupported') {
    return new ApiError('version_unsupported', REFUSED_DOCUMENT.newerAdventureFile);
  }
  if (error instanceof BxapiProblem && (error.status === 400 || error.status === 422)) {
    // bxapi counts the problems when the file doesn't fit its model of an adventure. Any other refusal is one problem.
    return refusedFile('problems', Math.max(1, Number(error.body.error_count) || 0));
  }
  return toApiError(error);
}

/**
 * Converts what went wrong when bxapi rolled a dungeon for a person or stored it. bxapi's message about a document can
 * name its rooms, so the refusal has none of it. A `validation_error` is about the person's own choices and passes.
 */
function rollError(error: unknown): unknown {
  const converted = toApiError(error);
  if (
    !(converted instanceof ApiError) ||
    (converted.code !== 'content_invalid' && converted.code !== 'version_unsupported')
  ) {
    return converted;
  }
  return new ApiError('content_invalid', REFUSED_DOCUMENT.rolledForPerson, { reason: 'roll_refused' });
}

/** Converts what went wrong when the server read the body of an added file. */
function bodyError(error: unknown): unknown {
  // The parser refuses a body that is nested deeper than any adventure.
  if (error instanceof ApiError) return error.code === 'bad_request' ? refusedFile('not_adventure') : error;
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  if (code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
    return new ApiError(
      'content_too_large',
      `This file is larger than ${LIMITS.adventureBodyBytes / 1024 / 1024} MB.`,
    );
  }
  if (
    code === 'FST_ERR_CTP_INVALID_JSON_BODY' ||
    code === 'FST_ERR_CTP_EMPTY_JSON_BODY' ||
    error instanceof SyntaxError
  ) {
    return new ApiError('bad_request', 'This file is damaged.');
  }
  return error;
}

/**
 * The adventures that belong to a person and not to a table. A person adds one from a file or rolls it, keeps it for
 * every later game with no referee, and never receives more of it than a player may read before play. The adventures of
 * a refereed table are in {@link AdventureCatalog}.
 */
export class PersonalAdventures {
  /** Runs one person's additions one at a time, so the same file twice at once makes one adventure. */
  private readonly additions = new KeyedMutex();
  /** The adventures whose info bxapi refused to give again, which the log has named. */
  private readonly unreadable = new Set<string>();
  /** The reading of older copies that is under way, which every caller shares. */
  private refreshing: Promise<void> | null = null;
  /** When a reader may ask again after bxapi was away or too old. */
  private refreshAfter = 0;
  private includedList: { items: Promise<IncludedAdventure[]>; at: number } | null = null;

  /**
   * @param ctx - The server's services.
   */
  constructor(private readonly ctx: Context) {}

  /**
   * Lists the adventures a person can start a game from: their own, newest first, and then the server's.
   *
   * @param userId - The person, or `null` for a visitor who hasn't signed in, who gets the server's alone.
   */
  async list(userId: string | null): Promise<ListedAdventure[]> {
    const included = (await this.included()).map(({ adventure, checkKey }) =>
      this.checked(userId, adventure, checkKey),
    );
    return (userId === null ? included : [...this.ownedBy(userId), ...included]).map(listed);
  }

  /**
   * Reads one adventure from {@link PersonalAdventures.list}.
   *
   * @param userId - The person, or `null` for a visitor.
   * @param adventureId - The adventure's ID.
   * @throws ApiError `not_found` for any other adventure, such as another person's.
   */
  async read(userId: string | null, adventureId: string): Promise<PlayableAdventure> {
    const own = userId === null ? null : this.owned(userId, adventureId);
    if (own?.wins_on_return === null && (await isBxapiCurrent(this.ctx))) {
      await this.readEnding(adventureId);
      return this.owned(userId ?? '', adventureId) ?? own;
    }
    if (own !== null) return own;
    const found = await this.includedWith(adventureId);
    if (found === undefined) notFound('adventure', adventureId);
    return this.checked(userId, found.adventure, found.checkKey);
  }

  /**
   * One of a person's own adventures. It answers in the same turn of the event loop, so a caller that creates a game
   * from it at once knows that the owner hasn't removed it.
   *
   * @param userId - The person.
   * @param adventureId - The adventure's ID.
   * @returns The adventure, or `null` when the person has none with that ID.
   */
  owned(userId: string, adventureId: string): PlayableAdventure | null {
    const row = this.ctx.db.get(
      'SELECT * FROM personal_adventures WHERE id = ? AND owner_user_id = ? AND removed_at IS NULL',
      adventureId,
      userId,
    );
    return row === undefined ? null : this.checked(userId, fromRow(row));
  }

  /**
   * The personal adventure that a game with no referee plays, even one its owner has removed. The info has dungeon
   * names, so it's for the server.
   *
   * @param tableId - The game's table ID.
   * @returns bxapi's info, or `null` for a refereed table and for a game of one of the server's adventures.
   */
  ofGame(tableId: string): AdventureInfo | null {
    const row = this.ctx.db.get(
      `SELECT p.info_json FROM personal_adventures p JOIN tables t ON t.adventure_id = p.id
        WHERE t.id = ? AND t.refereed = 0`,
      tableId,
    );
    return row === undefined ? null : storedInfo(row);
  }

  /**
   * Where the adventure of a game with no referee comes from, when a person added or rolled it.
   *
   * @param tableId - The game's table ID.
   * @returns The source, or `null` for a refereed table and for a game of one of the server's adventures.
   */
  sourceOf(tableId: string): PlayableSource | null {
    const row = this.ctx.db.get(
      `SELECT p.source FROM personal_adventures p JOIN tables t ON t.adventure_id = p.id
        WHERE t.id = ? AND t.refereed = 0`,
      tableId,
    );
    return row === undefined ? null : (str(row, 'source') as PlayableSource);
  }

  /**
   * What a person with the invite code of a game with no referee may read about its adventure.
   *
   * @param tableId - The game's table ID.
   * @param adventureId - The game's adventure.
   * @returns The fields, or `null` when the server no longer has the adventure or can't read it now.
   */
  async invited(tableId: string, adventureId: string): Promise<InvitedAdventure | null> {
    const own = this.ofGame(tableId);
    const found =
      own !== null
        ? playable(own, adventureId, 'added', null)
        : (await this.includedWith(adventureId).catch(() => undefined))?.adventure;
    if (found === undefined) return null;
    const { name, description, hooks, party, town } = found;
    const { size, author, based_on, license_notice, document_version } = found;
    return {
      name,
      description,
      hooks,
      party,
      town,
      size,
      author,
      based_on,
      license_notice,
      document_version,
    };
  }

  /**
   * Adds an adventure from a file.
   *
   * @param user - The person.
   * @param file - The parsed file, which can be any JSON value.
   * @returns The adventure, and whether it's new. The same file again answers with the adventure from the first time.
   * @throws ApiError `content_invalid` with a `RefusedAdventureReason` for a file that can't be added or played.
   */
  add(user: User, file: unknown): Promise<AddedAdventure> {
    const envelope = AdventureFile.safeParse(file);
    if (!envelope.success) throw refusedFile('not_adventure');
    return this.additions.run(user.id, async () => {
      const document = JSON.stringify(file);
      const known = this.ctx.db.get(
        `SELECT * FROM personal_adventures
          WHERE owner_user_id = ? AND content_hash = ? AND removed_at IS NULL`,
        user.id,
        hashOf(document),
      );
      if (known !== undefined) return { adventure: this.checked(user.id, fromRow(known)), added: false };
      const unfit = unfitText(envelope.data.payload);
      if (unfit !== null) throw unfit;
      this.requireRoom(user.id);
      let stored: StoredAdventure;
      try {
        stored = await this.upload(user.id, document);
      } catch (error) {
        throw fileError(error);
      }
      return { adventure: await this.store(user, stored, 'added', document), added: true };
    });
  }

  /**
   * Rolls a dungeon for a person. bxapi answers with the dungeon and what the dice put in each room. The server stores
   * the document in bxapi, keeps nothing of the rest, and answers with what a player may read.
   *
   * @param user - The person.
   * @param choices - The choices, parsed.
   * @param requestId - The request ID, for bxapi's log.
   */
  roll(
    user: User,
    choices: z.output<typeof RollPlayableRequest>,
    requestId: string,
  ): Promise<PlayableAdventure> {
    return this.additions.run(user.id, async () => {
      this.requireRoom(user.id);
      const taken = async () => (await this.list(user.id)).map((adventure) => adventure.name);
      let document: string;
      let stored: StoredAdventure;
      try {
        const generated = await this.ctx.adventures.generate(choices, taken, requestId);
        document = JSON.stringify(AdventureDocument.parse(generated.document));
        stored = await this.upload(user.id, document);
      } catch (error) {
        throw rollError(error);
      }
      return this.store(user, stored, 'rolled', document);
    });
  }

  /**
   * Removes one of a person's own adventures. The person can't start another game from it, and the games that were
   * created from it go on. bxapi's document goes when no game refers to it.
   *
   * @param user - The person.
   * @param adventureId - The adventure's ID.
   * @throws ApiError `adventure_read_only` for one of the server's adventures, and `not_found` for any other.
   */
  async remove(user: User, adventureId: string): Promise<void> {
    const removed = this.ctx.db.run(
      'UPDATE personal_adventures SET removed_at = ? WHERE id = ? AND owner_user_id = ? AND removed_at IS NULL',
      now(),
      adventureId,
      user.id,
    );
    if (removed === 0) {
      if ((await this.includedWith(adventureId)) !== undefined) {
        throw new ApiError('adventure_read_only', 'This adventure is included with bxvtt.');
      }
      notFound('adventure', adventureId);
    }
    this.ctx.campaigns?.filesChanged(user.id);
    await this.purge();
  }

  /**
   * Deletes the removed adventures that no game refers to, here and in bxapi. A deletion that fails is remembered and
   * tried again later (see {@link BxapiJanitor}).
   *
   * @param leaving - A table that is about to be deleted, which no longer counts.
   * @returns How many adventures bxapi deleted.
   */
  async purge(leaving: string | null = null): Promise<number> {
    const { db, janitor } = this.ctx;
    const ids = db.transaction(() => {
      const unused = db
        .all(
          `SELECT id FROM personal_adventures p WHERE p.removed_at IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM tables t WHERE t.adventure_id = p.id AND t.id IS NOT ?)
             AND NOT EXISTS (SELECT 1 FROM acts WHERE adventure_id = p.id AND status IN ('pending','failed'))
             AND NOT EXISTS (SELECT 1 FROM campaign_adventures WHERE adventure_id = p.id)
             AND NOT EXISTS (SELECT 1 FROM leftovers WHERE map_adventure_id = p.id)`,
          leaving,
        )
        .map((row) => str(row, 'id'));
      for (const id of unused) {
        // The row goes first, so the note keeps the document from being forgotten if the server stops here.
        db.run(
          "INSERT OR IGNORE INTO bxapi_garbage (kind, id, added_at) VALUES ('adventure', ?, ?)",
          id,
          now(),
        );
        db.run('DELETE FROM personal_adventures WHERE id = ?', id);
      }
      // One that a review stored after its adventure went goes too.
      db.run(
        "DELETE FROM adventure_checks WHERE adventure_key LIKE 'adv!_%' ESCAPE '!' AND adventure_key NOT IN (SELECT id FROM personal_adventures)",
      );
      return unused;
    });
    let deleted = 0;
    for (const id of ids) {
      if (!(await janitor.remove('adventure', id))) continue;
      db.run("DELETE FROM bxapi_garbage WHERE kind = 'adventure' AND id = ?", id);
      deleted += 1;
    }
    return deleted;
  }

  /**
   * Reads bxapi's info and the name of the map again for each stored adventure whose copy has an older
   * {@link INFO_VERSION} or no `map_name`. The cleanup does so at the start and every hour, and each reader of a table's
   * adventures before it reads them, so nobody waits an hour for a list of dungeons. Until then {@link storedInfo} has none. An older bxapi would give the older info again, so the
   * server checks bxapi's version before it reads anything. An adventure that bxapi no longer has keeps its copy,
   * and the log says so once while the server runs. It also reads how each file that a person added is won, where the
   * server doesn't know.
   *
   * @param again - Whether to ask for the adventures that bxapi refused before, and at once after bxapi was away or too old.
   */
  async refreshInfo({ again = false } = {}): Promise<void> {
    if (!again && Date.now() < this.refreshAfter) return;
    this.refreshing ??= this.readInfoAgain(again).finally(() => {
      this.refreshing = null;
    });
    await this.refreshing;
  }

  private async readInfoAgain(again: boolean): Promise<void> {
    const { bxapi, db, log } = this.ctx;
    let checked = false;
    // Whether bxapi is there and has the fields that this asks for. An older one would leave them out for good.
    const ready = async () => {
      if (checked) return true;
      const { bxapi: found } = await checkHealth(this.ctx);
      checked = found.reachable && !found.outdated;
      if (!checked) this.refreshAfter = Date.now() + REFRESH_WAIT_MS;
      return checked;
    };
    for (const [table, key] of [
      ['personal_adventures', 'id'],
      ['adventures', 'id'],
      ['samples', 'adventure_id'],
    ] as const) {
      const old = db.all(
        // A copy of an adventure with no map has a JSON null there, whose type isn't NULL.
        `SELECT ${key} AS id, info_json FROM ${table}
          WHERE json_extract(info_json, '$.info_version') IS NOT ? OR json_type(info_json, '$.map_name') IS NULL`,
        INFO_VERSION,
      );
      for (const row of old) {
        const id = str(row, 'id');
        if (!again && this.unreadable.has(id)) continue;
        if (!(await ready())) return;
        try {
          const path = `/v1/adventures/${encodeURIComponent(id)}`;
          const info = await bxapi.get<AdventureInfo>(path);
          const mapName = mapNameOf(await bxapi.get<Adventure>(`${path}/parsed`));
          // The upload's answer also counted the fields that bxapi ignored, which the stored copy alone has.
          const merged = { ...json<StoredAdventure>(row, 'info_json'), ...info };
          db.run(
            `UPDATE ${table} SET info_json = ? WHERE ${key} = ?`,
            infoToStore(merged, mapName, true),
            id,
          );
          // The list of the server's own adventures has the sample as it was.
          if (table === 'samples') this.includedList = null;
        } catch (error) {
          // The cleanup comes back every hour. An adventure that bxapi has lost gives the same answer each time.
          const answered = error instanceof BxapiProblem;
          if (!answered || !this.unreadable.has(id))
            log.warn(
              { err: error, adventure: id },
              "could not read an adventure's info again; will try later",
            );
          // bxapi is away, so the next one would fail too.
          if (!answered) {
            this.refreshAfter = Date.now() + REFRESH_WAIT_MS;
            return;
          }
          this.unreadable.add(id);
        }
      }
    }
    const unknown = db.all(
      "SELECT id FROM personal_adventures WHERE source = 'added' AND wins_on_return IS NULL AND removed_at IS NULL",
    );
    for (const row of unknown) {
      const id = str(row, 'id');
      if (!again && this.unreadable.has(id)) continue;
      if (!(await ready())) return;
      if (await this.readEnding(id)) continue;
      this.refreshAfter = Date.now() + REFRESH_WAIT_MS;
      return;
    }
  }

  /**
   * Records whether an adventure is won only once the party is back in town. It reads the quests as bxapi plays them,
   * because a document can leave the field out, and its default depends on the document's version.
   *
   * @param id - The adventure's ID.
   * @returns `false` when bxapi didn't answer, so another adventure would fail too.
   */
  private async readEnding(id: string): Promise<boolean> {
    const { bxapi, db, log } = this.ctx;
    try {
      const parsed = await bxapi.get<Adventure>(`/v1/adventures/${encodeURIComponent(id)}/parsed`);
      this.ctx.campaigns?.maps.remember(id, parsed);
      const wins = parsed.quests.some((quest) => quest.concludes_adventure && quest.wins_on === 'return');
      db.run('UPDATE personal_adventures SET wins_on_return = ? WHERE id = ?', wins ? 1 : 0, id);
      return true;
    } catch (error) {
      const answered = error instanceof BxapiProblem;
      if (!answered || !this.unreadable.has(id))
        log.warn({ err: error, adventure: id }, "could not read an adventure's quests; will try later");
      if (answered) this.unreadable.add(id);
      return answered;
    }
  }

  private ownedBy(userId: string): PlayableAdventure[] {
    return this.ctx.db
      .all(
        `SELECT * FROM personal_adventures WHERE owner_user_id = ? AND removed_at IS NULL
          ORDER BY added_at DESC, rowid DESC`,
        userId,
      )
      .map((row) => this.checked(userId, fromRow(row)));
  }

  /**
   * Adds what the server knows of the check of an adventure.
   *
   * @param userId - The reader, or `null` for a visitor. Their default settings decide the mode of the check.
   * @param adventure - The adventure.
   * @param checkKey - Its key in {@link AdventureChecks}.
   */
  private checked(
    userId: string | null,
    adventure: DescribedAdventure,
    checkKey = adventure.id,
  ): PlayableAdventure {
    const { adventureChecks } = this.ctx;
    const { combat_mode } = adventureChecks.query(userId);
    return { ...adventure, check: adventureChecks.read(checkKey, combat_mode) };
  }

  /** Stores a person's document in bxapi, which reviews it for the games that the person starts. */
  private upload(userId: string, document: string): Promise<StoredAdventure> {
    return this.ctx.bxapi.request('POST', '/v1/adventures', {
      rawBody: document,
      query: { ...this.ctx.adventureChecks.query(userId) },
    });
  }

  /** One of the server's own adventures, by ID. */
  private async includedWith(adventureId: string): Promise<IncludedAdventure | undefined> {
    return (await this.included()).find(({ adventure }) => adventure.id === adventureId);
  }

  /** The server's own adventures. */
  private included(): Promise<IncludedAdventure[]> {
    if (this.includedList !== null && Date.now() - this.includedList.at < INCLUDED_MS) {
      return this.includedList.items;
    }
    const items = this.ctx.adventures.serverListingsWithHashes().then((found) =>
      found.map(({ listing: { id, info, map_name }, hash }) => ({
        adventure: playable(info, id, 'included', map_name),
        checkKey: hash === null ? id : sampleKey(hash),
      })),
    );
    const entry = { items, at: Date.now() };
    this.includedList = entry;
    items.catch(() => {
      if (this.includedList === entry) this.includedList = null;
    });
    return items;
  }

  /** Refuses another adventure when the person has as many as the quota allows. */
  private requireRoom(userId: string): void {
    const row = this.ctx.db.get(
      'SELECT count(*) AS n FROM personal_adventures WHERE owner_user_id = ? AND removed_at IS NULL',
      userId,
    );
    const count = num(row ?? { n: 0 }, 'n');
    if (count >= this.ctx.config.quotas.adventuresPerUser) {
      const most = countOf(this.ctx.config.quotas.adventuresPerUser, 'adventure');
      throw new ApiError('forbidden', `You can keep ${most} of your own. Remove one first.`);
    }
  }

  /** Records an adventure that bxapi stored for a person. */
  private async store(
    user: User,
    stored: StoredAdventure,
    source: PlayableSource,
    document: string,
  ): Promise<PlayableAdventure> {
    const { unknown_fields: _paths, unknown_field_count, ...info } = infoOf(stored);
    const id = info.id ?? '';
    const current = await isBxapiCurrent(this.ctx);
    const mapName = mapNameOf((JSON.parse(document) as { payload?: unknown }).payload);
    try {
      this.ctx.db.run(
        `INSERT INTO personal_adventures (id, owner_user_id, source, content_hash, info_json, ignored_fields, added_at,placement_fields)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        user.id,
        source,
        hashOf(document),
        infoToStore(info, mapName, current),
        unknown_field_count ?? 0,
        now(),
        JSON.stringify(ignoredPlacement(_paths)),
      );
    } catch (error) {
      // The person deleted their profile while bxapi stored the document, so nothing else would delete it.
      await this.ctx.janitor.remove('adventure', id);
      throw error;
    }
    // The page of an adventure that the person rolled says nothing of its end, which has no quest. The cleanup reads the
    // ending later when bxapi is too old to know it.
    if (source === 'added' && current) await this.readEnding(id);
    if (stored.review) this.ctx.adventureChecks.keep(id, stored.review.combat_mode, stored.review.summary);
    const adventure = this.owned(user.id, id);
    if (adventure === null) notFound('adventure', id);
    this.ctx.campaigns?.filesChanged(user.id);
    return adventure;
  }
}

/** The SHA-256 hash of a document. */
function hashOf(document: string): string {
  return createHash('sha256').update(document).digest('hex');
}

/**
 * Registers the routes of a person's own adventures, under `/api/adventures`. A visitor who hasn't signed in may read
 * the server's adventures.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerPersonalAdventureRoutes(app: FastifyInstance, ctx: Context): void {
  const personal = ctx.personalAdventures;
  // A stored adventure is the largest thing a person can add to the host's storage.
  const requireKey = (act: 'add_adventure' | 'roll_dungeon') => async (request: FastifyRequest) =>
    requireHostKey(ctx, request, hostKeyHeader(request), act);
  const adventureId = (request: FastifyRequest) => AdventureParams.parse(request.params).adventureId;

  app.get('/api/adventures', async (request) => ({ items: await personal.list(request.user?.id ?? null) }));

  app.get('/api/adventures/:adventureId', async (request) =>
    personal.read(request.user?.id ?? null, adventureId(request)),
  );

  app.post(
    '/api/adventures',
    {
      // After the server reads the file. An answer in the middle of an upload can close the connection, and the browser
      // then never reads the refusal.
      preHandler: requireKey('add_adventure'),
      bodyLimit: LIMITS.adventureBodyBytes,
      // What this throws goes on to the server's error handler.
      errorHandler: async (error, request) => {
        await finishUpload(request);
        throw bodyError(error);
      },
    },
    async (request, reply) => {
      const result = await personal.add(ctx.auth.user(request), request.body);
      return reply.status(result.added ? 201 : 200).send(result);
    },
  );

  app.post('/api/adventures/roll', { preHandler: requireKey('roll_dungeon') }, async (request, reply) => {
    const choices = parseBody(RollPlayableRequest, request);
    return reply.status(201).send(await personal.roll(ctx.auth.user(request), choices, request.id));
  });

  app.delete('/api/adventures/:adventureId', async (request, reply) => {
    await personal.remove(ctx.auth.user(request), adventureId(request));
    return reply.status(204).send();
  });
}
