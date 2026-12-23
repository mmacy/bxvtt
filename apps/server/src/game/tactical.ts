import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  CommandOutcome,
  CommandPreview,
  PlayerView,
  Rejection,
  TacticalAreaPreview,
  TacticalDeclaration,
  TacticalDeclarationPreview,
  TacticalTurnPreview,
} from '@bxvtt/shared/bxapi';
import type {
  DeclarationRefusal,
  GameEvent,
  OpenTacticalRoundResult,
  RefereeState,
  Role,
  StoodIn,
  TacticalAreaResult,
  TacticalState,
  User,
} from '@bxvtt/shared/protocol';
import {
  OpenTacticalRoundRequest,
  OrderQuery,
  SaveTacticalDeclarationRequest,
  TacticalActionBody,
  TacticalDeclarationBody,
  marchingMembers,
  orderedBy,
} from '@bxvtt/shared/protocol';
import { confusedTurns } from '@bxvtt/shared/text';
import type { Context } from '../context';
import { json, str, strOrNull } from '../db';
import { ApiError, parseBody, parseQuery } from '../errors';
import { now } from '../ids';
import { OPEN_TACTICAL_ROUND } from './classify';
import type { PreviewVisibility } from './companions';
import { hiddenCompanions, playerRefusals, withoutHidden } from './companions';
import { checkMayActForParty, checkMayOrder } from './authority';
import { attributeRefusals } from './refusals';
import { readSeats } from './seats';
import type { GameService, LiveGame } from './service';

/** The path parameters of a declaration route. */
const DeclarationParams = z.object({ tableId: z.string(), memberId: z.string() });
/** The path parameters of a table route. */
const TableParams = z.object({ tableId: z.string() });

/** The condition of a member under the *confusion* spell. */
const CONFUSED = 'confused';
const ONLY_CONFUSED: ReadonlySet<string> = new Set([CONFUSED]);
const DEAD = 'dead';
/**
 * The conditions of a combatant whom the player view shows with `able: false`. The view says so before and after a
 * command. The events in between only name the conditions.
 */
const CANT_ACT: ReadonlySet<string> = new Set([DEAD, 'paralysed', 'petrified', 'asleep']);
/** How long the server waits before it asks bxapi again for a preview that failed. */
const PREVIEW_RETRY_MS = 5000;
/** The most area previews the server keeps for one table at one revision. */
const MAX_AREAS = 200;

/** The tactical view of a game, or `null` when it isn't in a tactical battle. */
function tacticalOf(live: LiveGame): NonNullable<NonNullable<PlayerView['encounter']>['tactical']> | null {
  return live.mode === 'tactical' ? (live.view.encounter?.tactical ?? null) : null;
}

/**
 * Whether a game is in a tactical battle: the session's mode is `tactical` and the player view has the battlefield.
 *
 * @param live - The game.
 */
export function inTactical(live: LiveGame): boolean {
  return tacticalOf(live) !== null;
}

/**
 * Whether a stored declaration holds nothing to send: it has no field but the member. Its owner decided to
 * declare nothing, so the server counts it as stored and leaves it out of the round it opens.
 *
 * @param declaration - The declaration.
 */
export function isEmptyDeclaration(declaration: TacticalDeclarationBody): boolean {
  return (
    declaration.move == null &&
    declaration.weapon_id == null &&
    declaration.spell_id == null &&
    declaration.item_id == null &&
    declaration.gaze_defense == null &&
    declaration.reversed !== true
  );
}

/**
 * The confused members whose turns the session plays in the open round: those whose saving throw against the confusion
 * is settled and didn't give them free will. bxapi's player view leaves them out of `acting`, and only the referee
 * view's round says why. The players see each saving throw and who is confused, so the list tells them nothing new.
 * A member who can't act, such as one who died or fell asleep this round, has no turn to play and isn't in it.
 *
 * @param view - The player view.
 * @param referee - The referee state at the same revision.
 */
export function membersSessionPlays(view: PlayerView, referee: Pick<RefereeState, 'battle'>): string[] {
  const round = referee.battle?.grid?.round;
  if (round == null) return [];
  const able = new Set(
    (view.encounter?.tactical?.combatants ?? []).filter((entry) => entry.able).map((entry) => entry.id),
  );
  return marchingMembers(view)
    .map((entry) => entry.member ?? entry.companion)
    .filter(
      (member) =>
        able.has(member.id) &&
        member.conditions.includes(CONFUSED) &&
        round.confusion_checked.includes(member.id) &&
        !round.free_will.includes(member.id),
    )
    .map((member) => member.id);
}

/**
 * Whether a member had one of the conditions when the event at `index` happened: the condition they had before the
 * command, changed by each event up to there. An effect that ends takes its condition away only when no other effect
 * gives it. The events don't say which, so a member who still has the condition after the command, and didn't gain it
 * again, kept it.
 */
function hadCondition(
  id: string,
  conditions: ReadonlySet<string>,
  index: number,
  events: readonly GameEvent[],
  before: PlayerView,
  after: PlayerView,
): boolean {
  const inView = (view: PlayerView) =>
    [...view.party, ...view.companions].find((member) => member.id === id)?.conditions ?? [];
  const kept = new Set(inView(after));
  const had = new Set(inView(before).filter((condition) => conditions.has(condition)));
  const gains = (event: GameEvent, condition: string) =>
    event.event_type === 'condition_gained' && event.target_id === id && event.condition === condition;
  events.slice(0, index).forEach((event, position) => {
    if (event.event_type === 'death' && event.target_id === id && conditions.has(DEAD)) had.add(DEAD);
    if (event.event_type === 'condition_gained' && event.target_id === id && conditions.has(event.condition))
      had.add(event.condition);
    if (event.event_type === 'condition_removed' && event.target_id === id) {
      const { condition } = event;
      const regained = events.slice(position + 1).some((later) => gains(later, condition));
      if (regained || !kept.has(condition)) had.delete(condition);
    }
  });
  return had.size > 0;
}

/**
 * The confused members whose turns the session played in one command. Such a turn always ends in these events, for a
 * member whom the command doesn't name, who is confused and able to act as the turn begins, and whom the round's
 * saving throw didn't free. Other turns end there too, and none of them meets all of that:
 *
 * - `end_tactical_turn` ends the turns of the whole party. A member whose turn it ends isn't confused then, or made
 *   the saving throw. A monster that acts later in the same command can still confuse them.
 * - The round ends the turn of a member who had started it and then died, fell asleep, or can't act for another
 *   reason. That member had no turn to play.
 *
 * A turn that starts and ends in one command is the named member's own, or one the session plays.
 *
 * @param command - The command's events and the party member it names.
 * @param before - The player view before the command, and the referee state then, or `null` when the server didn't
 *   have it.
 * @param after - The player view after the command.
 */
export function confusedTurnsPlayed(
  command: { events: readonly GameEvent[]; actorId: string | null },
  before: { view: PlayerView; referee: Pick<RefereeState, 'battle'> | null },
  after: PlayerView,
): string[] {
  const { events, actorId } = command;
  const members = new Set(
    [before.view, after].flatMap((view) => [...view.party, ...view.companions].map((member) => member.id)),
  );
  const started = new Set(
    events.flatMap((event) =>
      event.event_type === 'tactical_turn' && event.code === 'tactical.turn.started'
        ? [event.combatant_id]
        : [],
    ),
  );
  const round = before.referee?.battle?.grid?.round;
  return events.flatMap((event) => {
    if (event.event_type !== 'tactical_turn' || event.code !== 'tactical.turn.ended') return [];
    const id = event.combatant_id;
    if (id === actorId || !members.has(id)) return [];
    if (!started.has(id) && (round == null || round.free_will.includes(id))) return [];
    const [turn] = confusedTurns(events, [id]);
    if (turn === undefined) return [];
    const had = (conditions: ReadonlySet<string>) =>
      hadCondition(id, conditions, turn.at, events, before.view, after);
    return had(ONLY_CONFUSED) && !had(CANT_ACT) ? [id] : [];
  });
}

/** A preview the server holds for one table, with the revision and declarations it judged. */
interface Slot<T> {
  key: string;
  /** The answer, or `null` when the preview failed. */
  value: T | null;
  /** When the preview failed, in milliseconds since the epoch, or `null` when it succeeded. */
  failedAt: number | null;
}

/** What the server stores for one member: the declaration and who stored it. */
interface Stored {
  declarations: Record<string, TacticalDeclaration>;
  declaredBy: Record<string, string>;
  /** The player that `declaredBy` stood in for. */
  declaredFor: Record<string, string>;
}

/**
 * Coordination of a tactical battle at a shared table. Between rounds each player stores what their members
 * declare, and the server asks bxapi what each member may declare and whether it would accept the stored
 * declarations. Opening the round is a party command: the server sends `declare_tactical_round` with the stored
 * declarations. During a round the server asks bxapi what each acting member may do, so every browser offers
 * only what the session accepts. The server applies no rule. It stores, filters, and forwards.
 */
export class TacticalService {
  /** What each member may declare and do, by table and by whom bxapi answered for. See {@link audience}. */
  private readonly options = new Map<string, Slot<TacticalDeclarationPreview>>();
  private readonly turns = new Map<string, Slot<Record<string, TacticalTurnPreview>>>();
  private readonly refusals = new Map<string, Slot<DeclarationRefusal[]>>();
  private readonly areas = new Map<string, { key: string; answers: Map<string, TacticalAreaResult> }>();
  private readonly retries = new Map<string, NodeJS.Timeout>();
  /** The tables whose members were last sent a tactical state, so a table that never fights on a grid hears nothing. */
  private readonly sent = new Set<string>();

  /**
   * @param ctx - The server's services.
   * @param game - The game service.
   */
  constructor(
    private readonly ctx: Context,
    private readonly game: GameService,
  ) {}

  private path(live: LiveGame): string {
    return `/v1/sessions/${encodeURIComponent(live.sessionId)}`;
  }

  /**
   * Reads a preview from bxapi once for each key, and again after {@link PREVIEW_RETRY_MS} when it failed.
   *
   * @returns The answer, or `null` when bxapi couldn't give one.
   */
  private async memo<T>(
    slots: Map<string, Slot<T>>,
    slot: string,
    key: string,
    what: string,
    load: () => Promise<T>,
  ): Promise<T | null> {
    const cached = slots.get(slot);
    if (
      cached !== undefined &&
      cached.key === key &&
      (cached.failedAt === null || Date.now() - cached.failedAt < PREVIEW_RETRY_MS)
    ) {
      return cached.value;
    }
    try {
      const value = await load();
      slots.set(slot, { key, value, failedAt: null });
      return value;
    } catch (error) {
      this.ctx.log.warn({ err: error, table: slot }, `could not preview ${what}`);
      slots.set(slot, { key, value: null, failedAt: Date.now() });
      return null;
    }
  }

  /**
   * Whom to ask bxapi's previews for. The answers differ only about a companion whom the referee controls, so without
   * one everybody reads the referee's answer, and the server asks once.
   */
  private audience(live: LiveGame, role: Role): PreviewVisibility {
    return role === 'player' && hiddenCompanions(live.view).size > 0 ? 'player' : 'referee';
  }

  /** What each member may declare for the next round, from bxapi, once for each revision and audience. */
  private declarable(
    live: LiveGame,
    visibility: PreviewVisibility,
  ): Promise<TacticalDeclarationPreview | null> {
    return this.memo(
      this.options,
      `${live.tableId}#${visibility}`,
      `${live.sessionId}#${live.revision}`,
      'what the party may declare',
      () =>
        this.ctx.bxapi.get<TacticalDeclarationPreview>(`${this.path(live)}/tactical-round/preview`, {
          visibility,
        }),
    );
  }

  /** What each member in `acting` may do now, from bxapi, once for each revision and audience. */
  private actions(
    live: LiveGame,
    acting: readonly string[],
    visibility: PreviewVisibility,
  ): Promise<Record<string, TacticalTurnPreview> | null> {
    return this.memo(
      this.turns,
      `${live.tableId}#${visibility}`,
      `${live.sessionId}#${live.revision}`,
      "the acting members' turns",
      async () => {
        const previews = await Promise.all(
          acting.map((memberId) =>
            this.ctx.bxapi.get<TacticalTurnPreview>(
              `${this.path(live)}/tactical-turns/${encodeURIComponent(memberId)}/preview`,
              { visibility },
            ),
          ),
        );
        return Object.fromEntries(acting.map((memberId, index) => [memberId, previews[index]]));
      },
    ) as Promise<Record<string, TacticalTurnPreview> | null>;
  }

  /** Why bxapi would refuse a round opened with these declarations, once for each revision and set of declarations. */
  private refuse(live: LiveGame, send: readonly TacticalDeclaration[]): Promise<DeclarationRefusal[] | null> {
    return this.memo(
      this.refusals,
      live.tableId,
      `${live.sessionId}#${live.revision}#${JSON.stringify(send)}`,
      'the stored declarations',
      async () => {
        const result = await this.ctx.bxapi.post<CommandPreview>(`${this.path(live)}/commands/preview`, {
          command_type: OPEN_TACTICAL_ROUND,
          declarations: send,
        });
        return attributeRefusals(
          result.rejections,
          send.map((declaration) => declaration.character_id),
        );
      },
    );
  }

  /**
   * The members whose turns the session plays in the open round. It reads the referee state only while someone in the
   * party is confused, so a battle without confusion asks bxapi nothing more.
   *
   * @param live - The game.
   */
  async sessionPlays(live: LiveGame): Promise<string[]> {
    if (tacticalOf(live)?.round_open !== true) return [];
    const confused = [...live.view.party, ...live.view.companions].some((member) =>
      member.conditions.includes(CONFUSED),
    );
    return confused ? membersSessionPlays(live.view, await this.game.refereeFor(live)) : [];
  }

  /** The members on the field who can act, which are the ones who may declare. */
  private partyOnField(live: LiveGame): string[] {
    return (tacticalOf(live)?.combatants ?? [])
      .filter((combatant) => combatant.side === 'party' && combatant.able)
      .map((combatant) => combatant.id);
  }

  /** The declarations of one kind for the round now, by member, in the order of the members on the field. */
  private read(live: LiveGame, kind: 'stored' | 'sent'): Stored {
    const round = tacticalOf(live)?.round ?? 0;
    const rows = this.ctx.db.all(
      'SELECT * FROM tactical_declarations WHERE table_id = ? AND session_id = ? AND kind = ? AND round = ?',
      live.tableId,
      live.sessionId,
      kind,
      round,
    );
    const declarations: Record<string, TacticalDeclaration> = {};
    const declaredBy: Record<string, string> = {};
    const declaredFor: Record<string, string> = {};
    const byMember = new Map(rows.map((row) => [str(row, 'member_id'), row]));
    for (const memberId of this.partyOnField(live)) {
      const row = byMember.get(memberId);
      if (row === undefined) continue;
      // Every member reads these, so a row keeps only the fields bxapi defines, whatever was written to it.
      const parsed = TacticalDeclarationBody.safeParse(json<unknown>(row, 'declaration_json'));
      if (!parsed.success) continue;
      declarations[memberId] = { ...parsed.data, character_id: memberId } as TacticalDeclaration;
      declaredBy[memberId] = str(row, 'user_id');
      const forUserId = strOrNull(row, 'for_user_id');
      if (forUserId !== null) declaredFor[memberId] = forUserId;
    }
    return { declarations, declaredBy, declaredFor };
  }

  /** The declarations the server sends for a set of stored ones: those that declare something. */
  private outgoing(stored: Stored): TacticalDeclaration[] {
    return Object.values(stored.declarations).filter((declaration) => !isEmptyDeclaration(declaration));
  }

  /**
   * Builds the tactical state of a game for one role, or `null` outside a tactical battle. Every member reads the same
   * state, apart from the choices and the declaration of a companion whose sheet the players don't see.
   *
   * @param live - The game.
   * @param role - The reader's role.
   */
  async state(live: LiveGame, role: Role): Promise<TacticalState | null> {
    const tactical = tacticalOf(live);
    if (tactical === null) return null;
    // The revision this state describes, read before anything waits. The caller holds the table's lock, so the game
    // doesn't change while the previews load.
    const revision = live.revision;
    this.sent.add(live.tableId);
    const open = tactical.round_open;
    const visibility = this.audience(live, role);
    const hidden = visibility === 'player' ? hiddenCompanions(live.view) : new Set<string>();
    let unavailable = false;
    let options: TacticalDeclarationPreview | null = null;
    let refusals: DeclarationRefusal[] = [];
    let turns: Record<string, TacticalTurnPreview> = {};
    let stored: Stored = { declarations: {}, declaredBy: {}, declaredFor: {} };
    let previous: Record<string, TacticalDeclaration> = {};
    let sessionPlays: string[] = [];
    if (open) {
      const answer = await this.actions(live, tactical.acting, visibility);
      if (answer === null) unavailable = true;
      else turns = answer;
      try {
        sessionPlays = await this.sessionPlays(live);
      } catch (error) {
        this.ctx.log.warn(
          { err: error, table: live.tableId },
          'could not read whose turns the session plays',
        );
        unavailable = true;
      }
    } else {
      stored = this.read(live, 'stored');
      previous = this.read(live, 'sent').declarations;
      options = await this.declarable(live, visibility);
      const answer = await this.refuse(live, this.outgoing(stored));
      if (options === null || answer === null) unavailable = true;
      if (answer !== null) refusals = playerRefusals(answer, hidden);
    }
    if (unavailable) this.retryLater(live.tableId);
    return {
      active: true,
      revision,
      round: tactical.round,
      round_open: open,
      options,
      // Everyone hears that the referee has declared for a companion, and only a referee hears what.
      declared: Object.keys(stored.declarations),
      declarations: withoutHidden(stored.declarations, hidden),
      declared_by: withoutHidden(stored.declaredBy, hidden),
      ...(Object.keys(stored.declaredFor).length === 0
        ? {}
        : { declared_for: withoutHidden(stored.declaredFor, hidden) }),
      refusals,
      previous: withoutHidden(previous, hidden),
      turns,
      session_plays: sessionPlays,
      unavailable,
    };
  }

  /** The state of a game that has just left a tactical battle, for a response that must have one. */
  private inactive(live: LiveGame): TacticalState {
    return {
      active: false,
      revision: live.revision,
      round: null,
      round_open: false,
      options: null,
      declared: [],
      declarations: {},
      declared_by: {},
      refusals: [],
      previous: {},
      turns: {},
      session_plays: [],
      unavailable: false,
    };
  }

  private async stateOrInactive(live: LiveGame, role: Role): Promise<TacticalState> {
    return (await this.state(live, role)) ?? this.inactive(live);
  }

  /** Builds the state again after {@link PREVIEW_RETRY_MS}, once, when a preview failed. */
  private retryLater(tableId: string): void {
    if (this.retries.has(tableId)) return;
    const timer = setTimeout(() => {
      this.retries.delete(tableId);
      void this.game
        .locked(tableId, () => this.pushLocked(tableId))
        .catch((error: unknown) => {
          this.ctx.log.warn({ err: error, table: tableId }, 'could not send the tactical state again');
        });
    }, PREVIEW_RETRY_MS + 50);
    timer.unref();
    this.retries.set(tableId, timer);
  }

  /**
   * Sends the tactical state to everyone at the table, each with their role's copy, after the game state of the same
   * revision. A table that
   * isn't in a tactical battle, and wasn't just now, hears nothing. The caller holds the table's lock.
   *
   * @param tableId - The table ID.
   */
  async pushLocked(tableId: string): Promise<void> {
    const live = await this.game.current(tableId);
    const player = live === null ? null : await this.state(live, 'player');
    // `state` records that a member was sent a tactical state, here and in a snapshot, so a restart can't lose the
    // `null` that ends the battle.
    if (player === null && !this.sent.delete(tableId)) return;
    const referee =
      live !== null && this.ctx.hub.hasReferee(tableId) ? await this.state(live, 'referee') : null;
    this.ctx.hub.send(tableId, ({ role }) => ({
      type: 'tactical',
      tactical: role === 'referee' ? referee : player,
    }));
  }

  /**
   * Forgets what the server holds for a table that was deleted.
   *
   * @param tableId - The table ID.
   */
  forgetTable(tableId: string): void {
    this.forgetPreviews(tableId);
    this.sent.delete(tableId);
    const timer = this.retries.get(tableId);
    if (timer !== undefined) clearTimeout(timer);
    this.retries.delete(tableId);
  }

  private forgetPreviews(tableId: string): void {
    for (const visibility of ['player', 'referee'] satisfies PreviewVisibility[]) {
      this.options.delete(`${tableId}#${visibility}`);
      this.turns.delete(`${tableId}#${visibility}`);
    }
    this.refusals.delete(tableId);
    this.areas.delete(tableId);
  }

  /**
   * Cleans up after an accepted command, and begins a declare step when one begins. Rows from another round or
   * session go, and every row goes when the battle is over. When the battle starts, or a round ends and the battle
   * goes on, a member with nothing stored gets a declaration of only a slow weapon in two cases, judged only by the
   * lists of bxapi's new preview of what each member may declare: the member declared that slow weapon in the round
   * just played and the preview still lists it in the member's `slow_weapons`, or the preview lists exactly one
   * weapon for the member and it is in `slow_weapons`. The caller holds the table's lock.
   *
   * @param live - The game after the command.
   * @param before - The player view before the command.
   * @param userId - The sender, who owns a carried declaration for a member whom no player orders.
   */
  async afterAcceptedLocked(live: LiveGame, before: PlayerView, userId: string | null): Promise<void> {
    this.forgetPreviews(live.tableId);
    const tactical = tacticalOf(live);
    if (tactical === null) {
      this.ctx.db.run('DELETE FROM tactical_declarations WHERE table_id = ?', live.tableId);
      return;
    }
    this.ctx.db.run(
      'DELETE FROM tactical_declarations WHERE table_id = ? AND (session_id <> ? OR round <> ?)',
      live.tableId,
      live.sessionId,
      tactical.round,
    );
    const previous = before.mode === 'tactical' ? before.encounter?.tactical : null;
    // A declare step begins when the battle starts or when a round ends. One command opens and ends a round in which the
    // session plays every turn, such as when the whole party is confused, so the round number tells that round's end
    // from a command between rounds.
    const betweenRounds = previous?.round_open === false && previous.round === tactical.round;
    if (tactical.round_open || betweenRounds) return;
    await this.carryOverLocked(live, userId);
  }

  /** Stores the slow weapons that carry into the new declare step. The caller holds the table's lock. */
  private async carryOverLocked(live: LiveGame, userId: string | null): Promise<void> {
    const options = await this.declarable(live, 'referee');
    if (options === null) return;
    const stored = this.read(live, 'stored').declarations;
    const played = this.read(live, 'sent').declarations;
    const seats = readSeats(this.ctx.db, live.tableId, live.sessionId);
    for (const member of options.members) {
      const memberId = member.character_id;
      if (stored[memberId] !== undefined) continue;
      const used = played[memberId]?.weapon_id;
      const [only, ...others] = member.weapons;
      const carried =
        typeof used === 'string' && member.slow_weapons.includes(used)
          ? used
          : only !== undefined && others.length === 0 && member.slow_weapons.includes(only)
            ? only
            : null;
      const owner = orderedBy(live.view, seats, memberId) ?? userId;
      if (carried === null || owner === null) continue;
      this.write(live, 'stored', memberId, { character_id: memberId, weapon_id: carried }, owner);
    }
  }

  private write(
    live: LiveGame,
    kind: 'stored' | 'sent',
    memberId: string,
    declaration: TacticalDeclarationBody,
    userId: string,
    forUserId: string | null = null,
  ): void {
    this.ctx.db.run(
      `INSERT OR REPLACE INTO tactical_declarations
         (table_id, session_id, member_id, kind, round, declaration_json, user_id, for_user_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      live.tableId,
      live.sessionId,
      memberId,
      kind,
      tacticalOf(live)?.round ?? 0,
      JSON.stringify(declaration),
      userId,
      forUserId,
      now(),
    );
  }

  private requireTactical(live: LiveGame): void {
    if (!inTactical(live)) throw new ApiError('not_in_battle', "The party isn't in a battle.");
  }

  private checkMember(live: LiveGame, user: User, role: Role, memberId: string): string | null {
    if (!this.partyOnField(live).includes(memberId)) {
      throw new ApiError('not_a_declarer', "That party member isn't on the battlefield and able to act.");
    }
    return checkMayOrder(this.ctx, live, user, role, memberId, 'declare');
  }

  /**
   * Stores what one member declares for the next round, replacing the member's stored declaration. The
   * declaration is stored even when bxapi would refuse it, because the owner can change it. An empty declaration
   * is valid: it stores that the owner decided to declare nothing.
   *
   * @param tableId - The table ID.
   * @param user - The user in the member's seat, or a referee.
   * @param role - The user's role.
   * @param memberId - The member.
   * @param declaration - The declaration, parsed, so it holds only the fields bxapi defines.
   * @param madeFor - The number of the game that the sender acted on, if they said.
   */
  async save(
    tableId: string,
    user: User,
    role: Role,
    memberId: string,
    declaration: TacticalDeclarationBody,
    madeFor: number | undefined,
  ): Promise<TacticalState> {
    this.ctx.away.ordered(tableId, user.id);
    return this.game.lockedOrder(tableId, user.id, madeFor, async () => {
      const live = await this.game.require(tableId);
      this.requireTactical(live);
      if (tacticalOf(live)?.round_open === true) {
        throw new ApiError('not_a_declarer', 'The round is open, so nobody can declare for it.');
      }
      const forUserId = this.checkMember(live, user, role, memberId);
      this.write(live, 'stored', memberId, { ...declaration, character_id: memberId }, user.id, forUserId);
      await this.pushLocked(tableId);
      return this.stateOrInactive(live, role);
    });
  }

  /**
   * Clears one member's stored declaration, so the member has decided nothing.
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
  ): Promise<TacticalState> {
    this.ctx.away.ordered(tableId, user.id);
    return this.game.lockedOrder(tableId, user.id, madeFor, async () => {
      const live = await this.game.require(tableId);
      this.requireTactical(live);
      this.checkMember(live, user, role, memberId);
      this.ctx.db.run(
        "DELETE FROM tactical_declarations WHERE table_id = ? AND session_id = ? AND member_id = ? AND kind = 'stored'",
        tableId,
        live.sessionId,
        memberId,
      );
      await this.pushLocked(tableId);
      return this.stateOrInactive(live, role);
    });
  }

  /**
   * Opens the next round with the stored declarations, leaving out the empty ones. The caller, a referee, or any
   * seated player when the table's `party_control` is `anyone` may open it. bxapi decides whether the round may
   * open, so the server doesn't check the round's state. On a refusal the declarations stay.
   *
   * @param tableId - The table ID.
   * @param user - The sender.
   * @param role - The sender's role.
   * @param requestId - The request ID, for bxapi's log.
   * @param expectedRevision - The revision the sender acted on, if it said.
   * @param madeFor - The number of the game that the sender acted on, if they said.
   * @throws ApiError `revision_conflict` when the game has moved on.
   */
  async open(
    tableId: string,
    user: User,
    role: Role,
    requestId: string,
    expectedRevision?: number,
    madeFor?: number,
  ): Promise<OpenTacticalRoundResult> {
    this.ctx.away.ordered(tableId, user.id);
    return this.game.lockedOrder(tableId, user.id, madeFor, async () => {
      const live = await this.game.require(tableId);
      this.game.checkRevision(live, expectedRevision, user.id);
      this.requireTactical(live);
      checkMayActForParty(this.ctx, live, user, role);
      const stored = this.read(live, 'stored');
      const send = this.outgoing(stored);
      const command = { command_type: OPEN_TACTICAL_ROUND, declarations: send };
      const outcome: CommandOutcome = await this.game.executeLocked(live, command, requestId, user.id);
      if (outcome.accepted) {
        // Before the game moves on, so the round is the one that opened.
        this.keepSent(live, outcome.view, send, user.id);
        await this.game.afterAcceptedLocked(live, outcome, {
          userId: user.id,
          commandType: OPEN_TACTICAL_ROUND,
          class: 'battle',
          actorId: null,
          stoodIn: send.flatMap(({ character_id: id }): StoodIn[] => {
            const forUserId = stored.declaredFor[id];
            if (forUserId === undefined) return [];
            return [{ member_id: id, user_id: stored.declaredBy[id] ?? user.id, for_user_id: forUserId }];
          }),
        });
      } else {
        if (outcome.view !== undefined) live.view = outcome.view;
        // The preview of the same declarations gives the same rejections, so the state shows these until a member
        // declares again.
        this.refusals.set(tableId, {
          key: `${live.sessionId}#${live.revision}#${JSON.stringify(send)}`,
          value: attributeRefusals(
            outcome.rejections,
            send.map((declaration) => declaration.character_id),
          ),
          failedAt: null,
        });
        await this.pushLocked(tableId);
      }
      const after = await this.game.require(tableId);
      return {
        accepted: outcome.accepted,
        tactical: await this.stateOrInactive(after, role),
        game: await this.game.project(after, role),
      };
    });
  }

  /**
   * Keeps what an accepted opening sent as the last round's declarations, and clears the stored ones.
   *
   * @param live - The game before the command.
   * @param view - The player view the command returned.
   * @param send - The declarations sent.
   * @param userId - The sender, for a declaration that has no owner on record.
   */
  private keepSent(
    live: LiveGame,
    view: PlayerView | undefined,
    send: readonly TacticalDeclaration[],
    userId: string,
  ): void {
    const round = view?.encounter?.tactical?.round;
    const owners = this.read(live, 'stored').declaredBy;
    this.ctx.db.transaction(() => {
      this.ctx.db.run('DELETE FROM tactical_declarations WHERE table_id = ?', live.tableId);
      if (round === undefined) return;
      for (const declaration of send) {
        this.ctx.db.run(
          `INSERT INTO tactical_declarations
             (table_id, session_id, member_id, kind, round, declaration_json, user_id, updated_at)
           VALUES (?, ?, ?, 'sent', ?, ?, ?, ?)`,
          live.tableId,
          live.sessionId,
          declaration.character_id,
          round,
          JSON.stringify(declaration),
          owners[declaration.character_id] ?? userId,
          now(),
        );
      }
    });
  }

  /**
   * Asks bxapi where an area would fall and whom it would take, for a member who aims a spell or a device, and
   * stores nothing. The answer is kept for each revision and action. Only the user in the member's seat or a
   * referee may ask.
   *
   * @param tableId - The table ID.
   * @param user - The user asking.
   * @param role - The user's role.
   * @param action - The action, parsed.
   */
  async previewArea(
    tableId: string,
    user: User,
    role: Role,
    action: TacticalActionBody,
  ): Promise<TacticalAreaResult> {
    const live = await this.game.require(tableId);
    this.requireTactical(live);
    this.checkMember(live, user, role, action.character_id);
    // A player's own member gets one answer from both, and only a referee may aim for a companion of the referee's.
    const visibility: PreviewVisibility = role;
    const body = `${visibility}#${JSON.stringify(action)}`;
    const known = (target: LiveGame): TacticalAreaResult | undefined => {
      const held = this.areas.get(tableId);
      return held?.key === `${target.sessionId}#${target.revision}` ? held.answers.get(body) : undefined;
    };
    const cached = known(live);
    if (cached !== undefined) return cached;
    // Under the table's lock, so the revision the answer states is the one bxapi judged.
    return this.game.locked(tableId, async () => {
      const current = await this.game.require(tableId);
      this.requireTactical(current);
      // The game may have moved on while this waited for the lock.
      this.checkMember(current, user, role, action.character_id);
      const again = known(current);
      if (again !== undefined) return again;
      let answer: TacticalAreaResult;
      try {
        const result = await this.ctx.bxapi.request<TacticalAreaPreview>(
          'POST',
          `${this.path(current)}/tactical-area/preview`,
          { body: action, query: { visibility } },
        );
        answer = {
          revision: current.revision,
          rejections: result.rejections as Rejection[],
          squares: result.squares,
          affected: result.affected,
          unavailable: false,
        };
      } catch (error) {
        this.ctx.log.warn({ err: error, table: tableId }, 'could not preview the area of an action');
        return { revision: current.revision, rejections: [], squares: [], affected: [], unavailable: true };
      }
      const key = `${current.sessionId}#${current.revision}`;
      let held = this.areas.get(tableId);
      if (held?.key !== key) {
        held = { key, answers: new Map() };
        this.areas.set(tableId, held);
      }
      if (held.answers.size >= MAX_AREAS) held.answers.clear();
      held.answers.set(body, answer);
      return answer;
    });
  }
}

/**
 * Registers the tactical routes under `/api/tables/{table_id}/game/tactical`.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerTacticalRoutes(app: FastifyInstance, ctx: Context): void {
  const tactical = ctx.game.tactical;

  app.get('/api/tables/:tableId/game/tactical', async (request, reply) => {
    const { tableId } = TableParams.parse(request.params);
    const role = ctx.tables.requireMember(tableId, ctx.auth.user(request));
    // Under the table's lock, so a command that is accepting doesn't change the game while the state loads.
    const state = await ctx.game.locked(tableId, async () =>
      tactical.state(await ctx.game.require(tableId), role),
    );
    return reply.type('application/json').send(JSON.stringify(state));
  });

  app.put('/api/tables/:tableId/game/tactical/declarations/:memberId', async (request) => {
    const { tableId, memberId } = DeclarationParams.parse(request.params);
    const user = ctx.auth.user(request);
    const role = ctx.tables.requireMember(tableId, user);
    const body = parseBody(SaveTacticalDeclarationRequest, request);
    if (body.declaration.character_id !== undefined && body.declaration.character_id !== memberId) {
      throw new ApiError(
        'validation_error',
        'The declaration character does not match the requested party member.',
        {
          errors: [{ path: ['declaration', 'character_id'], message: 'Must match the member in the path.' }],
        },
      );
    }
    return tactical.save(tableId, user, role, memberId, body.declaration, body.game_number);
  });

  app.delete('/api/tables/:tableId/game/tactical/declarations/:memberId', async (request) => {
    const { tableId, memberId } = DeclarationParams.parse(request.params);
    const user = ctx.auth.user(request);
    const role = ctx.tables.requireMember(tableId, user);
    return tactical.clear(tableId, user, role, memberId, parseQuery(OrderQuery, request).game_number);
  });

  app.post('/api/tables/:tableId/game/tactical/round', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    const role = ctx.tables.requireMember(tableId, user);
    const body = parseBody(OpenTacticalRoundRequest, request);
    return tactical.open(tableId, user, role, request.id, body.expected_revision, body.game_number);
  });

  app.post('/api/tables/:tableId/game/tactical/area-preview', async (request) => {
    const { tableId } = TableParams.parse(request.params);
    const user = ctx.auth.user(request);
    const role = ctx.tables.requireMember(tableId, user);
    const body = parseBody(TacticalActionBody, request);
    return tactical.previewArea(tableId, user, role, body);
  });
}
