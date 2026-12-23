import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { BattleRoundPreview, PlayerView } from '@bxvtt/shared/bxapi';
import type {
  BattleDeclaration,
  BattleEnd,
  DeclarationRefusal,
  DeclarationsState,
  ResolveFailure,
  ResolveRoundResult,
  Role,
  RoundProjection,
  StoodIn,
  User,
} from '@bxvtt/shared/protocol';
import {
  CheckDeclarationRequest,
  DeclarationBody,
  HoldForAwayRequest,
  OrderQuery,
  PreviewCandidatesRequest,
  ResolveRoundRequest,
  SaveDeclarationRequest,
} from '@bxvtt/shared/protocol';
import type {
  CandidateJudgement,
  DeclarationCheck,
  PreviewCandidate,
  PreviewCandidatesResult,
} from '@bxvtt/shared/protocol';
import type { Context } from '../context';
import { json, str, strOrNull } from '../db';
import { ApiError, notFound, parseBody, parseQuery } from '../errors';
import { now } from '../ids';
import { RESOLVE_ROUND } from './classify';
import type { PreviewVisibility } from './companions';
import { hiddenCompanions, playerRefusals, withoutHidden } from './companions';
import { checkHere, checkMayActForParty, checkMayOrder, membersOfNobodyHere } from './authority';
import { inTactical } from './tactical';
import { attributeRefusals, previewRefusals } from './refusals';
import type { GameService, LiveGame } from './service';

/** The path parameters of a declaration route. */
const DeclarationParams = z.object({ tableId: z.string(), memberId: z.string() });
/** The path parameters of a table route. */
const TableParams = z.object({ tableId: z.string() });

/** The battle round of a game, or 0 before the first round. */
function roundOf(live: LiveGame): number {
  return live.view.encounter?.battle_round ?? 0;
}

/** Whether a game is in a battle. */
function inBattle(live: LiveGame): boolean {
  return live.mode === 'battle' && live.view.encounter?.in_battle === true;
}

/** What the server learned from bxapi's preview of one set of stored declarations. */
interface Preview {
  /** The session, the revision, and the declarations the preview judged. */
  key: string;
  /** Why the session would refuse the declarations. */
  refusals: DeclarationRefusal[];
  /** Where everyone would stand after the declared moves, or `null` when the preview failed. */
  projection: RoundProjection | null;
  /** When the preview failed, in milliseconds since the epoch, or `null` when it succeeded. */
  failedAt: number | null;
}

/** The failures that a table reads in their own words. Any other is an unexpected response from bxapi. */
const NAMED_FAILURES: ReadonlySet<string> = new Set<ResolveFailure>([
  'bxapi_unavailable',
  'bxapi_outdated',
  'bxapi_storage_full',
  'session_busy',
]);

/** What a failed resolution tells the table. */
function failureOf(error: unknown): ResolveFailure {
  return error instanceof ApiError && NAMED_FAILURES.has(error.code)
    ? (error.code as ResolveFailure)
    : 'bxapi_error';
}

/** A refusal as a comparable key: its member, its code, and its params. */
function refusalKey(refusal: DeclarationRefusal): string {
  return JSON.stringify([refusal.member_id, refusal.code, refusal.params]);
}

/**
 * The IDs a player may name as a candidate's target: the groups the encounter view lists, the creatures it lists
 * in them, and the party's members, companions included.
 */
function shownTargets(live: LiveGame): Set<string> {
  const ids = new Set<string>();
  for (const group of live.view.encounter?.groups ?? []) {
    ids.add(group.id);
    for (const creature of group.members) ids.add(creature.id);
  }
  for (const member of [...live.view.party, ...live.view.companions]) ids.add(member.id);
  return ids;
}

/**
 * Whether each stored attack would be a melee or a missile attack, by member, from the judgements of the attacks
 * sent again as candidates, in the same order.
 */
function attackKinds(
  attacks: ReadonlyArray<BattleDeclaration & { target_group_id: string }>,
  judgements: ReadonlyArray<{ attack_kinds?: Record<string, string> }>,
): Record<string, 'melee' | 'missile'> {
  const kinds: Record<string, 'melee' | 'missile'> = {};
  attacks.forEach((declaration, index) => {
    const kind = judgements[index]?.attack_kinds?.[declaration.target_group_id];
    if (kind === 'melee' || kind === 'missile') kinds[declaration.character_id] = kind;
  });
  return kinds;
}

/** How long the server waits before it asks bxapi again for a preview that failed. */
const PREVIEW_RETRY_MS = 5000;

/**
 * Battle declarations at a shared table. Each player saves a declaration for the members in their seats, and the
 * server asks bxapi to preview the stored declarations, so everyone sees which ones the session would refuse
 * before the round resolves. When every declarer has a declaration, the server resolves the round,
 * automatically when the table's `auto_resolve` is on and the preview refuses nothing, or when the caller or a
 * referee asks. bxapi accepts or refuses a round as a whole. On a refusal the declarations stay.
 */
export class BattleService {
  /**
   * The latest preview of each table's stored declarations, by who it's for. The players' preview is asked for only
   * when a companion of the referee's makes it differ.
   */
  private readonly previews: Record<PreviewVisibility, Map<string, Preview>> = {
    player: new Map(),
    referee: new Map(),
  };
  /**
   * The last round that the server couldn't resolve by itself, by table, with the key of the declarations it sent, so
   * a changed declaration or a new revision leaves the failure behind. The server holds it in memory only.
   */
  private readonly failures = new Map<string, { key: string; failure: ResolveFailure }>();
  /**
   * Each table's last battle as the player view stated it just before the command that ended it, with the session
   * it belongs to. The server holds it in memory only, so a restart forgets it.
   */
  private readonly ends = new Map<string, BattleEnd & { sessionId: string }>();

  /**
   * @param ctx - The server's services.
   * @param game - The game service.
   */
  constructor(
    private readonly ctx: Context,
    private readonly game: GameService,
  ) {}

  /**
   * Builds the declarations state of a game for one role, or `null` outside a battle. The party plans together, so
   * every member reads the same state, apart from what a referee declares for a companion whose sheet the players
   * don't see. A preview rejection names only what a declaration named, and osrlib refuses a target that the player
   * view doesn't list as it refuses an ID that doesn't exist.
   *
   * @param live - The game.
   * @param role - The reader's role.
   */
  async state(live: LiveGame, role: Role): Promise<DeclarationsState | null> {
    const state = await this.refereeState(live);
    const hidden = hiddenCompanions(live.view);
    if (state === null || role === 'referee' || hidden.size === 0) return state;
    // bxapi's players' answer to the same declarations. The refusals of everyone else are the same in both answers, and
    // the state keeps those of a round that bxapi refused.
    const preview = state.projection === null ? null : await this.preview(live, this.plan(live), 'player');
    const projection = preview?.projection ?? null;
    return {
      ...state,
      declarations: withoutHidden(state.declarations, hidden),
      declared_by: withoutHidden(state.declared_by, hidden),
      ...(state.declared_for === undefined
        ? {}
        : { declared_for: withoutHidden(state.declared_for, hidden) }),
      previous: withoutHidden(state.previous ?? {}, hidden),
      refusals: playerRefusals(state.refusals, hidden),
      projection:
        projection === null
          ? null
          : { ...projection, attack_kinds: withoutHidden(projection.attack_kinds ?? {}, hidden) },
      preview_unavailable: state.preview_unavailable === true || preview?.failedAt != null,
    };
  }

  /** The stored declarations in marching order, as the previews take them. */
  private plan(live: LiveGame): BattleDeclaration[] {
    const { declarations } = this.stored(live);
    return (live.view.encounter?.declarers ?? []).flatMap((memberId) => declarations[memberId] ?? []);
  }

  /** The stored declarations of the round being declared, by member, with who saved each one. */
  private stored(live: LiveGame): {
    declarations: Record<string, BattleDeclaration>;
    declaredBy: Record<string, string>;
    declaredFor: Record<string, string>;
  } {
    const declarers = live.view.encounter?.declarers ?? [];
    const declarations: Record<string, BattleDeclaration> = {};
    const declaredBy: Record<string, string> = {};
    const declaredFor: Record<string, string> = {};
    for (const row of this.ctx.db.all(
      'SELECT * FROM declarations WHERE table_id = ? AND session_id = ? AND round = ?',
      live.tableId,
      live.sessionId,
      roundOf(live),
    )) {
      const memberId = str(row, 'member_id');
      if (!declarers.includes(memberId)) continue;
      // A row stored before the server dropped unknown fields keeps only bxapi's fields, because every member
      // reads the declarations.
      const parsed = DeclarationBody.safeParse(json<unknown>(row, 'declaration_json'));
      if (!parsed.success) continue;
      declarations[memberId] = { ...parsed.data, character_id: memberId } as BattleDeclaration;
      declaredBy[memberId] = str(row, 'user_id');
      const forUserId = strOrNull(row, 'for_user_id');
      if (forUserId !== null) declaredFor[memberId] = forUserId;
    }
    return { declarations, declaredBy, declaredFor };
  }

  /**
   * The members whom the round waits for, from what the server holds in memory: those with no declaration, and those
   * whose stored one bxapi's last preview refused.
   *
   * @param live - The game.
   * @returns The members, who saved each stored declaration, and in `settled`, whether a preview of the declarations as
   *   they stand says which are refused. The value is `null` when no round takes declarations.
   */
  waiting(
    live: LiveGame,
  ): { settled: boolean; waitsFor: string[]; declaredBy: Record<string, string> } | null {
    if (!inBattle(live)) return null;
    const { declarations, declaredBy } = this.stored(live);
    const preview = this.previews.referee.get(live.tableId);
    const plan = this.plan(live);
    const current = preview?.key === this.previewKey(live, plan) ? preview : null;
    const refusals = current?.refusals ?? [];
    const refused = new Set(refusals.map((refusal) => refusal.member_id));
    return {
      // The server asks for no preview of an empty plan.
      settled: plan.length === 0 || current !== null,
      waitsFor: (live.view.encounter?.declarers ?? []).filter(
        (memberId) => declarations[memberId] === undefined || refused.has(memberId),
      ),
      declaredBy,
    };
  }

  /**
   * Each member's declaration in the last round of this battle that bxapi accepted, by member. A row from another
   * session, or from a round that isn't earlier than the one being declared, doesn't count.
   */
  private previous(live: LiveGame): Record<string, DeclarationBody> {
    const previous: Record<string, DeclarationBody> = {};
    for (const row of this.ctx.db.all(
      'SELECT * FROM previous_declarations WHERE table_id = ? AND session_id = ? AND round < ?',
      live.tableId,
      live.sessionId,
      roundOf(live),
    )) {
      // Every member reads these, so they keep only bxapi's fields, as the stored declarations do.
      const parsed = DeclarationBody.safeParse(json<unknown>(row, 'declaration_json'));
      if (parsed.success) previous[str(row, 'member_id')] = parsed.data;
    }
    return previous;
  }

  /**
   * Keeps the declarations of a round that bxapi accepted as the table's previous declarations, in place of the
   * round before's. The caller holds the table's lock.
   *
   * @param live - The game as it stood before the round resolved.
   * @param declarations - The declarations bxapi accepted, one per declarer, including the holds that a referee's
   *   early resolve filled in.
   */
  private keepPrevious(
    live: LiveGame,
    declarations: ReadonlyArray<{ character_id: string; action: string }>,
  ): void {
    const round = roundOf(live);
    this.ctx.db.transaction(() => {
      this.ctx.db.run('DELETE FROM previous_declarations WHERE table_id = ?', live.tableId);
      for (const declaration of declarations) {
        const parsed = DeclarationBody.safeParse(declaration);
        if (!parsed.success) continue;
        this.ctx.db.run(
          `INSERT INTO previous_declarations (table_id, session_id, member_id, round, declaration_json)
           VALUES (?, ?, ?, ?, ?)`,
          live.tableId,
          live.sessionId,
          declaration.character_id,
          round,
          JSON.stringify(parsed.data),
        );
      }
    });
  }

  /** The cache key of a set of stored declarations at the game's revision. */
  private previewKey(live: LiveGame, declarations: readonly BattleDeclaration[]): string {
    return `${live.sessionId}#${live.revision}#${JSON.stringify(declarations)}`;
  }

  /**
   * Asks bxapi to preview the stored declarations, once for each revision and set of declarations. A preview that
   * fails, because bxapi is unreachable or the battle ended in a race, gives no refusals and no projection, and
   * the server asks again after {@link PREVIEW_RETRY_MS}.
   */
  private async preview(
    live: LiveGame,
    declarations: readonly BattleDeclaration[],
    visibility: PreviewVisibility,
  ): Promise<Preview> {
    const key = this.previewKey(live, declarations);
    const cached = this.previews[visibility].get(live.tableId);
    if (
      cached !== undefined &&
      cached.key === key &&
      (cached.failedAt === null || Date.now() - cached.failedAt < PREVIEW_RETRY_MS)
    ) {
      return cached;
    }
    let preview: Preview;
    // Each stored attack on a group goes in again as a candidate at its group, judged in its own place, so the
    // answer says whether it would be a melee or a missile attack.
    const attacks = declarations.filter(
      (declaration): declaration is BattleDeclaration & { target_group_id: string } =>
        declaration.action === 'attack' && typeof declaration.target_group_id === 'string',
    );
    try {
      const result = await this.previewRound(live, visibility, {
        declarations,
        candidates: attacks.map((declaration) => ({
          declaration: { ...declaration, target_group_id: null },
          target_field: 'target_group_id',
          target_ids: [declaration.target_group_id],
        })),
      });
      const { can_hide: canHide, can_back_stab: canBackStab } = result;
      // A preview from before osrlib 2.8 parses with no lists, which would read as "nobody can hide", and the
      // client prefers the projection's lists. So such a preview counts as a failed one.
      if (!Array.isArray(canHide) || !Array.isArray(canBackStab)) {
        throw new Error('The battle round preview has no can_hide or can_back_stab.');
      }
      preview = {
        key,
        refusals: previewRefusals(result.rejections, live.view.encounter?.declarers ?? []),
        projection: {
          advance_feet: result.advance_feet,
          front_rank: result.front_rank,
          // A preview from osrlib 2.15.0 or earlier parses with no ranks, which states nothing about the rows.
          ...(Array.isArray(result.ranks) && result.ranks.length > 0 ? { ranks: result.ranks } : {}),
          can_hide: canHide,
          can_back_stab: canBackStab,
          attack_kinds: attackKinds(attacks, result.candidates ?? []),
        },
        failedAt: null,
      };
    } catch (error) {
      this.ctx.log.warn({ err: error, table: live.tableId }, 'could not preview the battle round');
      preview = { key, refusals: [], projection: null, failedAt: Date.now() };
    }
    this.previews[visibility].set(live.tableId, preview);
    return preview;
  }

  /** Asks bxapi's battle round preview about some declarations and candidates, for one reader. */
  private previewRound(
    live: LiveGame,
    visibility: PreviewVisibility,
    body: { declarations: readonly unknown[]; candidates?: readonly unknown[] },
  ): Promise<BattleRoundPreview> {
    return this.ctx.bxapi.request<BattleRoundPreview>(
      'POST',
      `/v1/sessions/${encodeURIComponent(live.sessionId)}/battle-round/preview`,
      { body, query: { visibility } },
    );
  }

  /** Builds the declarations state as stored, with the preview's refusals, which a referee reads. */
  private async refereeState(live: LiveGame): Promise<DeclarationsState | null> {
    if (!inBattle(live)) return null;
    // Read before the preview waits, so the state's revision is the one the rest of it describes.
    const revision = live.revision;
    const declarers = live.view.encounter?.declarers ?? [];
    const { declarations, declaredBy, declaredFor } = this.stored(live);
    const declared = declarers.filter((memberId) => declarations[memberId] !== undefined);
    const plan = this.plan(live);
    const failed = this.failures.get(live.tableId);
    const failure = failed?.key === this.previewKey(live, plan) ? failed.failure : null;
    const preview = declared.length === 0 ? null : await this.preview(live, plan, 'referee');
    return {
      active: true,
      revision,
      round: live.view.encounter?.battle_round ?? null,
      declarers,
      declared,
      declarations,
      declared_by: declaredBy,
      ...(Object.keys(declaredFor).length === 0 ? {} : { declared_for: declaredFor }),
      refusals: preview?.refusals ?? [],
      projection: preview?.projection ?? null,
      preview_unavailable: preview?.failedAt != null,
      // A refusal says more than a failure, so it takes the failure's place.
      resolve_failed: (preview?.refusals ?? []).length === 0 ? failure : null,
      previous: this.previous(live),
    };
  }

  /**
   * Whether the round can resolve on its own: every declarer has declared, and bxapi's preview refuses none of
   * the declarations. When the preview failed, the server resolves anyway and leaves the judgement to bxapi, so
   * a table with `auto_resolve` on never waits for a resolve that nobody can start.
   */
  private async readyToResolve(live: LiveGame): Promise<boolean> {
    const state = await this.refereeState(live);
    return (
      state !== null &&
      state.declarers.length > 0 &&
      state.declared.length === state.declarers.length &&
      state.refusals.length === 0
    );
  }

  /**
   * Sends the declarations state to everyone at the table, each with their role's copy. The caller holds the table's
   * lock.
   *
   * @param tableId - The table ID.
   */
  async pushLocked(tableId: string): Promise<void> {
    const live = await this.game.current(tableId);
    const referee =
      live === null || !this.ctx.tables.isRefereed(tableId) ? null : await this.state(live, 'referee');
    const player = live === null ? null : await this.state(live, 'player');
    this.ctx.hub.send(tableId, ({ role }) => ({
      type: 'declarations',
      declarations: role === 'referee' ? referee : player,
    }));
  }

  /**
   * Clears declarations that no longer apply after an accepted command: all of them, and the previous round's,
   * when the battle ended, and those of earlier rounds otherwise. When the command ended a battle, keeps the
   * battle as it stood before the command, for {@link battleEnd}. The caller holds the table's lock.
   *
   * @param live - The game after the command.
   * @param before - The player view and the revision before the command.
   */
  afterAcceptedLocked(live: LiveGame, before?: { view: PlayerView; revision: number }): void {
    // A tactical battle that goes on is still a battle, so only a command that leaves both kinds ends one.
    if (before?.view.encounter?.in_battle === true && !inBattle(live) && !inTactical(live)) {
      this.ends.set(live.tableId, {
        sessionId: live.sessionId,
        end_revision: live.revision,
        revision: before.revision,
        encounter: before.view.encounter,
        party: before.view.party,
        companions: before.view.companions,
        marching_order: before.view.marching_order,
      });
    } else {
      // Any later command means the battle's end isn't the newest one any more, so nothing reads it again.
      this.ends.delete(live.tableId);
    }
    if (!inBattle(live)) {
      this.ctx.db.run('DELETE FROM declarations WHERE table_id = ?', live.tableId);
      this.ctx.db.run('DELETE FROM previous_declarations WHERE table_id = ?', live.tableId);
    } else {
      this.ctx.db.run(
        'DELETE FROM declarations WHERE table_id = ? AND (session_id <> ? OR round <> ?)',
        live.tableId,
        live.sessionId,
        roundOf(live),
      );
    }
    this.forgetPreviews(live.tableId);
    this.failures.delete(live.tableId);
  }

  private forgetPreviews(tableId: string): void {
    this.previews.player.delete(tableId);
    this.previews.referee.delete(tableId);
  }

  /**
   * Forgets the previews and the failure the server holds for a table that was deleted.
   *
   * @param tableId - The deleted table.
   */
  forgetTable(tableId: string): void {
    this.forgetPreviews(tableId);
    this.failures.delete(tableId);
    this.ends.delete(tableId);
  }

  /** How many tables' battle ends the server holds in memory. Tests read it. */
  get heldEnds(): number {
    return this.ends.size;
  }

  /**
   * The battle as it stood just before the command that ended it, while that command is still the game's newest,
   * or `null`. Every member reads it, because it is the player view that every member already read.
   *
   * @param live - The game.
   */
  battleEnd(live: LiveGame): BattleEnd | null {
    const end = this.ends.get(live.tableId);
    if (end === undefined || end.sessionId !== live.sessionId || end.end_revision !== live.revision)
      return null;
    const { sessionId: _session, ...body } = end;
    return body;
  }

  /**
   * Saves a declaration for one member. The declaration is stored even when the preview refuses it, because
   * whether it works can depend on the moves the others declare.
   *
   * @param tableId - The table ID.
   * @param user - The user in the member's seat, or a referee.
   * @param role - The user's role.
   * @param memberId - The member.
   * @param declaration - The declaration, parsed, so it holds only the fields bxapi defines.
   * @param round - The round the sender chose for, as `DeclarationsState.round` states it, if they said.
   * @param madeFor - The number of the game that the sender acted on, if they said.
   * @param requestId - The request ID, for bxapi's log.
   * @throws ApiError `revision_conflict` when another round is open.
   */
  async save(
    tableId: string,
    user: User,
    role: Role,
    memberId: string,
    declaration: DeclarationBody,
    round: number | undefined,
    madeFor: number | undefined,
    requestId: string,
  ): Promise<DeclarationsState> {
    this.ctx.away.ordered(tableId, user.id);
    return this.game.lockedOrder(tableId, user.id, madeFor, async () => {
      const live = await this.requireBattle(tableId);
      this.checkRound(live, round);
      const forUserId = this.checkMember(live, user, role, memberId);
      this.write(live, { ...declaration, character_id: memberId }, user.id, forUserId);
      return this.declaredLocked(live, user, role, requestId);
    });
  }

  /**
   * Declares `hold` in a game with no referee for each member whom the round waits for and whose player is away, or who
   * has no player. A member who can only flee, such as a retainer who deserts, retreats. It never declares for a member
   * whose player is here, however long the round has waited for them.
   *
   * @param tableId - The table ID.
   * @param user - Anyone in the game who is here.
   * @param round - The round the sender acted on, as `DeclarationsState.round` states it, if they said.
   * @param madeFor - The number of the game that the sender acted on, if they said.
   * @param requestId - The request ID, for bxapi's log.
   * @throws ApiError `not_found` at a refereed table, where a referee resolves the round early, and `revision_conflict`
   *   when another round is open.
   */
  async holdForAway(
    tableId: string,
    user: User,
    round: number | undefined,
    madeFor: number | undefined,
    requestId: string,
  ): Promise<DeclarationsState> {
    if (this.ctx.tables.isRefereed(tableId)) notFound('game', tableId);
    this.ctx.away.ordered(tableId, user.id);
    return this.game.lockedOrder(tableId, user.id, madeFor, async () => {
      const role = this.ctx.tables.requireMember(tableId, user);
      const live = await this.requireBattle(tableId);
      this.checkRound(live, round);
      // The preview of the stored declarations says which ones bxapi would refuse, and `waiting` reads it.
      const plan = this.plan(live);
      if (plan.length > 0) await this.preview(live, plan, 'referee');
      const absent = () => membersOfNobodyHere(this.ctx, live, this.waiting(live)?.waitsFor ?? []);
      const filled = [...absent().keys()];
      const held = (live.view.encounter?.declarers ?? []).flatMap((id): BattleDeclaration[] =>
        filled.includes(id)
          ? [{ character_id: id, action: 'hold' } as BattleDeclaration]
          : plan.filter((declaration) => declaration.character_id === id),
      );
      const declared = filled.length === 0 ? [] : await this.withRetreats(live, held, filled);
      // A player may have come back while bxapi answered.
      const still = absent();
      checkHere(this.ctx, tableId, user);
      for (const declaration of declared) {
        const playerId = still.get(declaration.character_id);
        if (playerId !== undefined) this.write(live, declaration, user.id, playerId);
      }
      return this.declaredLocked(live, user, role, requestId);
    });
  }

  /** Refuses a declaration for another round than the one that is open. */
  private checkRound(live: LiveGame, round: number | undefined): void {
    if (round === undefined || round === roundOf(live)) return;
    throw new ApiError('revision_conflict', 'The round resolved before the declaration arrived.', {
      revision: live.revision,
    });
  }

  /** Stores one member's declaration for the open round, with who made it and the player they stood in for. */
  private write(
    live: LiveGame,
    declaration: { character_id: string },
    userId: string,
    forUserId: string | null,
  ): void {
    this.ctx.db.run(
      `INSERT OR REPLACE INTO declarations
         (table_id, session_id, member_id, round, declaration_json, user_id, for_user_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      live.tableId,
      live.sessionId,
      declaration.character_id,
      roundOf(live),
      JSON.stringify(declaration),
      userId,
      forUserId,
      now(),
    );
  }

  /** Tells the table about new declarations, and resolves the round when they were the last. */
  private async declaredLocked(
    live: LiveGame,
    user: User,
    role: Role,
    requestId: string,
  ): Promise<DeclarationsState> {
    await this.pushLocked(live.tableId);
    if (this.ctx.tables.settings(live.tableId).auto_resolve && (await this.readyToResolve(live))) {
      await this.autoResolveLocked(live, user.id, requestId);
    }
    return this.stateOrInactive(await this.game.require(live.tableId), role);
  }

  /**
   * Clears one member's declaration.
   *
   * @param tableId - The table ID.
   * @param user - The user in the member's seat, or a referee.
   * @param role - The user's role.
   * @param memberId - The member.
   * @param madeFor - The number of the game that the sender acted on, if they said.
   */
  async clear(
    tableId: string,
    user: User,
    role: Role,
    memberId: string,
    madeFor: number | undefined,
  ): Promise<DeclarationsState> {
    this.ctx.away.ordered(tableId, user.id);
    return this.game.lockedOrder(tableId, user.id, madeFor, async () => {
      const live = await this.requireBattle(tableId);
      this.checkMember(live, user, role, memberId);
      this.ctx.db.run(
        'DELETE FROM declarations WHERE table_id = ? AND session_id = ? AND member_id = ?',
        tableId,
        live.sessionId,
        memberId,
      );
      await this.pushLocked(tableId);
      return this.stateOrInactive(live, role);
    });
  }

  /**
   * Asks bxapi to judge candidate declarations at each of their targets, and stores nothing. Each candidate is
   * judged in place of its member's stored declaration, beside everyone else's, so the composer can mark which
   * targets each choice reaches and the board can offer a one-click choice that the session would accept. Each
   * candidate is for a declarer in a seat the user holds, unless the user is a referee.
   *
   * A player's candidates are judged only at the targets the player view lists: the groups, the creatures in them,
   * and the party. The server drops any other target ID before it asks bxapi, so the answer has no entry for it,
   * and a player never learns anything about an ID the view doesn't show.
   *
   * @param tableId - The table ID.
   * @param user - The user asking.
   * @param role - The user's role.
   * @param candidates - The candidates, parsed.
   */
  async previewCandidates(
    tableId: string,
    user: User,
    role: Role,
    candidates: readonly PreviewCandidate[],
  ): Promise<PreviewCandidatesResult> {
    const live = await this.game.require(tableId);
    const none = (unavailable: boolean): PreviewCandidatesResult => ({
      revision: live.revision,
      judgements: candidates.map(() => null),
      unavailable,
    });
    // A client a push behind can ask just after the battle ends. Nothing is judged then.
    if (!inBattle(live)) return none(false);
    const declarers = live.view.encounter?.declarers ?? [];
    // A candidate for a member who can no longer act comes from a client a push behind. The server leaves it out,
    // rather than failing the request.
    const judged = candidates.flatMap((candidate, index) =>
      declarers.includes(candidate.member_id) ? [{ candidate, index }] : [],
    );
    for (const { candidate } of judged) this.checkMember(live, user, role, candidate.member_id);
    const shown = role === 'referee' ? null : shownTargets(live);
    const sent = judged.map(({ candidate }) => ({
      declaration: { ...candidate.declaration, character_id: candidate.member_id },
      target_field: candidate.target_field,
      target_ids: shown === null ? candidate.target_ids : candidate.target_ids.filter((id) => shown.has(id)),
    }));
    if (sent.length === 0) return none(false);
    const { declarations: stored } = this.stored(live);
    const declarations = declarers.flatMap((memberId) => stored[memberId] ?? []);
    let result: BattleRoundPreview;
    try {
      result = await this.previewRound(live, role, { declarations, candidates: sent });
    } catch (error) {
      // Without bxapi's answer the server can't vouch for any target, so the client offers every one unchecked.
      this.ctx.log.warn({ err: error, table: tableId }, 'could not preview the candidate declarations');
      return none(true);
    }
    const answers = result.candidates ?? [];
    if (answers.length !== sent.length) {
      this.ctx.log.warn(
        { table: tableId },
        'the battle round preview judged a different number of candidates',
      );
      return none(true);
    }
    const judgements: PreviewCandidatesResult['judgements'] = candidates.map(() => null);
    judged.forEach(({ index }, position) => {
      const answer = answers[position];
      const targets = sent[position]?.target_ids ?? [];
      if (answer === undefined) return;
      // Only the targets the server sent, so the answer names nothing the request didn't.
      const rejections: CandidateJudgement['rejections'] = {};
      const kinds: CandidateJudgement['attack_kinds'] = {};
      for (const id of targets) {
        rejections[id] = (answer.rejections[id] ?? []).map((r) => ({ code: r.code, params: r.params }));
        const kind = answer.attack_kinds[id];
        if (kind === 'melee' || kind === 'missile') kinds[id] = kind;
      }
      judgements[index] = { rejections, attack_kinds: kinds };
    });
    return { revision: live.revision, judgements, unavailable: false };
  }

  /**
   * Previews one declaration in the whole plan, in place of the member's own, and stores nothing. The web client
   * checks the one-click choice it is about to offer this way, because bxapi's candidate judgement reports only the
   * candidate's own rejections, so a choice it accepts can still push another member's saved close and attack out
   * of the front rank. Remove this when bxapi's judgement reports that (mmacy/osrlib-python#424).
   *
   * The declaration is accepted when the preview refuses neither it nor another member's saved declaration that the
   * preview of the stored plan accepts. When either preview fails, the server can't vouch for it.
   *
   * @param tableId - The table ID.
   * @param user - The user asking.
   * @param role - The user's role.
   * @param memberId - The declarer.
   * @param declaration - The declaration, parsed.
   */
  async checkDeclaration(
    tableId: string,
    user: User,
    role: Role,
    memberId: string,
    declaration: DeclarationBody,
  ): Promise<DeclarationCheck> {
    const live = await this.game.require(tableId);
    const answer = (
      accepted: boolean,
      unavailable = false,
      rejections: DeclarationCheck['rejections'] = [],
    ): DeclarationCheck => ({
      revision: live.revision,
      accepted,
      unavailable,
      rejections,
    });
    const declarers = live.view.encounter?.declarers ?? [];
    // A client a push behind can ask after the battle ends or after the member falls. Nothing is accepted then.
    if (!inBattle(live) || !declarers.includes(memberId)) return answer(false);
    this.checkMember(live, user, role, memberId);
    const { declarations: stored } = this.stored(live);
    const saved = declarers.flatMap((id) => stored[id] ?? []);
    const declarations = declarers.flatMap((id) =>
      id === memberId ? [{ ...declaration, character_id: memberId }] : (stored[id] ?? []),
    );
    let result: BattleRoundPreview;
    try {
      // The players' preview refuses every declaration of a referee's companion, and this compares the whole plan before
      // and after. The answer names only the member's own rejections, and the member is one the user gives orders.
      result = await this.previewRound(live, 'referee', { declarations });
    } catch (error) {
      this.ctx.log.warn({ err: error, table: tableId }, 'could not preview a declaration in the plan');
      return answer(false, true);
    }
    // The member's own rejections are what saving the declaration would show the whole table.
    const own = (result.rejections[memberId] ?? []).map((r) => ({ code: r.code, params: r.params }));
    if (own.length > 0) return answer(false, false, own);
    // The plan as stored, so a refusal another member already has doesn't count. That preview is cached for each
    // revision and plan.
    const before = saved.length === 0 ? null : await this.preview(live, saved, 'referee');
    if (before?.failedAt != null) return answer(false, true);
    const known = new Set((before?.refusals ?? []).map(refusalKey));
    const breaks = previewRefusals(result.rejections, declarers).some(
      (refusal) => refusal.member_id !== memberId && !known.has(refusalKey(refusal)),
    );
    return answer(!breaks);
  }

  /**
   * Resolves the round on request.
   *
   * @param tableId - The table ID.
   * @param user - The caller or a referee.
   * @param role - The user's role.
   * @param fillWithHold - Referee only: declare `hold` for each member who hasn't declared.
   * @param madeFor - The number of the game that the sender acted on, if they said.
   * @param requestId - The request ID, for bxapi's log.
   */
  async resolve(
    tableId: string,
    user: User,
    role: Role,
    fillWithHold: boolean,
    madeFor: number | undefined,
    requestId: string,
  ): Promise<ResolveRoundResult> {
    if (fillWithHold && role !== 'referee') {
      throw new ApiError(
        'referee_required',
        this.ctx.tables.words(
          tableId,
          'Only a referee can resolve a round before everyone has declared.',
          'The round resolves when every character who can act has declared.',
        ),
      );
    }
    this.ctx.away.ordered(tableId, user.id);
    return this.game.lockedOrder(tableId, user.id, madeFor, async () => {
      const live = await this.requireBattle(tableId);
      checkMayActForParty(this.ctx, live, user, role);
      const accepted = await this.resolveLocked(live, user.id, fillWithHold, requestId);
      const after = await this.game.require(tableId);
      return {
        accepted,
        declarations: await this.stateOrInactive(after, role),
        game: await this.game.project(after, role),
      };
    });
  }

  /**
   * Resolves the round automatically after `auto_resolve` was turned on, when every declarer has declared and
   * the preview refuses nothing.
   *
   * @param tableId - The table ID.
   * @param user - The referee who changed the setting.
   */
  async maybeAutoResolve(tableId: string, user: User): Promise<void> {
    await this.game.locked(tableId, async () => {
      const live = await this.game.current(tableId);
      if (live === null) return;
      if (await this.readyToResolve(live)) await this.autoResolveLocked(live, user.id, 'auto-resolve');
    });
  }

  /**
   * Resolves the round without anyone asking for it. A failure doesn't fail the request that led here, because the
   * declaration or the setting it saved stays: the declarations state tells the table instead (`resolve_failed`). The
   * caller holds the table's lock.
   */
  private async autoResolveLocked(live: LiveGame, userId: string, requestId: string): Promise<void> {
    // The declarations as bxapi gets them. A resolution that failed after it changed the game has a new revision.
    const key = this.previewKey(live, this.plan(live));
    try {
      await this.resolveLocked(live, userId, false, requestId);
    } catch (error) {
      this.ctx.log.warn({ err: error, table: live.tableId }, 'could not resolve the round automatically');
      this.failures.set(live.tableId, { key, failure: failureOf(error) });
      await this.pushLocked(live.tableId);
    }
  }

  /**
   * Sends `resolve_battle_round` with one declaration per declarer. The caller holds the table's lock.
   *
   * `fillWithHold` declares `hold` only for the members who haven't declared, or a retreat for one whose hold bxapi
   * refuses, such as a retainer who deserts. A companion whom the referee controls holds too. It never replaces a stored
   * declaration, even one the preview refuses, because the player chose it and can still change it. So a round
   * with a refused declaration is refused until its member declares again or a referee declares for them.
   *
   * @returns Whether bxapi accepted the round.
   */
  private async resolveLocked(
    live: LiveGame,
    userId: string,
    fillWithHold: boolean,
    requestId: string,
  ): Promise<boolean> {
    if (!inBattle(live)) throw new ApiError('not_in_battle', "The party isn't in a battle.");
    const declarers = live.view.encounter?.declarers ?? [];
    const { declarations: stored, declaredBy, declaredFor } = this.stored(live);
    const missing = declarers.filter((memberId) => stored[memberId] === undefined);
    if (missing.length > 0 && !fillWithHold) {
      throw new ApiError('declarations_incomplete', "Some party members haven't declared an action yet.", {
        missing,
      });
    }
    const held = declarers.map(
      (memberId): BattleDeclaration =>
        stored[memberId] ?? ({ character_id: memberId, action: 'hold' } as BattleDeclaration),
    );
    const declarations = missing.length === 0 ? held : await this.withRetreats(live, held, missing);
    const command = { command_type: RESOLVE_ROUND, declarations };
    const outcome = await this.game.executeLocked(live, command, requestId, userId);
    if (outcome.accepted) {
      // Before the game moves on, so the round is the one that resolved. The battle's end clears them again.
      this.keepPrevious(live, declarations);
      await this.game.afterAcceptedLocked(live, outcome, {
        userId,
        commandType: RESOLVE_ROUND,
        class: 'battle',
        stoodIn: Object.entries(declaredFor).map(([member_id, for_user_id]): StoodIn => ({
          member_id,
          user_id: declaredBy[member_id] ?? userId,
          for_user_id,
        })),
      });
      return true;
    }
    if (outcome.view !== undefined) live.view = outcome.view;
    // The preview of the same declarations gives the same rejections, so the state shows these until a member
    // declares again. They take the place of the stored declarations' preview.
    const declared = declarers.flatMap((memberId) => stored[memberId] ?? []);
    const previous = this.previews.referee.get(live.tableId);
    const key = this.previewKey(live, declared);
    this.previews.referee.set(live.tableId, {
      key,
      refusals: attributeRefusals(outcome.rejections, declarers),
      projection: previous?.key === key ? previous.projection : null,
      failedAt: null,
    });
    await this.pushLocked(live.tableId);
    return false;
  }

  /**
   * Declares a retreat for each member the server filled in whose `hold` bxapi would refuse. A member who flees, such
   * as a retainer who deserts, can only retreat, and holds only when they can't move, so the preview of the holds says
   * which it is. When the preview fails, the holds stay and bxapi judges the round.
   *
   * @param live - The game.
   * @param held - One declaration for each declarer, with the holds filled in.
   * @param filled - The members the server filled in.
   */
  private async withRetreats(
    live: LiveGame,
    held: readonly BattleDeclaration[],
    filled: readonly string[],
  ): Promise<BattleDeclaration[]> {
    let rejections: BattleRoundPreview['rejections'];
    try {
      ({ rejections } = await this.previewRound(live, 'referee', { declarations: held }));
    } catch (error) {
      this.ctx.log.warn({ err: error, table: live.tableId }, 'could not preview the holds of a round');
      return [...held];
    }
    return held.map((declaration) => {
      const memberId = declaration.character_id;
      if (!filled.includes(memberId) || (rejections[memberId] ?? []).length === 0) return declaration;
      return { character_id: memberId, action: 'move', move: 'retreat' } as BattleDeclaration;
    });
  }

  private async requireBattle(tableId: string): Promise<LiveGame> {
    const live = await this.game.require(tableId);
    if (!inBattle(live)) throw new ApiError('not_in_battle', "The party isn't in a battle.");
    return live;
  }

  private checkMember(live: LiveGame, user: User, role: Role, memberId: string): string | null {
    const declarers = live.view.encounter?.declarers ?? [];
    if (!declarers.includes(memberId)) {
      throw new ApiError('not_a_declarer', "That party member can't declare an action this round.");
    }
    return checkMayOrder(this.ctx, live, user, role, memberId, 'declare');
  }

  private async stateOrInactive(live: LiveGame, role: Role): Promise<DeclarationsState> {
    return (
      (await this.state(live, role)) ?? {
        active: false,
        revision: live.revision,
        round: null,
        declarers: [],
        declared: [],
        declarations: {},
        declared_by: {},
        refusals: [],
        projection: null,
        preview_unavailable: false,
        resolve_failed: null,
        previous: {},
      }
    );
  }
}

/**
 * Registers the declaration routes under `/api/tables/{table_id}/game/declarations`.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerBattleRoutes(app: FastifyInstance, ctx: Context): void {
  const battle = ctx.game.battle;

  app.get('/api/tables/:tableId/game/declarations', async (request, reply) => {
    const { tableId } = TableParams.parse(request.params);
    const role = ctx.tables.requireMember(tableId, ctx.auth.user(request));
    // Under the table's lock, so a command that is accepting doesn't change the game while the state loads.
    const state = await ctx.game.locked(tableId, async () =>
      battle.state(await ctx.game.require(tableId), role),
    );
    return reply.type('application/json').send(JSON.stringify(state));
  });

  app.get('/api/tables/:tableId/game/battle-end', async (request, reply) => {
    const { tableId } = TableParams.parse(request.params);
    ctx.tables.requireMember(tableId, ctx.auth.user(request));
    const live = await ctx.game.require(tableId);
    return reply.type('application/json').send(JSON.stringify(battle.battleEnd(live)));
  });

  app.put('/api/tables/:tableId/game/declarations/:memberId', async (request) => {
    const { tableId, memberId } = DeclarationParams.parse(request.params);
    const user = ctx.auth.user(request);
    const role = ctx.tables.requireMember(tableId, user);
    const body = parseBody(SaveDeclarationRequest, request);
    if (body.declaration.character_id !== undefined && body.declaration.character_id !== memberId) {
      throw new ApiError(
        'validation_error',
        'The declaration character does not match the requested party member.',
        {
          errors: [{ path: ['declaration', 'character_id'], message: 'Must match the member in the path.' }],
        },
      );
    }
    return battle.save(
      tableId,
      user,
      role,
      memberId,
      body.declaration,
      body.round,
      body.game_number,
      request.id,
    );
  });

  app.delete('/api/tables/:tableId/game/declarations/:memberId', async (request) => {
    const { tableId, memberId } = DeclarationParams.parse(request.params);
    const user = ctx.auth.user(request);
    const role = ctx.tables.requireMember(tableId, user);
    return battle.clear(tableId, user, role, memberId, parseQuery(OrderQuery, request).game_number);
  });

  app.post('/api/tables/:tableId/game/declarations/preview', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    const role = ctx.tables.requireMember(tableId, user);
    const body = parseBody(PreviewCandidatesRequest, request);
    return battle.previewCandidates(tableId, user, role, body.candidates);
  });

  app.post('/api/tables/:tableId/game/declarations/check', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    const role = ctx.tables.requireMember(tableId, user);
    const body = parseBody(CheckDeclarationRequest, request);
    return battle.checkDeclaration(tableId, user, role, body.member_id, body.declaration);
  });

  app.post('/api/tables/:tableId/game/declarations/hold-for-away', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    ctx.tables.requireMember(tableId, user);
    const body = parseBody(HoldForAwayRequest, request);
    return battle.holdForAway(tableId, user, body.round, body.game_number, request.id);
  });

  app.post('/api/tables/:tableId/game/declarations/resolve', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    const role = ctx.tables.requireMember(tableId, user);
    const body = parseBody(ResolveRoundRequest, request);
    return battle.resolve(tableId, user, role, body.fill_with_hold === true, body.game_number, request.id);
  });
}
