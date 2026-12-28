import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { GeneratePartyRequest, GeneratedPartyMember, GeneratedPartyResponse } from '@bxvtt/shared/bxapi';
import type { RosterEntry, TableDetail, User } from '@bxvtt/shared/protocol';
import { LIMITS, RollAgainRequest, RollPartyRequest } from '@bxvtt/shared/protocol';
import { rollingTooFast } from './auth';
import { BxapiProblem, BxapiUnreachable, callBxapi } from './bxapi';
import { checkSeed } from './characters';
import type { Context } from './context';
import { notFound, parseBody } from './errors';
import { creationRulesOf } from './rulesets';
import { playedBy } from './game/authority';
import { strOrNull } from './db';

/** The size of a ready-made party for an adventure that states no size. */
const USUAL_SIZE = 6;

/**
 * How many characters a ready-made party has unless a person asks for another number: the smallest party that the
 * adventure states, or 6, lowered to the largest party that it states. bxapi uses the same rule when a request leaves
 * the number out. It never exceeds the roster's places.
 *
 * @param party - The party that the adventure states, or `null` for none.
 */
export function readyMadeSize(party: { min_size?: number | null; max_size?: number | null } | null): number {
  const size = party?.min_size ?? Math.min(USUAL_SIZE, party?.max_size ?? USUAL_SIZE);
  return Math.min(size, LIMITS.rosterPlaces);
}

/** What one roll of characters needs. */
interface Roll {
  /** How many characters to make. */
  count: number;
  /** The stored characters they join, whose names they don't get and whose classes they complement. */
  joining: readonly string[];
  /** The seed of the dice, in a test. */
  seed: number | undefined;
}

/**
 * Makes ready-made characters for games with no referee. bxapi's `POST /v1/characters/generate-party` rolls them,
 * chooses their classes, names, and first spells, buys their equipment, and puts them in marching order. Their level is
 * the one that the game's adventure asks for.
 *
 * A ready-made character belongs to its game (`characters.table_id`). It isn't in its maker's list of characters and
 * doesn't count toward their limit.
 */
export class ReadyMadeParties {
  /**
   * @param ctx - The server's services.
   */
  constructor(private readonly ctx: Context) {}

  /**
   * Adds ready-made characters to the roster of a game that hasn't started, after the ones already there. It adds all of
   * them or none.
   *
   * @param tableId - The game's table ID.
   * @param user - The person who plays them.
   * @param request - The size to fill the party to, or how many more to make.
   * @param requestId - The request ID, for bxapi's log.
   * @throws ApiError `game_active` once the game has started, `forbidden` when the roster has too few places, or a
   *   bxapi failure.
   */
  fill(tableId: string, user: User, request: RollPartyRequest, requestId: string): Promise<TableDetail> {
    return this.ctx.game.forCurrentGame(tableId, async () => {
      const { tables } = this.ctx;
      this.requireGathering(tableId, user);
      await this.ctx.game.requireEngine();
      const roster = tables.roster(tableId);
      const size = request.size ?? tables.detailFor(tableId, user.id).ready_made_party?.size ?? USUAL_SIZE;
      const count = request.count ?? size - roster.length;
      if (count > 0) {
        tables.checkRosterRoom(tableId, count);
        const joining = roster.map((entry) => entry.character_id);
        await this.make(tableId, user, { count, joining, seed: request.seed }, requestId, (characters) => {
          for (const character of characters) tables.addRosterEntry(tableId, character.id, user.id);
          return characters.length;
        });
        tables.broadcastTable(tableId);
      }
      return tables.detailFor(tableId, user.id);
    });
  }

  /**
   * Replaces ready-made characters on the roster of a game that hasn't started, each with a new one in its place. The
   * old characters go only when the new ones are there, so a failure changes nothing.
   *
   * Joining a game doesn't wait for the table's lock, so a person who left can come back while this runs and play their
   * characters again. The server therefore checks who plays each character again just before it replaces the character.
   *
   * @param tableId - The game's table ID.
   * @param user - The person who asks, who plays the new characters.
   * @param request - The roster entry to replace, or none for every ready-made character that the person or nobody
   *   plays.
   * @param requestId - The request ID, for bxapi's log.
   * @throws ApiError `game_active` once the game has started, `not_found` for an entry that isn't a ready-made
   *   character, `forbidden` for one that another person plays, or a bxapi failure.
   */
  rollAgain(tableId: string, user: User, request: RollAgainRequest, requestId: string): Promise<TableDetail> {
    return this.ctx.game.forCurrentGame(tableId, async () => {
      const { tables, db } = this.ctx;
      this.requireGathering(tableId, user);
      const roster = tables.roster(tableId);
      const readyMade = roster.filter((entry) => entry.ready_made === true);
      const otherPlayer = (entry: RosterEntry): string | null => {
        const playerId = tables.playerOf(tableId, entry.owner_user_id, null);
        return playerId === user.id ? null : playerId;
      };
      /** The entries that the person may replace. When someone else plays every one, it refuses with who. */
      const freeOf = (entries: readonly RosterEntry[]): RosterEntry[] => {
        const free = entries.filter((entry) => otherPlayer(entry) === null);
        const [taken] = entries;
        const playerId = free.length > 0 || taken === undefined ? null : otherPlayer(taken);
        if (taken !== undefined && playerId !== null) throw playedBy(this.ctx, playerId, taken.name);
        return free;
      };
      let replaced = readyMade.filter((entry) => otherPlayer(entry) === null);
      if (request.entry_id !== undefined) {
        const named = readyMade.find((entry) => entry.id === request.entry_id);
        if (named === undefined) notFound('roster entry', request.entry_id);
        replaced = freeOf([named]);
      }
      if (replaced.length === 0) return tables.detailFor(tableId, user.id);
      await this.ctx.game.requireEngine();
      const joining = roster.filter((entry) => !replaced.includes(entry)).map((entry) => entry.character_id);
      const roll = { count: replaced.length, joining, seed: request.seed };
      let gone: RosterEntry[] = [];
      await this.make(tableId, user, roll, requestId, (characters) => {
        gone = freeOf(replaced);
        characters.slice(0, gone.length).forEach((character, index) => {
          db.run(
            'UPDATE roster SET character_id = ?, owner_user_id = ? WHERE id = ?',
            character.id,
            user.id,
            gone[index]?.id ?? '',
          );
        });
        return gone.length;
      });
      for (const entry of gone) await this.ctx.characters.discardReadyMade(entry.character_id);
      tables.broadcastTable(tableId);
      return tables.detailFor(tableId, user.id);
    });
  }

  /** Checks that a member asks, and that the game hasn't started. */
  private requireGathering(tableId: string, user: User): void {
    this.ctx.tables.requireMember(tableId, user);
    this.ctx.tables.requireLobby(tableId);
  }

  /**
   * Rolls characters and records them for their game, all of them or none.
   *
   * @param place - Puts the characters in their places on the roster, in the same transaction that records them, and
   *   returns how many of them the game takes, from the front. The others go.
   * @returns The characters that the game took, in marching order.
   */
  private async make(
    tableId: string,
    user: User,
    roll: Roll,
    requestId: string,
    place: (characters: GeneratedPartyMember[]) => number,
  ): Promise<GeneratedPartyMember[]> {
    const { tables, limits, characters: store, janitor, db } = this.ctx;
    const retry = limits.characterChecks.take(user.id);
    if (retry > 0) throw rollingTooFast(retry);
    const { ruleset, ability_score_rerolls, sub_par_restart } = tables.settings(tableId);
    const rules = creationRulesOf({ ruleset, ability_score_rerolls, sub_par_restart });
    const characters = await this.generate(tableId, roll, ruleset, requestId);
    let taken = 0;
    try {
      // A person can leave while the server makes their party.
      tables.requireMember(tableId, user);
      db.transaction(() => {
        for (const character of characters) store.record(character, user.id, rules, tableId);
        taken = place(characters);
        for (const { id } of characters.slice(taken)) db.run('DELETE FROM characters WHERE id = ?', id);
      });
    } catch (error) {
      for (const { id } of characters) await janitor.remove('character', id);
      throw error;
    }
    for (const { id } of characters.slice(taken)) await janitor.remove('character', id);
    return characters.slice(0, taken);
  }

  /** Has bxapi roll characters for the game's adventure and store them. */
  private async generate(
    tableId: string,
    { count, joining, seed }: Roll,
    ruleset: GeneratePartyRequest['ruleset'],
    requestId: string,
  ): Promise<GeneratedPartyMember[]> {
    const { adventures, bxapi, tables } = this.ctx;
    const adventureId = strOrNull(tables.row(tableId) ?? {}, 'adventure_id');
    const ask = async (uploadAgain: boolean): Promise<GeneratedPartyMember[]> => {
      const adventure =
        adventureId === null ? null : await adventures.resolve(tableId, adventureId, uploadAgain);
      const body = {
        adventure_id: adventure?.bxapiId ?? null,
        count,
        character_ids: [...joining],
        ruleset,
        ...(seed === undefined ? {} : { seed }),
      };
      const idempotencyKey = randomUUID();
      const send = () =>
        bxapi.post<GeneratedPartyResponse>('/v1/characters/generate-party', body, {
          requestId,
          idempotencyKey,
        });
      const { characters } = await send().catch((error: unknown) => {
        // When only the answer was lost, bxapi has stored characters that nothing here knows. The same key gets them.
        if (error instanceof BxapiUnreachable && error.maybeApplied) return send();
        throw error;
      });
      return characters;
    };
    return callBxapi(async () => {
      try {
        return await ask(false);
      } catch (error) {
        // bxapi has lost one of the server's own adventures, so the server uploads it again.
        const lost =
          error instanceof BxapiProblem &&
          error.code === 'not_found' &&
          error.body.resource === 'adventure' &&
          adventureId?.startsWith('sample:') === true;
        if (!lost) throw error;
        return ask(true);
      }
    });
  }
}

/** The path parameters of the routes. */
const TableParams = z.object({ tableId: z.string() });

/**
 * Registers the routes that make ready-made characters for a game with no referee. A refereed table has none of them.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerReadyMadeRoutes(app: FastifyInstance, ctx: Context): void {
  const { tables, readyMade } = ctx;

  /** Checks that a user is in a game with no referee. */
  const requireGame = (tableId: string, user: User): void => {
    tables.requireMember(tableId, user);
    if (tables.isRefereed(tableId)) notFound('table', tableId);
  };

  app.post('/api/tables/:tableId/roster/roll', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    requireGame(tableId, user);
    const body = parseBody(RollPartyRequest, request);
    checkSeed(ctx.config.allowGameSeeds, body.seed);
    return readyMade.fill(tableId, user, body, request.id);
  });

  app.post('/api/tables/:tableId/roster/roll-again', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    requireGame(tableId, user);
    const body = parseBody(RollAgainRequest, request);
    checkSeed(ctx.config.allowGameSeeds, body.seed);
    return readyMade.rollAgain(tableId, user, body, request.id);
  });
}
