import { commandInfo } from '@bxvtt/shared/text';
import {
  isOffered,
  membersOrdered,
  orderSeat,
  orderedBy,
  rulingForParty,
  rulingOnCommand,
  rulingOnLasting,
  rulingOnOrder,
} from '@bxvtt/shared/protocol';
import type {
  CatalogOrder,
  Command,
  OrderRuling,
  OrdersQuestion,
  PlayerView,
  Role,
  User,
} from '@bxvtt/shared/protocol';
import type { Context } from '../context';
import { str } from '../db';
import { ApiError, notFound } from '../errors';
import { NOT_OFFERED } from '../game-words';
import type { OrderVerb } from './orders';
import { checkOrders, memberName } from './orders';
import { readSeats, readWaiting } from './seats';

/**
 * Who may do what at a table. Each function answers one question and throws when the answer is no. At a refereed table
 * it runs the check that table has always had. In a game with no referee nobody has a role that the others lack, so the
 * answer comes from who plays each character and from who started the game.
 *
 * The functions for a game read the membership again, because a person can leave while their request waits for the
 * table's lock.
 */

/** The parts of a running game that say who gives each member's orders. */
interface OrdersGame {
  tableId: string;
  sessionId: string;
  view: PlayerView;
}

/** Something a person does to the game and not in it. */
export type Management =
  'start' | 'change_rules' | 'order_roster' | 'replace_invite' | 'remove_person' | 'delete';

/** Who does each in a game with no referee: any member, or only the person who started the game. */
const MANAGERS: Readonly<Record<Management, 'member' | 'starter'>> = {
  start: 'member',
  change_rules: 'member',
  order_roster: 'member',
  replace_invite: 'member',
  remove_person: 'starter',
  delete: 'starter',
};

/** The refusal of someone who asks for a character that another person plays. */
export function playedBy(ctx: Context, userId: string, character: string): ApiError {
  const name = personName(ctx, userId);
  return new ApiError(
    'forbidden',
    name === null ? `Someone else plays ${character}.` : `${name} plays ${character}.`,
  );
}

/**
 * A person's name.
 *
 * @param ctx - The server's services.
 * @param userId - The person.
 * @returns The name, or `null` for a person who has none or whose profile is gone.
 */
export function personName(ctx: Context, userId: string): string | null {
  const row = ctx.db.get('SELECT name FROM users WHERE id = ?', userId);
  const name = row === undefined ? '' : str(row, 'name').trim();
  return name === '' ? null : name;
}

/**
 * Checks that a person may give a party member's orders.
 *
 * In a game with no referee, the orders come from the person who plays the character that `orderSeat` names, and from
 * any member of the game when nobody plays that character or the member follows nobody. While that person is away, or
 * after the round has waited long for them, anyone who is here stands in for them.
 *
 * It runs under the table's lock, so a person who returns wins over an order that was waiting for the lock.
 *
 * @param ctx - The server's services.
 * @param live - The game.
 * @param user - The person.
 * @param role - Their role.
 * @param memberId - The member who would act.
 * @param verb - What the member would do.
 * @returns The player the person stands in for, or `null` when they stand in for nobody.
 * @throws ApiError `forbidden` when someone else gives the member's orders, and `not_found` in a game with no referee
 *   when nobody in the party has the ID.
 */
export function checkMayOrder(
  ctx: Context,
  live: OrdersGame,
  user: User,
  role: Role,
  memberId: string,
  verb: OrderVerb,
): string | null {
  if (role === 'referee') return null;
  if (ctx.tables.isRefereed(live.tableId)) {
    const seats = readSeats(ctx.db, live.tableId, live.sessionId);
    checkOrders(live.view, seats, user.id, memberId, (id, name) => playedBy(ctx, id, name));
    return null;
  }
  requireInParty(ctx, live, user, memberId);
  const ruling = rulingOnOrder(ordersQuestion(ctx, live, user), memberId, verb === 'declare');
  if (ruling.allowed) return ruling.standsInFor;
  throw refusalOf(ctx, live, ruling, memberId);
}

/**
 * Checks that a person may send a play command in a game with no referee: they may give the orders of each member the
 * command orders, or act for the party when it orders nobody. `rulingOnCommand` decides.
 *
 * It runs under the table's lock, as {@link checkMayOrder} does.
 *
 * @param ctx - The server's services.
 * @param live - The game.
 * @param user - The person.
 * @param entry - The command's entry in bxapi's catalog, a play command's.
 * @param command - The command.
 * @returns The player the person stands in for, or `null` when they stand in for nobody.
 * @throws ApiError `forbidden` when the person may not, and `not_found` when nobody in the party has an ID that the
 *   command names.
 */
export function checkMaySend(
  ctx: Context,
  live: OrdersGame,
  user: User,
  entry: CatalogOrder,
  command: Command,
): string | null {
  ctx.tables.requireMember(live.tableId, user);
  for (const memberId of membersOrdered(entry, command, live.view)) requireInParty(ctx, live, user, memberId);
  const { ruling, memberId } = rulingOnCommand(ordersQuestion(ctx, live, user), entry, command);
  if (ruling.allowed) return ruling.standsInFor;
  throw refusalOf(ctx, live, ruling, memberId ?? '');
}

/**
 * Finds the person to ask for an order to a member, for someone who acts for the party in a game with no referee and may
 * not give the order themselves. A person asks only a friend who is here, because anyone may stand in for one who is away.
 *
 * It runs under the table's lock, as {@link checkMayOrder} does.
 *
 * @param ctx - The server's services.
 * @param live - The game.
 * @param user - The person who would ask.
 * @param memberId - The member.
 * @returns The user ID of the member's player.
 * @throws ApiError `forbidden` when the person doesn't act for the party, stepped away, or may give the order, and
 *   `not_found` when nobody in the party has the ID.
 */
export function playerToAsk(ctx: Context, live: OrdersGame, user: User, memberId: string): string {
  requireInParty(ctx, live, user, memberId);
  const question = ordersQuestion(ctx, live, user);
  const party = rulingForParty(question);
  if (!party.allowed) throw refusalOf(ctx, live, party, memberId);
  const ruling = rulingOnOrder(question, memberId, false);
  if (ruling.allowed) throw new ApiError('forbidden', NOT_OFFERED, { reason: 'not_offered' });
  if (ruling.because === 'played') return ruling.playerId;
  throw refusalOf(ctx, live, ruling, memberId);
}

/** What the shared rules of a game with no referee ask about: this game, and the person who would give an order. */
export function ordersQuestion(ctx: Context, live: OrdersGame, user: Pick<User, 'id'>): OrdersQuestion {
  const { tableId } = live;
  ctx.away.update(tableId);
  return {
    view: live.view,
    seats: readSeats(ctx.db, tableId, live.sessionId),
    waiting: readWaiting(ctx.db, tableId, live.sessionId),
    userId: user.id,
    steppedAway: ctx.away.steppedAway(tableId, user.id),
    isAway: (userId) => ctx.away.isAway(tableId, userId),
    waitedLong: (memberId) => ctx.away.waitedLong(tableId, memberId),
  };
}

/** The refusal that a ruling stands for. */
function refusalOf(
  ctx: Context,
  live: OrdersGame,
  ruling: Extract<OrderRuling, { allowed: false }>,
  memberId: string,
): ApiError {
  switch (ruling.because) {
    case 'stepped_away':
      return new ApiError('forbidden', memberId === '' ? STEPPED_AWAY.party : STEPPED_AWAY.orders);
    case 'played':
      return othersMember(ctx, live, ruling.playerId, memberId);
    case 'no_member':
      return new ApiError('forbidden', 'You have no character in the party.');
    case 'no_living_member':
      return new ApiError('forbidden', 'You have no living character in the party.');
  }
}

/** Checks that a person is in a game with no referee, and that the member is in its party. */
function requireInParty(ctx: Context, live: OrdersGame, user: User, memberId: string): void {
  ctx.tables.requireMember(live.tableId, user);
  if (![...live.view.party, ...live.view.companions].some((member) => member.id === memberId)) {
    notFound('character', memberId);
  }
}

/** What a person who stepped away can't do until they come back. */
const STEPPED_AWAY = {
  party: 'You stepped away.',
  orders: 'You stepped away, so you can give orders only for your own characters.',
  restore: 'You stepped away, so you have no say in restoring a save.',
} as const;

/**
 * Checks that a person hasn't stepped away from a game with no referee, so they may give orders for a member who isn't
 * theirs. The other two ways to be away end when the person sends a request.
 *
 * @param ctx - The server's services.
 * @param tableId - The game's table ID.
 * @param user - The person.
 * @param what - What the person would do.
 * @throws ApiError `forbidden` when the person stepped away.
 */
export function checkHere(
  ctx: Context,
  tableId: string,
  user: User,
  what: keyof typeof STEPPED_AWAY = 'orders',
): void {
  if (ctx.away.steppedAway(tableId, user.id)) throw new ApiError('forbidden', STEPPED_AWAY[what]);
}

/**
 * Checks that a member is a person's to decide about: they play the character that the member takes orders from or, in a
 * game with no referee, nobody does. Someone who stands in for a player who is away may not, because what this guards
 * outlasts the absence, and neither may someone who stepped away, except for a member of their own.
 *
 * @param ctx - The server's services.
 * @param live - The game.
 * @param user - The person.
 * @param role - Their role.
 * @param memberId - The member.
 * @throws ApiError `forbidden` when someone else gives the member's orders, and `not_found` in a game with no referee
 *   when nobody in the party has the ID.
 */
export function checkMayDecideFor(
  ctx: Context,
  live: OrdersGame,
  user: User,
  role: Role,
  memberId: string,
): void {
  if (role === 'referee') return;
  if (ctx.tables.isRefereed(live.tableId)) {
    const seats = readSeats(ctx.db, live.tableId, live.sessionId);
    checkOrders(live.view, seats, user.id, memberId, (id, name) => playedBy(ctx, id, name));
    return;
  }
  requireInParty(ctx, live, user, memberId);
  const ruling = rulingOnLasting(ordersQuestion(ctx, live, user), memberId);
  if (!ruling.allowed) throw refusalOf(ctx, live, ruling, memberId);
}

/**
 * The members of a game with no referee whom nobody here plays, out of some members: those whose player is away, and
 * those with no player.
 *
 * @param ctx - The server's services.
 * @param live - The game.
 * @param memberIds - The members to look at.
 * @returns The player each one belongs to, or `null` for a member with no player, by member ID.
 */
export function membersOfNobodyHere(
  ctx: Context,
  live: OrdersGame,
  memberIds: readonly string[],
): Map<string, string | null> {
  ctx.away.update(live.tableId);
  const seats = readSeats(ctx.db, live.tableId, live.sessionId);
  return new Map(
    memberIds
      .map((id) => [id, orderedBy(live.view, seats, id)] as const)
      .filter(([, playerId]) => playerId === null || ctx.away.isAway(live.tableId, playerId)),
  );
}

/** The refusal of an order to a member who takes orders from another person's character, or of the return of theirs. */
function othersMember(ctx: Context, live: OrdersGame, playerId: string, memberId: string): ApiError {
  const { view } = live;
  const name = view.away.find((character) => character.id === memberId)?.name ?? memberName(view, memberId);
  const leader = orderSeat(view, memberId);
  const player = personName(ctx, playerId);
  if (leader === null || leader === memberId || player === null) return playedBy(ctx, playerId, name);
  const leaderName = memberName(view, leader);
  return new ApiError(
    'forbidden',
    `${name} takes orders from ${leaderName}, and ${player} plays ${leaderName}.`,
  );
}

/**
 * Checks that a player may take a member out of the party at a table with a referee: the member takes orders from the
 * player's character, and has a seat or is dead.
 *
 * @param ctx - The server's services.
 * @param live - The game.
 * @param user - The person, who isn't a referee.
 * @param memberId - The member who would leave.
 * @param dead - Whether the member is dead. A living retainer or companion doesn't leave this way.
 * @throws ApiError `forbidden` when the person may not.
 */
export function checkMayRemoveMember(
  ctx: Context,
  live: OrdersGame,
  user: User,
  memberId: string,
  dead: boolean,
): void {
  checkMayDecideFor(ctx, live, user, 'player', memberId);
  const seats = readSeats(ctx.db, live.tableId, live.sessionId);
  if (dead || seats.some((seat) => seat.member_id === memberId)) return;
  // A player lets a living retainer go with `dismiss_retainer`.
  throw new ApiError('forbidden', `Only a referee can ${commandInfo('remove_member').phrase}.`);
}

/**
 * Why a character who waits in town can't be deleted, taken off the roster, or added to the party again.
 *
 * @param name - The character's name.
 * @param tableName - The table's name, when the request came from outside it.
 */
export function waitsInTown(name: string, tableName = ''): string {
  return tableName.trim() === ''
    ? `${name} waits in town.`
    : `${name} waits in town at the table “${tableName}”.`;
}

/**
 * Refuses a command that bxvtt has no use for, whoever sends it (see `isOffered`).
 *
 * @param commandType - The command.
 * @param view - The player view.
 * @throws ApiError `forbidden`, with words that no screen shows, because no screen sends such a command.
 */
export function checkOffered(commandType: string, view: PlayerView): void {
  if (!isOffered(commandType, view)) throw new ApiError('forbidden', NOT_OFFERED, { reason: 'not_offered' });
}

/**
 * Checks that a person may act for the whole party.
 *
 * At a refereed table that is a referee, the caller, or any seated member when `party_control` is `anyone`. In a game
 * with no referee it is anyone who may give a living member's orders, also in place of a player who is away.
 *
 * @param ctx - The server's services.
 * @param live - The game.
 * @param user - The person.
 * @param role - Their role.
 * @throws ApiError `forbidden` when the person may not.
 */
export function checkMayActForParty(ctx: Context, live: OrdersGame, user: User, role: Role): void {
  if (role === 'referee') return;
  if (!ctx.tables.isRefereed(live.tableId)) {
    ctx.tables.requireMember(live.tableId, user);
    const ruling = rulingForParty(ordersQuestion(ctx, live, user));
    if (!ruling.allowed) throw refusalOf(ctx, live, ruling, '');
    return;
  }
  const seats = readSeats(ctx.db, live.tableId, live.sessionId);
  const settings = ctx.tables.settings(live.tableId);
  if (settings.caller_user_id === user.id) return;
  if (settings.party_control === 'anyone') {
    if (seats.some((seat) => seat.user_id === user.id)) return;
    throw new ApiError('forbidden', 'You have no character in the party.');
  }
  if (settings.caller_user_id === null) throw new ApiError('forbidden', 'The party has no caller.');
  const caller = personName(ctx, settings.caller_user_id);
  throw new ApiError('forbidden', caller === null ? "You aren't the caller." : `${caller} is the caller.`);
}

/**
 * Checks that a person may manage the table: a referee of a refereed table, and in a game with no referee, any member
 * or only the person who started the game, as {@link MANAGERS} says.
 *
 * @param ctx - The server's services.
 * @param tableId - The table ID.
 * @param user - The person.
 * @param what - What they would do.
 * @throws ApiError `not_found` for a non-member, `referee_required` for a player at a refereed table, and `forbidden`
 *   for a member of a game who didn't start it.
 */
export function checkMayManage(ctx: Context, tableId: string, user: User, what: Management): void {
  if (ctx.tables.isRefereed(tableId)) {
    ctx.tables.requireReferee(tableId, user);
    return;
  }
  ctx.tables.requireMember(tableId, user);
  if (MANAGERS[what] === 'member') return;
  const row = ctx.tables.row(tableId);
  if (row === undefined) notFound('table', tableId);
  const starter = str(row, 'created_by');
  if (starter === user.id) return;
  // The screens offer these to the starter alone, so only a screen that is out of date asks.
  const name = personName(ctx, starter);
  if (name === null) throw new ApiError('forbidden', NOT_OFFERED, { reason: 'not_offered' });
  throw new ApiError(
    'forbidden',
    what === 'delete'
      ? `Only ${name} can delete this game.`
      : `Only ${name} can remove someone from this game.`,
    { reason: 'starter_only', act: what === 'delete' ? 'delete_game' : 'remove_person', name },
  );
}

/**
 * Whether the others who are here have to agree before a save of a game with no referee is restored. They don't once the
 * game is finished, because a finished game has nothing to lose, so any person in it restores a save at once.
 *
 * This is the only place that knows the rule.
 *
 * @param ctx - The server's services.
 * @param tableId - The game's table ID.
 */
export function restoreNeedsAgreement(ctx: Context, tableId: string): boolean {
  return ctx.tables.phase(tableId) !== 'finished';
}

/**
 * Checks that a person may hand a character of a game with no referee to someone. The person who plays the character
 * gives it to another member of the game. When nobody plays it, any member takes it for themselves.
 *
 * @param ctx - The server's services.
 * @param tableId - The game's table ID.
 * @param user - The person who asks.
 * @param character - The character's name and who plays it. A player who left the game counts as nobody.
 * @param toUserId - Who would play the character.
 * @throws ApiError `forbidden` when someone else plays the character, or when the person stepped away and the character
 *   has no player, and `validation_error` when `toUserId` isn't a
 *   member of the game, or isn't the person who takes a character with no player.
 */
export function checkMayHandOver(
  ctx: Context,
  tableId: string,
  user: User,
  character: { name: string; playerId: string | null },
  toUserId: string | null,
): void {
  ctx.tables.requireMember(tableId, user);
  const { playerId } = character;
  const played = playerId !== null && ctx.tables.roleOf(tableId, playerId) !== null;
  if (played && playerId !== user.id) throw playedBy(ctx, playerId, character.name);
  if (!played) checkHere(ctx, tableId, user);
  const allowed = played
    ? toUserId !== null && ctx.tables.roleOf(tableId, toUserId) !== null
    : toUserId === user.id;
  if (allowed) return;
  if (played && toUserId !== null) {
    const name = personName(ctx, toUserId);
    throw new ApiError('validation_error', `${name ?? 'That person'} is no longer in this game.`, {
      reason: 'person_gone',
      name,
      errors: [{ path: ['user_id'], message: 'Not in this game.' }],
    });
  }
  throw new ApiError('validation_error', 'The request body contains invalid values.', {
    errors: [{ path: ['user_id'], message: 'Invalid input' }],
  });
}
