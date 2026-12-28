/**
 * Who may send what, mirrored from the server so the interface can enable and disable controls. The server
 * stays the authority and checks every request again. These functions only read the game state and table
 * settings: they never decide whether an action is legal under the rules, which is bxapi's job, and they
 * read legality from `game.commands`.
 *
 * The rules (`apps/server/README.md`, "Who may do what"):
 *
 * - A `member` command: the user who gives the acting member's orders, or a referee. A player character takes orders
 *   from the user in their seat, and a retainer or a companion from the user in the seat of the player character they
 *   take orders from. A referee controls empty seats, and the members who take orders from nobody.
 * - A `party` command: a referee or the caller. With `party_control: "anyone"`, any member with a seat.
 * - A `referee` command: a referee, and in this client only while the referee lens is on.
 * - `leave_behind`, `rejoin`, and `leave_adventure`: a referee, at a table that has one. The server offers
 *   `leave_adventure` only once the party has fallen.
 * - `resolve_battle_round` (`battle`): nobody. Battle actions go through declarations.
 * - A declaration: the user who gives the member's orders, or a referee. In a game with no referee, anyone here while
 *   that user is away or the round has waited long for the member.
 * - Resolving a round: whoever may send party commands. Resolving early is for referees.
 *
 * In a game with no referee nobody has a role that the others lack. A person orders the characters they play and those
 * characters' followers, and whoever is here orders the rest: the members nobody plays, and the members whose player is
 * away. Whoever played a character who waits in town brings them back. Someone who stepped away orders only their own. Anyone who may order a living member acts for the party. The
 * server decides with the same functions, in `packages/shared/src/protocol/authority.ts`.
 */
import {
  membersOrderedBy,
  orderedBy,
  orderSeat,
  partyIsFull,
  rulingForParty,
  rulingOnPartyCommand,
  rulingOnLasting,
  rulingOnMember,
  rulingOnOrder,
  REJOIN,
  SELL_TREASURE,
  type AskedOrder,
  type AwayPerson,
  type GameState,
  type OrderRuling,
  type OrdersQuestion,
  type Role,
  type TableSettings,
} from '@bxvtt/shared/protocol';
import {
  commandInfo,
  commandModesSentence,
  describeRejectionsText,
  emptyContext,
  sessionModeNow,
  sessionModeWhen,
} from '@bxvtt/shared/text';

/** A command's entry in bxapi's command catalog, as far as the permission checks read it. */
export interface CatalogCommand {
  command_type: string;
  kind: string;
  allowed_modes: readonly string[];
}

/** What a permission check reads. Build it with `usePermissionContext`. */
export interface PermissionContext {
  userId: string | null;
  role: Role | null;
  /** Whether the referee lens is on. It matters only for referee commands. */
  lens: boolean;
  game: GameState | null;
  settings: TableSettings | null;
  /** The people at the table, so a reason can name the caller or the player in a seat. */
  members?: readonly { user_id: string; name: string }[];
  /** bxapi's command catalog, so a reason can say in which modes a command works. `null` while it loads. */
  catalog?: readonly CatalogCommand[] | null;
  /** Whether the table is a game with no referee. */
  noReferee?: boolean;
  /** The people who are away from a game with no referee. */
  away?: readonly AwayPerson[];
  /** The party members for whom the round has waited so long that anyone here may declare for them. */
  longWaits?: readonly string[];
}

/** The answer of a permission check, with a sentence for a disabled control's reason when it is `false`. */
export type Permission = { allowed: true; reason: null } | { allowed: false; reason: string };

const ALLOWED: Permission = { allowed: true, reason: null };

const NO_CHARACTER = 'You have no character in the party.';
/** The same for someone whose characters are all dead, in a game with no referee. */
const NO_LIVING_CHARACTER = 'You have no living character in the party.';

function deny(reason: string): Permission {
  return { allowed: false, reason };
}

const NO_GAME = deny('No game is running.');

/** Why nobody can act before a game with no referee begins, and after it ends. */
const NOT_BEGUN = deny("The adventure hasn't begun.");
const ADVENTURE_OVER = 'The adventure is over.';

/** Why someone who stepped away from a game with no referee can't give the orders of a member who isn't theirs. */
const STEPPED_AWAY = deny('You stepped away, so you can give orders only for your own characters.');
/** The same for an order that is the whole party's. */
const STEPPED_AWAY_FROM_PARTY = deny('You stepped away.');

function noGame(ctx: PermissionContext): Permission {
  return ctx.noReferee === true ? NOT_BEGUN : NO_GAME;
}

function memberName(ctx: PermissionContext, memberId: string): string {
  return (
    ctx.game?.seats.find((seat) => seat.member_id === memberId)?.name ??
    [
      ...(ctx.game?.view.party ?? []),
      ...(ctx.game?.view.companions ?? []),
      ...(ctx.game?.view.away ?? []),
    ].find((member) => member.id === memberId)?.name ??
    'that character'
  );
}

function userName(ctx: PermissionContext, userId: string): string | null {
  return ctx.members?.find((member) => member.user_id === userId)?.name ?? null;
}

/** Whether the user is a referee of the table. */
export function isReferee(ctx: PermissionContext): boolean {
  return ctx.role === 'referee';
}

/** The party member IDs in the user's seats. A referee's list doesn't include empty seats. */
export function seatedMemberIds(ctx: PermissionContext): string[] {
  if (ctx.game === null || ctx.userId === null) return [];
  return ctx.game.seats.filter((seat) => seat.user_id === ctx.userId).map((seat) => seat.member_id);
}

/** The IDs of the party members whose orders the user gives: those in the user's seats, and their followers. */
export function orderedMemberIds(ctx: PermissionContext): string[] {
  if (ctx.game === null || ctx.userId === null) return [];
  return membersOrderedBy(ctx.game.view, ctx.game.seats, ctx.userId);
}

/**
 * Whether the user may act for one party member: they give the member's orders, or they are a referee.
 *
 * @param ctx - The permission context.
 * @param memberId - The party member, such as `character-0001`.
 */
export function canControlMember(ctx: PermissionContext, memberId: string): Permission {
  const game = ctx.game;
  if (game === null) return noGame(ctx);
  if (isReferee(ctx)) return ALLOWED;
  if (ctx.noReferee === true)
    return permissionOf(ctx, game, rulingOnOrder(ordersQuestion(ctx, game), memberId, false), memberId);
  const orders = orderSeat(game.view, memberId);
  // Someone who takes orders from another character, or from the referee alone, has no seat of their own.
  const follows = orders !== null && orders !== memberId;
  const seat = game.seats.find((candidate) => candidate.member_id === (orders ?? memberId));
  if (seat !== undefined && seat.user_id !== null && seat.user_id === ctx.userId) return ALLOWED;
  const name = memberName(ctx, memberId);
  if (orders === null && inParty(game, memberId)) return deny(`The referee controls ${name}.`);
  if (follows) return deny(`${name} takes orders from ${memberName(ctx, orders)}.`);
  if (seat === undefined || seat.user_id === null) return deny(`Nobody plays ${name}.`);
  return deny(`${userName(ctx, seat.user_id) ?? 'Someone else'} plays ${name}.`);
}

/** Whether the user stepped away from a game with no referee, and hasn't come back. */
export function hasSteppedAway(ctx: PermissionContext): boolean {
  return (ctx.away ?? []).some((person) => person.user_id === ctx.userId && person.stepped_away);
}

/** What the shared rules of a game with no referee ask about: this game, and the user. */
function ordersQuestion(ctx: PermissionContext, game: GameState): OrdersQuestion {
  return {
    view: game.view,
    seats: game.seats,
    waiting: game.waiting ?? [],
    userId: ctx.userId ?? '',
    steppedAway: hasSteppedAway(ctx),
    isAway: (userId) => (ctx.away ?? []).some((person) => person.user_id === userId),
    waitedLong: (memberId) => (ctx.longWaits ?? []).includes(memberId),
  };
}

/** What a ruling means for a control, with the reason for a disabled one. */
function permissionOf(
  ctx: PermissionContext,
  game: GameState,
  ruling: OrderRuling,
  memberId = '',
): Permission {
  if (ruling.allowed) return ALLOWED;
  switch (ruling.because) {
    case 'stepped_away':
      return memberId === '' ? STEPPED_AWAY_FROM_PARTY : STEPPED_AWAY;
    case 'played':
      return othersMember(ctx, game, ruling.playerId, memberId);
    case 'no_member':
      return deny(NO_CHARACTER);
    case 'no_living_member':
      return deny(NO_LIVING_CHARACTER);
  }
}

/** Why the user can't give the orders of a member whom another person orders. */
function othersMember(ctx: PermissionContext, game: GameState, player: string, memberId: string): Permission {
  const name = memberName(ctx, memberId);
  const playerName = userName(ctx, player) ?? 'Someone else';
  const leader = orderSeat(game.view, memberId);
  if (leader === null || leader === memberId) return deny(`${playerName} plays ${name}.`);
  const leaderName = memberName(ctx, leader);
  return deny(`${name} takes orders from ${leaderName}, and ${playerName} plays ${leaderName}.`);
}

/**
 * The friend whom the user can ask for an order to a member, in a game with no referee: the one who is here and gives the
 * member's orders. Nobody is asked for a member whom the user orders or stands in for, or by someone who can't act for
 * the party or stepped away.
 *
 * @param ctx - The permission context.
 * @param commandType - The order, which must be one that the game has now.
 * @param memberId - The party member.
 * @returns The friend's user ID, or `null`.
 */
export function friendToAsk(
  ctx: PermissionContext,
  commandType: AskedOrder['command_type'],
  memberId: string,
) {
  const { game } = ctx;
  if (ctx.noReferee !== true || game === null || !canSendCommand(ctx, commandType).allowed) return null;
  const ruling = rulingOnOrder(ordersQuestion(ctx, game), memberId, false);
  return !ruling.allowed && ruling.because === 'played' ? ruling.playerId : null;
}

/**
 * Whether the user may decide something about a member that lasts, such as letting a retainer go: they give the member's
 * orders or, in a game with no referee, nobody plays the member. Standing in for a player who is away isn't enough.
 *
 * @param ctx - The permission context.
 * @param memberId - The party member.
 */
export function mayDecideFor(ctx: PermissionContext, memberId: string): Permission {
  const { game } = ctx;
  if (ctx.noReferee !== true || game === null) return canControlMember(ctx, memberId);
  return permissionOf(ctx, game, rulingOnLasting(ordersQuestion(ctx, game), memberId), memberId);
}

/**
 * Why the user can do nothing for the party in a game with no referee: they have no character in it, or no living one.
 * It goes before any other reason, so every control that is off for it says the same.
 *
 * @param ctx - The permission context.
 * @returns The sentence, or `null` when the user can act for the party or something else stops them.
 */
export function noCharacterReason(ctx: PermissionContext): string | null {
  const { game } = ctx;
  if (ctx.noReferee !== true || game === null) return null;
  const ruling = rulingForParty(ordersQuestion(ctx, game));
  if (ruling.allowed || ruling.because === 'stepped_away') return null;
  return permissionOf(ctx, game, ruling).reason;
}

/** Whether the user may send a command for one member in a game with no referee. */
function mayOrderInGame(
  ctx: PermissionContext,
  game: GameState,
  commandType: string,
  memberId: string,
): Permission {
  return permissionOf(ctx, game, rulingOnMember(ordersQuestion(ctx, game), commandType, memberId), memberId);
}

/**
 * {@link canActForParty} in a game with no referee: anyone who may give a living member's orders. For a command that
 * brings a new character, it's anyone who is here, and for one that brings back a character who waits in town, the person
 * who played them.
 */
function mayActInGame(
  ctx: PermissionContext,
  game: GameState,
  commandType = '',
  characterId = '',
): Permission {
  const ruling = rulingOnPartyCommand(ordersQuestion(ctx, game), commandType, characterId);
  return permissionOf(ctx, game, ruling, characterId);
}

/**
 * The party members whose orders the user may give now in a game with no referee: their own first, and then the members
 * they stand in for. Both parts are in the party's order.
 *
 * @param ctx - The permission context.
 */
export function orderableMemberIds(ctx: PermissionContext): string[] {
  const own = orderedMemberIds(ctx);
  if (ctx.noReferee !== true || ctx.game === null) return own;
  const others = ctx.game.view.party
    .map((member) => member.id)
    .filter((id) => !own.includes(id) && canControlMember(ctx, id).allowed);
  return [...own, ...others];
}

function inParty(game: GameState, memberId: string): boolean {
  return [...game.view.party, ...(game.view.companions ?? [])].some((member) => member.id === memberId);
}

/**
 * Whether the user may act for the whole party: a referee, the caller, or a seated member when anyone may.
 *
 * @param ctx - The permission context.
 */
export function canActForParty(ctx: PermissionContext): Permission {
  const game = ctx.game;
  if (game === null) return noGame(ctx);
  if (isReferee(ctx)) return ALLOWED;
  if (ctx.noReferee === true) return mayActInGame(ctx, game);
  // The table setting decides, as on the server. `null` there means no caller.
  const callerId = ctx.settings !== null ? ctx.settings.caller_user_id : game.caller_user_id;
  if (callerId !== null && callerId === ctx.userId) return ALLOWED;
  if (ctx.settings?.party_control === 'anyone') {
    if (seatedMemberIds(ctx).length > 0) return ALLOWED;
    return deny(NO_CHARACTER);
  }
  if (callerId === null) return deny('The party has no caller.');
  const caller = userName(ctx, callerId);
  return deny(caller === null ? "You aren't the caller." : `${caller} is the caller.`);
}

/**
 * Why a referee can't add a party member in a mode: "You can't add a party member during a battle." The Add member
 * form and the **Add to party** button say the same sentence, so one wording serves both.
 *
 * @param mode - The game's mode.
 */
export function addMemberUnavailable(mode: string): string {
  return `You can't add a party member ${sessionModeWhen(mode)}.`;
}

/**
 * Why nobody else can join the party, or `null` while there is room. bxapi refuses every command that adds a member to a
 * full party, and no rejection in the player view says so ahead of time. Give a reason from the game's mode first.
 *
 * @param game - The game state.
 * @param characterRef - The adventure's character who would join, whose place isn't counted twice.
 */
export function partyFullReason(game: GameState, characterRef?: string): string | null {
  return partyIsFull(game, characterRef) ? 'The party is full.' : null;
}

/** The referee's commands with a button of their own outside the referee panel, where the lens is what the reason names. */
const LENS_IS_OFF: ReadonlySet<string> = new Set(['leave_behind', REJOIN, 'leave_adventure', 'place_party']);

/** The commands that add a member at once, and the roll that comes before one of them and costs a day. */
const ADDS_MEMBER: readonly string[] = ['add_member', 'join_party', REJOIN, 'roll_recruit', 'enrol_recruit'];

/**
 * Why nobody can join the party now, for a command that adds a member and that the user may send. bxapi brings nobody back
 * to a fallen party, and the player view has no refusals for that command.
 */
function joiningBlocked(game: GameState, commandType: string): Permission {
  if (!ADDS_MEMBER.includes(commandType)) return ALLOWED;
  if (commandType === REJOIN && game.view.party_fallen)
    return deny(describeRejectionsText([{ code: 'party.fallen', params: {} }], emptyContext()));
  const full = partyFullReason(game);
  return full === null ? ALLOWED : deny(full);
}

/**
 * Whether bringing back a character who waits in town is the user's to do, whatever stops it now. With a referee it's the
 * referee's. With no referee it's for the person who played the character, or anyone here when nobody did.
 *
 * @param ctx - The permission context.
 * @param characterId - The character who waits in town.
 */
export function mayBringBack(ctx: PermissionContext, characterId: string): boolean {
  if (ctx.game === null) return false;
  return ctx.noReferee === true ? mayActInGame(ctx, ctx.game, REJOIN, characterId).allowed : isReferee(ctx);
}

/** Why a command that isn't in `game.commands` can't be sent, from the command catalog when it has loaded. */
function notLegal(ctx: PermissionContext, game: GameState, commandType: string): Permission {
  if (game.ended) return deny(ctx.noReferee === true ? ADVENTURE_OVER : 'The game has ended.');
  const phrase = commandInfo(commandType).phrase;
  const entry = ctx.catalog?.find((command) => command.command_type === commandType);
  if (entry !== undefined) {
    if (entry.kind === 'referee' && !isReferee(ctx)) return deny(`Only a referee can ${phrase}.`);
    if (!entry.allowed_modes.includes(game.mode)) {
      if (commandType === 'add_member') return deny(addMemberUnavailable(game.mode));
      return deny(commandModesSentence(commandType, entry.allowed_modes));
    }
  }
  return deny(`You can't ${phrase} while the party ${sessionModeNow(game.mode)}.`);
}

/**
 * Whether the user may send a command now. The command must be in `game.commands`, which lists the commands
 * that are legal in the current mode and that the user's role may send.
 *
 * @param ctx - The permission context.
 * @param commandType - The command, such as `move_party` or `cast_spell`.
 * @param memberId - The member the command is for: the one who acts, who carries what `sell_treasure` sells, or whom
 *   `rejoin` brings back.
 * @param act - The act as the reason names it, such as `pull the lever` for the author's label of a feature, in
 *   place of the command's phrase.
 */
export function canSendCommand(
  ctx: PermissionContext,
  commandType: string,
  memberId?: string,
  act?: string,
): Permission {
  const game = ctx.game;
  if (game === null) return noGame(ctx);
  const command = game.commands.find((candidate) => candidate.command_type === commandType);
  if (command === undefined) return notLegal(ctx, game, commandType);
  const phrase = act ?? commandInfo(commandType).phrase;
  switch (command.class) {
    case 'battle':
      return deny("In a battle, declare each character's action on the battle board.");
    case 'referee':
      if (!isReferee(ctx)) return deny(`Only a referee can ${phrase}.`);
      if (!ctx.lens)
        return deny(
          LENS_IS_OFF.has(commandType)
            ? 'The referee lens is off.'
            : `Turn on the referee lens to ${phrase}.`,
        );
      return joiningBlocked(game, commandType);
    case 'member':
      if (memberId === undefined) {
        if (ctx.noReferee === true) return mayActInGame(ctx, game);
        return isReferee(ctx) || seatedMemberIds(ctx).length > 0 ? ALLOWED : deny(NO_CHARACTER);
      }
      return ctx.noReferee === true
        ? mayOrderInGame(ctx, game, commandType, memberId)
        : canControlMember(ctx, memberId);
    case 'party':
      // A party command that names a member, such as the end of one turn on a grid, is that member's order. A sale
      // names what the member carries.
      if (
        ctx.noReferee === true &&
        memberId !== undefined &&
        (command.member_field !== null || commandType === SELL_TREASURE)
      )
        return mayOrderInGame(ctx, game, commandType, memberId);
      if (ctx.noReferee === true) {
        const permission = mayActInGame(ctx, game, commandType, memberId);
        return permission.allowed ? joiningBlocked(game, commandType) : permission;
      }
      return canActForParty(ctx);
  }
}

/**
 * Whether the user may give a member's orders in a battle in place of the player who plays them, in a game with no
 * referee: the player is away, the round has waited long for the member, or nobody plays the member. Someone who
 * stepped away stands in for nobody.
 *
 * @param ctx - The permission context.
 * @param memberId - The party member.
 */
export function canStandIn(ctx: PermissionContext, memberId: string): boolean {
  const { game, userId } = ctx;
  if (ctx.noReferee !== true || game === null || userId === null || !inParty(game, memberId)) return false;
  if (orderedBy(game.view, game.seats, memberId) === userId) return false;
  return rulingOnOrder(ordersQuestion(ctx, game), memberId, true).allowed;
}

/**
 * Whether the user may save or clear a battle declaration for a member.
 *
 * @param ctx - The permission context.
 * @param memberId - The party member.
 */
export function canDeclare(ctx: PermissionContext, memberId: string): Permission {
  const control = canControlMember(ctx, memberId);
  if (!control.allowed && !canStandIn(ctx, memberId)) return control;
  const declarers = ctx.game?.view.encounter?.declarers ?? [];
  const name = memberName(ctx, memberId);
  if (!declarers.includes(memberId)) return deny(`${name} can't act this round.`);
  return ALLOWED;
}

/**
 * Whether the user may resolve the battle round.
 *
 * @param ctx - The permission context.
 * @param options - `early: true` asks about resolving before everyone has declared, which only a referee may.
 */
export function canResolveRound(ctx: PermissionContext, options: { early?: boolean } = {}): Permission {
  if (options.early) {
    return isReferee(ctx) ? ALLOWED : deny('Not everyone has declared.');
  }
  return canActForParty(ctx);
}
