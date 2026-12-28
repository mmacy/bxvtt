import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { CharacterSummary, CreationRules, StoredCharacter, User } from '@bxvtt/shared/protocol';
import {
  AbilityRollRequest,
  AdjustmentLimitsQuery,
  CharacterCheckRequest,
  CharacterPreviewRequest,
  CharacterRequest,
  StartingRollRequest,
} from '@bxvtt/shared/protocol';
import { AbilityRollStore } from './ability-rolls';
import { rollingTooFast, tooFast } from './auth';
import { callBxapi } from './bxapi';
import { CharacterChecker } from './character-check';
import { creationRulesOf } from './rulesets';
import { bxapiChoices, StartingRollKeeper } from './starting-rolls';
import { isRollOfGame } from './game-words';
import { personName, waitsInTown } from './game/authority';
import type { Context } from './context';
import type { Row } from './db';
import { num, str } from './db';
import { countOf } from './util';
import { ApiError, notFound, parseBody, parseQuery } from './errors';

/** The path parameters of a character route. */
const CharacterParams = z.object({ characterId: z.string() });
/** The path parameters of an ability roll route. */
const RollParams = z.object({ rollId: z.string() });
/** The path parameters of a table's ability roll route. */
const TableRollParams = z.object({ tableId: z.string() });

/**
 * Records which user owns each stored bxapi character and ability roll. bxapi has no users, so the server
 * checks ownership before it passes an ID to bxapi.
 */
export class CharacterStore {
  /**
   * @param ctx - The server's services.
   */
  constructor(private readonly ctx: Context) {}

  /**
   * Reads a character's summary if the user owns it. A ready-made character belongs to its game, so its maker owns it
   * only there.
   *
   * @param characterId - The character ID.
   * @param userId - The user ID.
   * @param tableId - The table that the character is for, or `null` for none.
   * @returns The summary row, or `null`.
   */
  owned(characterId: string, userId: string, tableId: string | null = null): Row | null {
    return (
      this.ctx.db.get(
        'SELECT * FROM characters WHERE id = ? AND owner_user_id = ? AND (table_id IS NULL OR table_id = ?)',
        characterId,
        userId,
        tableId,
      ) ?? null
    );
  }

  /**
   * Counts the characters that count toward a user's limit, which ready-made ones don't.
   *
   * @param userId - The user ID.
   */
  count(userId: string): number {
    const row = this.ctx.db.get(
      'SELECT count(*) AS n FROM characters WHERE owner_user_id = ? AND table_id IS NULL',
      userId,
    );
    return row === undefined ? 0 : num(row, 'n');
  }

  /**
   * Records a character that bxapi stored.
   *
   * @param character - bxapi's character.
   * @param ownerId - The user who made it.
   * @param rules - The creation rules it was made under.
   * @param tableId - The game that a ready-made character belongs to, or `null` for a character of the user's own.
   */
  record(character: StoredCharacter, ownerId: string, rules: CreationRules, tableId: string | null): void {
    this.ctx.db.run(
      `INSERT INTO characters
         (id, owner_user_id, name, class_id, level, max_hp, created_at, creation_rules_json, table_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      character.id,
      ownerId,
      character.name,
      character.class_id,
      character.level,
      character.character.max_hp,
      character.created_at,
      JSON.stringify(rules),
      tableId,
    );
  }

  /**
   * Renames a character, in bxapi and in the summary that every list shows.
   *
   * @param characterId - The character ID.
   * @param name - The new name.
   * @param requestId - The request ID, for bxapi's log.
   * @throws ApiError for a bxapi failure, which leaves the name as it was.
   */
  async rename(characterId: string, name: string, requestId: string): Promise<void> {
    const { bxapi, db } = this.ctx;
    const renamed = await callBxapi(() =>
      bxapi.request<StoredCharacter>('PATCH', `/v1/characters/${encodeURIComponent(characterId)}`, {
        body: { name },
        requestId,
      }),
    );
    db.run('UPDATE characters SET name = ? WHERE id = ?', renamed.name, characterId);
  }

  /**
   * Takes a ready-made character off its game's roster and deletes it, here and in bxapi. While a save of the game has
   * the character in its party, only the roster entry goes, because restoring the save brings the character back. The
   * character then goes with the last save that has it (see {@link discardUnsaved}), or with the game. The same is true of a
   * character that someone gets back with their place in the game, which goes with the game. It leaves a character of a user's
   * own alone.
   *
   * @param characterId - The character ID.
   */
  async discardReadyMade(characterId: string): Promise<void> {
    const saved = this.ctx.db.get(
      `SELECT 1 FROM characters c JOIN saves s ON s.table_id = c.table_id, json_each(s.seats_json, '$.seats') seat
        WHERE c.id = ? AND json_extract(seat.value, '$.character_id') = c.id LIMIT 1`,
      characterId,
    );
    if (saved === undefined && !this.ctx.places.keepsCharacter(characterId))
      await this.deleteReadyMade(characterId);
    else this.ctx.db.run('DELETE FROM roster WHERE character_id = ?', characterId);
  }

  /**
   * Deletes the ready-made characters that only a save kept, after the save is gone. One on the roster, or in another
   * save of the game, stays.
   *
   * @param tableId - The save's table ID.
   * @param seatsJson - The save's record of its seats.
   */
  async discardUnsaved(tableId: string, seatsJson: string | null): Promise<void> {
    if (seatsJson === null) return;
    const rows = this.ctx.db.all(
      `SELECT c.id FROM characters c
        WHERE c.table_id = ? AND c.id IN (SELECT json_extract(value, '$.character_id') FROM json_each(?, '$.seats'))
          AND NOT EXISTS (SELECT 1 FROM roster r WHERE r.character_id = c.id)`,
      tableId,
      seatsJson,
    );
    for (const row of rows) await this.discardReadyMade(str(row, 'id'));
  }

  private async deleteReadyMade(characterId: string): Promise<void> {
    const { db, janitor } = this.ctx;
    const gone = db.transaction(() => {
      if (db.run('DELETE FROM characters WHERE id = ? AND table_id IS NOT NULL', characterId) === 0)
        return false;
      db.run('DELETE FROM roster WHERE character_id = ?', characterId);
      return true;
    });
    if (gone) await janitor.remove('character', characterId);
  }

  /**
   * Deletes every ready-made character of a game that is about to be deleted.
   *
   * @param tableId - The game's table ID.
   */
  async discardAllReadyMade(tableId: string): Promise<void> {
    for (const row of this.ctx.db.all('SELECT id FROM characters WHERE table_id = ?', tableId)) {
      await this.deleteReadyMade(str(row, 'id'));
    }
  }

  /**
   * Whether a user may read a character: they own it, or they referee a table whose roster holds it, or they're in a
   * game with no referee whose roster holds it.
   *
   * @param characterId - The character ID.
   * @param user - The user.
   */
  canRead(characterId: string, user: User): boolean {
    if (this.owned(characterId, user.id) !== null) return true;
    const row = this.ctx.db.get(
      `SELECT 1 FROM roster r JOIN members m ON m.table_id = r.table_id JOIN tables t ON t.id = r.table_id
       WHERE r.character_id = ? AND m.user_id = ? AND (m.role = 'referee' OR t.refereed = 0)`,
      characterId,
      user.id,
    );
    return row !== undefined;
  }

  /**
   * Lists a user's characters, newest first. Ready-made ones belong to their games and aren't among them.
   *
   * @param userId - The user ID.
   */
  list(userId: string): CharacterSummary[] {
    return this.ctx.db
      .all(
        `SELECT * FROM characters WHERE owner_user_id = ? AND table_id IS NULL
          ORDER BY created_at DESC, rowid DESC`,
        userId,
      )
      .map((row) => ({
        id: str(row, 'id'),
        name: str(row, 'name'),
        class_id: str(row, 'class_id'),
        level: num(row, 'level'),
        max_hp: num(row, 'max_hp'),
        created_at: str(row, 'created_at'),
      }));
  }
}

/**
 * Checks a request's `seed`, which only a server that allows seeds accepts.
 *
 * @param allowed - Whether the server's configuration allows it.
 * @param seed - The seed from the request.
 */
export function checkSeed(allowed: boolean, seed: number | undefined): void {
  if (seed !== undefined && !allowed) {
    throw new ApiError('forbidden', 'Custom dice seeds for character creation are disabled on this server.');
  }
}

/**
 * Registers the character routes: ability rolls, previews, and stored characters.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerCharacterRoutes(app: FastifyInstance, ctx: Context): void {
  const { db, bxapi } = ctx;

  const abilityRolls = new AbilityRollStore(ctx);

  // Any member may roll, in the lobby or during a game. The roll belongs to the table and keeps its rules.
  app.post('/api/tables/:tableId/ability-rolls', async (request, reply) => {
    const user = ctx.auth.user(request);
    const { tableId } = TableRollParams.parse(request.params);
    ctx.tables.requireMember(tableId, user);
    const body = parseBody(AbilityRollRequest, request);
    checkSeed(ctx.config.allowCharacterSeeds, body.seed);
    await ctx.game.requireEngine();
    return reply.status(201).send(await abilityRolls.roll(tableId, user, body, request.id));
  });

  app.get('/api/tables/:tableId/ability-rolls/current', async (request) => {
    const user = ctx.auth.user(request);
    const { tableId } = TableRollParams.parse(request.params);
    ctx.tables.requireMember(tableId, user);
    return abilityRolls.readNewest(tableId, user.id);
  });

  app.get('/api/ability-rolls/:rollId', async (request) => {
    const user = ctx.auth.user(request);
    const { rollId } = RollParams.parse(request.params);
    return abilityRolls.read(rollId, user.id);
  });

  app.post('/api/characters/preview', async (request) => {
    ctx.auth.user(request);
    const body = parseBody(CharacterPreviewRequest, request);
    // bxapi takes the first-level re-roll only inside `ruleset`, and it refuses the old top-level flag.
    const { ability_roll_id: _roll, hp_reroll_at_first_level: _reroll, ...choices } = body;
    // An older engine refuses the ruleset fields that a preview can carry.
    await ctx.game.requireEngine();
    return callBxapi(() => bxapi.post('/v1/generate/character', choices, { requestId: request.id }));
  });

  const startingRolls = new StartingRollKeeper(ctx, abilityRolls);
  const checker = new CharacterChecker(startingRolls);

  /** Takes one bxapi preview from the user's limit for character checks and starting rolls. */
  const takePreview = (userId: string, detail: string) => {
    const retry = ctx.limits.characterChecks.take(userId);
    if (retry > 0) throw tooFast(detail, retry);
  };

  app.get('/api/ability-rolls/:rollId/starting-rolls', async (request) => {
    const user = ctx.auth.user(request);
    const { rollId } = RollParams.parse(request.params);
    return startingRolls.status(rollId, user.id);
  });

  app.get('/api/ability-rolls/:rollId/adjustment-limits', async (request) => {
    const user = ctx.auth.user(request);
    const { rollId } = RollParams.parse(request.params);
    const { class_id: classId } = parseQuery(AdjustmentLimitsQuery, request);
    // The roll's checks come first, so a request for a roll the user can't use costs nothing.
    const record = startingRolls.guard(rollId, user.id, { class_id: classId });
    // An engine older than osrlib 2.10.0 has no limits route.
    await ctx.game.requireEngine();
    // bxapi computes the limits on each call, so the call counts against the same limit as a check.
    takePreview(user.id, "You're checking character choices too quickly.");
    return startingRolls.adjustmentLimits(record, classId);
  });

  /** Counts a roll for a new character, whose refusal in a game with no referee says how long to wait. */
  const takeRoll = (userId: string, rollId: string) => {
    if (isRollOfGame(ctx, rollId, userId)) {
      const retry = ctx.limits.characterChecks.take(userId);
      if (retry > 0) throw rollingTooFast(retry);
    } else takePreview(userId, "You're rolling too quickly.");
  };

  app.post('/api/ability-rolls/:rollId/hit-points', async (request) => {
    const user = ctx.auth.user(request);
    const { rollId } = RollParams.parse(request.params);
    const body = parseBody(StartingRollRequest, request);
    takeRoll(user.id, rollId);
    return startingRolls.rollHitPoints(rollId, user.id, body, request.id);
  });

  app.post('/api/ability-rolls/:rollId/gold', async (request) => {
    const user = ctx.auth.user(request);
    const { rollId } = RollParams.parse(request.params);
    const body = parseBody(StartingRollRequest, request);
    takeRoll(user.id, rollId);
    return startingRolls.rollGold(rollId, user.id, body, request.id);
  });

  // Checking choices stores nothing, but it counts as a change for the per-user write limit like every POST, and
  // against the per-user limit for bxapi previews.
  app.post('/api/characters/check', async (request) => {
    const user = ctx.auth.user(request);
    const body = parseBody(CharacterCheckRequest, request);
    abilityRolls.record(body.ability_roll_id, user.id);
    takePreview(user.id, "You're checking character choices too quickly.");
    return checker.check(user, body, request.id);
  });

  // A character comes from the user's newest open roll at a table, under the rules recorded on the roll.
  app.post('/api/characters', async (request, reply) => {
    const user = ctx.auth.user(request);
    const body = parseBody(CharacterRequest, request);
    const owned = ctx.characters.count(user.id);
    if (owned >= ctx.config.quotas.charactersPerUser) {
      throw new ApiError(
        'forbidden',
        `You can keep ${countOf(ctx.config.quotas.charactersPerUser, 'character')}. Delete one first.`,
      );
    }
    // The creation keeps the class its hit points were rolled for. A refused purchase leaves the roll unused, so
    // buying before the gold is rolled would reveal the gold.
    const record = startingRolls.guard(body.ability_roll_id, user.id, body);
    const character = await callBxapi(() =>
      abilityRolls.closingIfUsed(record, () =>
        bxapi.post<StoredCharacter>(
          '/v1/characters',
          { ...bxapiChoices(body, record), ability_roll_id: record.id },
          { requestId: request.id },
        ),
      ),
    );
    db.transaction(() => {
      ctx.characters.record(character, user.id, creationRulesOf(record.rules), null);
      abilityRolls.markUsed(record, character.id);
    });
    request.log.info({ character: character.id, user: user.id }, 'character created');
    return reply.status(201).send(character);
  });

  app.get('/api/characters', async (request) => ({ items: ctx.characters.list(ctx.auth.user(request).id) }));

  app.get('/api/characters/:characterId', async (request) => {
    const user = ctx.auth.user(request);
    const { characterId } = CharacterParams.parse(request.params);
    if (!ctx.characters.canRead(characterId, user)) notFound('character', characterId);
    return callBxapi(() => bxapi.get<StoredCharacter>(`/v1/characters/${encodeURIComponent(characterId)}`), {
      passNotFound: true,
    });
  });

  /** Runs work while holding the lock of each table in a list, taking them in order. */
  const underLocks = (tableIds: string[], work: () => Promise<void>): Promise<void> => {
    const [first, ...rest] = tableIds;
    return first === undefined ? work() : ctx.game.locked(first, () => underLocks(rest, work));
  };

  app.delete('/api/characters/:characterId', async (request, reply) => {
    const user = ctx.auth.user(request);
    const { characterId } = CharacterParams.parse(request.params);
    if (ctx.characters.owned(characterId, user.id) === null) notFound('character', characterId);
    // A player who leaves a table with a referee takes their entries off the roster, and a character of theirs who waits in
    // town can still come back.
    const waitsAt = (tableId?: string) =>
      db
        .all(
          `SELECT s.table_id, s.name FROM seats s JOIN tables t ON t.id = s.table_id AND t.session_id = s.session_id
           WHERE s.character_id = ? AND s.waits = 1 AND s.table_id = coalesce(?, s.table_id)
 UNION SELECT t.id,s.seat_json->>'name' FROM campaign_seats s JOIN tables t ON t.campaign_id=s.campaign_id
 WHERE s.seat_json->>'character_id'=? AND t.id=coalesce(?,t.id)`,
          characterId,
          tableId ?? null,
          characterId,
          tableId ?? null,
        )
        .map((row) => ({ tableId: str(row, 'table_id'), name: str(row, 'name') }));
    const listedAt = db
      .all('SELECT table_id FROM roster WHERE character_id = ?', characterId)
      .map((row) => str(row, 'table_id'));
    const tableIds = [...new Set([...listedAt, ...waitsAt().map((seat) => seat.tableId)])].sort();
    // A game that is running holds a copy of the character, and the table's roster says which entry it is. While a
    // game adds or removes a member, the roster entry must not go, so those tables' locks are held until it's gone. A
    // game with no referee may be starting now with the character, so its lock is always held.
    await underLocks(
      tableIds.filter((tableId) => ctx.tables.phase(tableId) !== 'lobby' || !ctx.tables.isRefereed(tableId)),
      async () => {
        for (const tableId of tableIds) {
          if (ctx.tables.phase(tableId) === 'between') ctx.tables.requireLobby(tableId);
          const entry = ctx.tables.roster(tableId).find((each) => each.character_id === characterId);
          if (entry === undefined) {
            const [waiting] = waitsAt(tableId);
            if (waiting === undefined) continue;
            throw new ApiError(
              'game_active',
              waitsInTown(waiting.name, String(ctx.tables.row(tableId)?.name ?? '')),
            );
          }
          const awayId = entry.away_member_id ?? null;
          const memberId = entry.member_id ?? awayId;
          // In a game with no referee, the person who made the character may have given it to someone.
          if (!ctx.tables.isRefereed(tableId) && entry.left_game !== true) {
            const playerId = ctx.tables.playerOf(tableId, entry.owner_user_id, memberId);
            if (playerId !== null && playerId !== user.id) {
              // A person who left the game learns that someone plays the character, and not who.
              const name = ctx.tables.roleOf(tableId, user.id) === null ? null : personName(ctx, playerId);
              const game = String(ctx.tables.row(tableId)?.name ?? '');
              throw new ApiError(
                'forbidden',
                `You can't delete ${entry.name} while ${name ?? 'someone else'} plays them in ${game}.`,
                { reason: 'played_in_game', name, character: entry.name, game },
              );
            }
          }
          if (awayId !== null) {
            const game = String(ctx.tables.row(tableId)?.name ?? '');
            throw new ApiError('game_active', waitsInTown(entry.name, game));
          }
          if (memberId !== null) {
            throw new ApiError(
              'game_active',
              await ctx.game.inPartyRefusal(tableId, user, memberId, entry.name, true),
            );
          }
        }
        try {
          await callBxapi(
            () => bxapi.request('DELETE', `/v1/characters/${encodeURIComponent(characterId)}`),
            { passNotFound: true },
          );
        } catch (error) {
          if (!(error instanceof ApiError && error.code === 'not_found')) throw error;
        }
        // Entries that only wait go with the character, and the table hears about it as it hears of a withdrawal.
        const withdrawn = tableIds.flatMap((tableId) => {
          const entry =
            ctx.tables.game(tableId) === null
              ? undefined
              : ctx.tables.roster(tableId).find((candidate) => candidate.character_id === characterId);
          return entry === undefined ? [] : [{ tableId, entry }];
        });
        db.transaction(() => {
          db.run('DELETE FROM roster WHERE character_id = ?', characterId);
          db.run('DELETE FROM characters WHERE id = ?', characterId);
        });
        for (const { tableId, entry } of withdrawn) {
          ctx.feed.system(tableId, user.id, 'character_withdrawn', {
            name: entry.name,
            class_id: entry.class_id,
            level: entry.level,
          });
        }
        for (const tableId of tableIds) ctx.tables.broadcastTable(tableId);
      },
    );
    return reply.status(204).send();
  });
}
