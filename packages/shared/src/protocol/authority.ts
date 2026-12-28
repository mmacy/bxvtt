/**
 * Whose order a command is, and who may give it. The server checks each command with these functions, and the browser
 * chooses which controls to show with the same ones, so the two never disagree.
 *
 * The game service answers both parts, and this module reads its answers: `ordered_by` on each member of the player view
 * says whose orders the member takes, and `order` and `order_fields` in the command catalog say whom a command orders.
 * Every rule of bxvtt's own that differs is here too: {@link orderSeat}'s deserter, {@link memberFieldOf}'s commands,
 * {@link CALLERS_CHOICE}, {@link VARIES_BUT_NAMES_ONE}, {@link END_TACTICAL_TURN}, {@link RESOLVE_ROUND},
 * {@link RECRUIT_COMMANDS}, {@link NO_REFEREE_ONLY}, {@link LASTING_COMMANDS}, {@link isOffered}, and
 * {@link rulingOnRejoin}.
 *
 * bxvtt's own record of the table says whether it has a referee, and never the session's ruleset. A game with no referee
 * that began on bxapi 0.24 or earlier has `referee: "present"` in its ruleset for as long as it lasts.
 */
import type { CommandSummary, PlayerView } from '../bxapi';
import type { CommandClass, Seat } from './game';

/** The parts of the player view that say who gives each party member's orders. */
export type OrdersView = Pick<PlayerView, 'party'> & Partial<Pick<PlayerView, 'encounter'>>;

/** The command that brings back a character who waits in town, in `character_id`. */
export const REJOIN = 'rejoin';

/** The command that ends a visit in town. bxvtt has it only as the way out of a fall. */
export const LEAVE_ADVENTURE = 'leave_adventure';

/** What the command catalog says about whose order a command is. */
export type CatalogOrder = Pick<CommandSummary, 'command_type' | 'kind' | 'order' | 'order_fields'>;

/** How a table reads one command. */
export interface CommandOrders {
  class: CommandClass;
  /** The field that names the member whose order the command is, or `null`. See `LegalCommand.member_field`. */
  member_field: string | null;
  /**
   * At a table with a referee, the field where a party command names a member who does part of it, or `null`. The caller
   * decides, and may name any member but one whose orders only the referee gives.
   */
  helper_field: string | null;
}

/** The command that pays the temple. Its `character_id` is the patient, who does nothing. */
export const PURCHASE_HEALING = 'purchase_healing';

/** The command that sells gems and jewellery. Its `item_ids` name goods, and the members it orders carry them. */
export const SELL_TREASURE = 'sell_treasure';

/**
 * The command that ends one member's turn in a tactical round, or every turn when it names nobody.
 *
 * The game service counts a command that names nobody as an order to each member whose turn it ends. bxvtt counts it as
 * the party's decision, so that a round on a grid never waits for one person. No item of mmacy/bxvtt#335 changes that.
 */
export const END_TACTICAL_TURN = 'end_tactical_turn';

/**
 * The command that resolves a battle round, which goes through the declarations routes. They ask who gives the orders of
 * the member who declares. The catalog also names `replacement_id`, the member who trades places with one who falls back.
 * bxvtt doesn't ask that member's player, at any table.
 */
export const RESOLVE_ROUND = 'resolve_battle_round';

/**
 * The commands that bring a new character into the party in town. In a game with no referee anyone who is here gives them,
 * because a person with no character needs one.
 */
export const RECRUIT_COMMANDS: ReadonlySet<string> = new Set(['roll_recruit', 'enrol_recruit']);

/**
 * How long a command may take, in milliseconds. The server waits this long for each request to the game service, and the
 * browser this long for the answer to a command that keeps the person's choices off the screen.
 */
export const COMMAND_TIME_LIMIT_MS = 15_000;

/**
 * The town commands that players send only in a game with no referee. At a table with a referee they are the referee's, who
 * decides who is in the party and when the game ends.
 */
const NO_REFEREE_ONLY: ReadonlySet<string> = new Set([
  ...RECRUIT_COMMANDS,
  'leave_behind',
  REJOIN,
  LEAVE_ADVENTURE,
]);

/**
 * Whether bxvtt has a use for a command that the game service would accept. It has none for `carry_on`, which belongs to a
 * campaign. `leave_adventure` ends the game for everyone, so it is only for a party that has fallen. The server refuses
 * both from everyone, a referee included, and leaves them out of `GameState.commands`.
 *
 * @param commandType - The command.
 * @param view - The player view.
 */
export function isOffered(commandType: string, view: Partial<Pick<PlayerView, 'party_fallen'>>): boolean {
  if (commandType === 'carry_on') return false;
  return commandType !== LEAVE_ADVENTURE || view.party_fallen === true;
}

/** The command that opens a tactical round, which goes through the tactical round route. */
export const OPEN_TACTICAL_ROUND = 'declare_tactical_round';

/**
 * The commands that the catalog says are the order of the member in `character_id`, and that whoever acts for the party
 * gives at a table with a referee, naming any member. In a game with no referee they are the member's own, and a person
 * asks a friend for them (see `AskedOrder`).
 */
const CALLERS_CHOICE: ReadonlySet<string> = new Set(['parley', 'search']);

/**
 * Whether a command is an act of the whole party, which ends a friend's walk: one of the class `party`, or a talk or a
 * search, which a member does where the party stands.
 *
 * @param commandType - The command.
 * @param commandClass - Its class.
 */
export function actsForParty(commandType: string, commandClass: CommandClass): boolean {
  return commandClass === 'party' || CALLERS_CHOICE.has(commandType);
}

/**
 * The commands whose order varies in the catalog and that always name one member. The catalog doesn't tell them from those
 * that may name nobody, such as `take_treasure`.
 */
const VARIES_BUT_NAMES_ONE: ReadonlySet<string> = new Set([
  'dismiss_retainer',
  'promote_retainer',
  'take_tactical_action',
]);

/** The field that names the one member a command orders, or `null` when the catalog names none or a list. */
function memberFieldOf(entry: CatalogOrder): string | null {
  // The catalog names `character_id`, the character who takes the companion. bxvtt asks the person who orders the
  // companion now, or anyone could take a friend's companion. This one stays: the game service's documentation leaves the
  // question to the server.
  if (entry.command_type === 'take_control') return 'member_id';
  // The catalog says that this is the party's decision. The patient's player may pay too, so that someone whose only
  // character is dead can have them raised. This one stays.
  if (entry.command_type === PURCHASE_HEALING) return 'character_id';
  const [field] = entry.order_fields;
  return field === undefined || field.includes('[]') ? null : field;
}

/**
 * Whether bxvtt can tell from a play command's entry whom the command orders: nobody, or one member in one field. The
 * three commands that name members in a list are known by their type. A later release of the game service can add a
 * command with another shape, and nobody but a referee sends that one until this module reads it.
 */
function readable(entry: CatalogOrder): boolean {
  if (entry.kind !== 'play') return false;
  if ([RESOLVE_ROUND, OPEN_TACTICAL_ROUND, SELL_TREASURE].includes(entry.command_type)) return true;
  const [field, ...others] = entry.order_fields;
  if (entry.order === 'party') return field === undefined;
  if (entry.order !== 'member' && entry.order !== 'varies') return false;
  return field !== undefined && !field.includes('[]') && others.length === 0;
}

/**
 * Reads whose order a command is from its entry in the command catalog. A command that bxvtt can't read is a referee's,
 * so in a game with no referee nobody sends it.
 *
 * @param entry - The entry.
 * @param refereed - Whether the table has a referee.
 */
export function commandOrders(entry: CatalogOrder, refereed: boolean): CommandOrders {
  const type = entry.command_type;
  const named = (commandClass: CommandClass, member: string | null, helper: string | null = null) => ({
    class: commandClass,
    member_field: member,
    helper_field: helper,
  });
  if (!readable(entry) || (refereed && NO_REFEREE_ONLY.has(type))) return named('referee', null);
  if (type === RESOLVE_ROUND || type === OPEN_TACTICAL_ROUND) return named('battle', null);
  const field = memberFieldOf(entry);
  if (refereed && CALLERS_CHOICE.has(type)) return named('party', null, field);
  if (entry.order === 'member' || type === PURCHASE_HEALING || VARIES_BUT_NAMES_ONE.has(type))
    return named('member', field);
  // A command that varies and names nobody is the party's.
  if (refereed && type !== END_TACTICAL_TURN) return named('party', null, field);
  return named('party', field);
}

/**
 * Reads the party member that a command names in a field.
 *
 * @param command - The command.
 * @param field - The field, possibly a dotted path such as `action.character_id`.
 * @returns The member ID, or `undefined` when the command doesn't name one.
 */
export function memberOf(
  command: Readonly<Record<string, unknown>>,
  field: string | null,
): string | undefined {
  if (field === null) return undefined;
  let value: unknown = command;
  for (const key of field.split('.')) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return typeof value === 'string' ? value : undefined;
}

/** Whether a JSON value holds one of some instance IDs. */
function holdsInstance(value: unknown, ids: ReadonlySet<unknown>): boolean {
  if (typeof value !== 'object' || value === null) return false;
  if (!Array.isArray(value) && ids.has((value as { instance_id?: unknown }).instance_id)) return true;
  return Object.values(value).some((entry) => holdsInstance(entry, ids));
}

/**
 * The party members that a command orders in a game with no referee, each once. It's empty for a decision of the party.
 *
 * @param entry - The command's entry in the catalog.
 * @param command - The command.
 * @param view - The player view.
 */
export function membersOrdered(
  entry: CatalogOrder,
  command: Readonly<Record<string, unknown>>,
  view: OrdersView,
): string[] {
  if (entry.command_type === SELL_TREASURE) {
    const sold = new Set(Array.isArray(command.item_ids) ? (command.item_ids as unknown[]) : []);
    return view.party.filter((member) => holdsInstance(member.inventory, sold)).map((member) => member.id);
  }
  return [memberOf(command, commandOrders(entry, false).member_field) ?? []].flat();
}

/**
 * Names the player character whose seat gives a party member's orders, or `null` when no player character does. The game
 * service says so in `ordered_by`: a player character's own ID, a retainer's employer, and the player character who
 * controls a companion.
 *
 * A retainer who deserts has none under a ruleset with a referee. While an encounter is open, the employer's seat still
 * gives their orders, because the round needs them and bxapi accepts only what gets the deserter away. With
 * `referee: "absent"` the deserter keeps the employer in `ordered_by`, so the rule is for tables with a referee and for
 * games with no referee that began on bxapi 0.24 or earlier. No item of mmacy/bxvtt#335 removes it.
 *
 * The person in the seat gives the orders. When there is no seat, or nobody in it, a referee does, and in a game with no
 * referee anyone who is here.
 *
 * @param view - The player view.
 * @param memberId - The party member who would act.
 * @returns The player character's ID, or `null` for a member the referee orders, for a party with no player character
 *   left, and for an ID that isn't in `party`.
 */
export function orderSeat(view: OrdersView, memberId: string): string | null {
  const member = view.party.find((candidate) => candidate.id === memberId);
  if (member === undefined) return null;
  if (member.ordered_by != null) return member.ordered_by;
  const deserter = member.retainer?.deserting === true && view.encounter != null;
  return deserter ? (member.retainer?.employer_id ?? null) : null;
}

/**
 * The user who gives a party member's orders: the one in the seat that {@link orderSeat} names. A referee may give
 * every member's orders and isn't counted here.
 *
 * @param view - The player view.
 * @param seats - The game's seats.
 * @param memberId - The party member who would act.
 * @returns The user's ID, or `null` when no player gives the orders.
 */
export function orderedBy(view: OrdersView, seats: readonly Seat[], memberId: string): string | null {
  const seat = orderSeat(view, memberId);
  return seat === null ? null : (seats.find((candidate) => candidate.member_id === seat)?.user_id ?? null);
}

/**
 * The party members whose orders a user gives as a player, in marching order: the player characters in their seats,
 * and the retainers and companions who take orders from those characters.
 *
 * @param view - The player view.
 * @param seats - The game's seats.
 * @param userId - The user.
 */
export function membersOrderedBy(view: OrdersView, seats: readonly Seat[], userId: string): string[] {
  return view.party
    .filter((member) => orderedBy(view, seats, member.id) === userId)
    .map((member) => member.id);
}

/** What decides who may give an order in a game with no referee: the party, who plays whom, and who is away. */
export interface OrdersQuestion {
  view: OrdersView;
  seats: readonly Seat[];
  /** Who plays each player character who waits in town (`GameState.waiting`). */
  waiting: readonly Seat[];
  /** The person who would give the order. */
  userId: string;
  /** Whether that person chose to step away. The other ways to be away end when they act. */
  steppedAway: boolean;
  /** Whether a person is away, for any reason. */
  isAway: (userId: string) => boolean;
  /** Whether the round has waited so long for a member that anyone here may give their orders in it. */
  waitedLong: (memberId: string) => boolean;
}

/** Whether a person may give an order, and why not. */
export type OrderRuling =
  | {
      allowed: true;
      /** The member's player, when the person stands in for them, or `null`. */
      standsInFor: string | null;
    }
  /** The person stepped away, so they give no orders for a member who isn't theirs. */
  | { allowed: false; because: 'stepped_away' }
  /** Someone who is here gives the member's orders. */
  | { allowed: false; because: 'played'; playerId: string }
  /** The person may give no living member's orders, so they don't act for the party. */
  | { allowed: false; because: 'no_member' | 'no_living_member' };

const YES: OrderRuling = { allowed: true, standsInFor: null };
const STEPPED_AWAY: OrderRuling = { allowed: false, because: 'stepped_away' };

/**
 * The member commands whose effect outlasts a player's absence, so nobody gives them in place of a player who is away.
 * {@link rulingOnLasting} decides about them. The game service knows nobody who is away, so this list stays.
 */
export const LASTING_COMMANDS: ReadonlySet<string> = new Set([
  'take_control',
  'dismiss_retainer',
  'leave_behind',
]);

/**
 * Decides whether a person may give a party member's orders. They may when they play the character whom the member takes
 * orders from. Anyone who is here may when nobody plays that character or the player is away, and in a round that has
 * waited long for the member. That last case opens a declaration, and on a grid every order.
 *
 * @param question - The game and the person.
 * @param memberId - The member, who is in the party.
 * @param declaring - Whether the order is a declaration for a round.
 */
export function rulingOnOrder(question: OrdersQuestion, memberId: string, declaring: boolean): OrderRuling {
  const { view, seats, userId } = question;
  const playerId = orderedBy(view, seats, memberId);
  if (playerId === userId) return YES;
  if (question.steppedAway) return STEPPED_AWAY;
  if (playerId === null) return YES;
  const inRound = declaring || view.encounter?.tactical != null;
  if (question.isAway(playerId) || (inRound && question.waitedLong(memberId)))
    return { allowed: true, standsInFor: playerId };
  return { allowed: false, because: 'played', playerId };
}

/**
 * The members whom a person has when they take the orders of one: every member of a player who is away, or that member
 * alone when nobody plays them or the round has waited long for them. It's empty when the member is the person's own, isn't
 * in the party, or isn't theirs to stand in for.
 *
 * @param question - The game and the person, in a battle on a grid.
 * @param memberId - The member.
 */
export function membersTakenWith(question: OrdersQuestion, memberId: string): string[] {
  const { view, seats, userId } = question;
  const playerId = orderedBy(view, seats, memberId);
  if (playerId === userId || !view.party.some((member) => member.id === memberId)) return [];
  if (!rulingOnOrder(question, memberId, false).allowed) return [];
  return playerId !== null && question.isAway(playerId)
    ? membersOrderedBy(view, seats, playerId)
    : [memberId];
}

/**
 * Decides whether a person may settle something about a member that lasts, such as letting a retainer go. They may when
 * they give the member's orders or nobody plays the member. Standing in for a player isn't enough.
 *
 * @param question - The game and the person.
 * @param memberId - The member, who is in the party.
 */
export function rulingOnLasting(question: OrdersQuestion, memberId: string): OrderRuling {
  const playerId = orderedBy(question.view, question.seats, memberId);
  if (playerId === question.userId) return YES;
  if (playerId !== null) return { allowed: false, because: 'played', playerId };
  return question.steppedAway ? STEPPED_AWAY : YES;
}

/**
 * Decides whether a person may act for the whole party: anyone who may give a living member's orders outside a round,
 * also in place of a player who is away.
 *
 * @param question - The game and the person.
 */
export function rulingForParty(question: OrdersQuestion): OrderRuling {
  const { view, seats, userId } = question;
  const players = view.party
    .filter((member) => !member.conditions.includes('dead'))
    .map((member) => orderedBy(view, seats, member.id));
  if (players.includes(userId)) return YES;
  if (!players.some((playerId) => playerId === null || question.isAway(playerId)))
    return {
      allowed: false,
      because: view.party.some((member) => orderedBy(view, seats, member.id) === userId)
        ? 'no_living_member'
        : 'no_member',
    };
  return question.steppedAway ? STEPPED_AWAY : YES;
}

/**
 * Decides whether a person may bring back a character who waits in town. The person who played the character may, with or
 * without a living character in the party. Anyone who is here may when nobody played the character or that person has left
 * the game. As for {@link rulingOnLasting}, standing in for a player isn't enough.
 *
 * @param question - The game and the person.
 * @param characterId - The character, by `AwayView.id`.
 */
export function rulingOnRejoin(question: OrdersQuestion, characterId: string): OrderRuling {
  const playerId = question.waiting.find((seat) => seat.member_id === characterId)?.user_id ?? null;
  if (playerId === question.userId) return YES;
  if (playerId !== null) return { allowed: false, because: 'played', playerId };
  return question.steppedAway ? STEPPED_AWAY : YES;
}

/**
 * Decides whether a person may send a command that orders no member of the party. They act for the party, except that:
 *
 * - {@link RECRUIT_COMMANDS} are open to a person with no living character.
 * - {@link REJOIN} is for the person who played the character ({@link rulingOnRejoin}).
 * - {@link LEAVE_ADVENTURE} is open to anyone who is here, because nobody acts for a party in which nobody lives.
 *
 * @param question - The game and the person.
 * @param commandType - The command.
 * @param characterId - The character whom {@link REJOIN} brings back.
 */
export function rulingOnPartyCommand(
  question: OrdersQuestion,
  commandType: string,
  characterId = '',
): OrderRuling {
  if (commandType === REJOIN) return rulingOnRejoin(question, characterId);
  if (commandType === LEAVE_ADVENTURE) return question.steppedAway ? STEPPED_AWAY : YES;
  const ruling = rulingForParty(question);
  if (ruling.allowed || !RECRUIT_COMMANDS.has(commandType)) return ruling;
  return question.steppedAway ? STEPPED_AWAY : YES;
}

/**
 * Decides whether a person may send a command that names a member, for that member.
 *
 * @param question - The game and the person.
 * @param commandType - The command.
 * @param memberId - The member, who is in the party.
 */
export function rulingOnMember(question: OrdersQuestion, commandType: string, memberId: string): OrderRuling {
  if (commandType === PURCHASE_HEALING) {
    const party = rulingForParty(question);
    if (party.allowed) return party;
  }
  return LASTING_COMMANDS.has(commandType)
    ? rulingOnLasting(question, memberId)
    : rulingOnOrder(question, memberId, false);
}

/**
 * Decides whether a person may send a command that isn't a referee's: they may give the orders of every member it
 * orders, or act for the party when it orders nobody.
 *
 * @param question - The game and the person.
 * @param entry - The command's entry in the catalog.
 * @param command - The command. Every member it names is in the party.
 * @returns The ruling, and the member or the waiting character it is about, or `null` for the party. The person stands in
 *   for a player only when the command orders nobody but that player's members.
 */
export function rulingOnCommand(
  question: OrdersQuestion,
  entry: CatalogOrder,
  command: Readonly<Record<string, unknown>>,
): { ruling: OrderRuling; memberId: string | null } {
  const members = membersOrdered(entry, command, question.view);
  if (members.length === 0) {
    const returning = entry.command_type === REJOIN ? (memberOf(command, 'character_id') ?? null) : null;
    return {
      ruling: rulingOnPartyCommand(question, entry.command_type, returning ?? undefined),
      memberId: returning,
    };
  }
  const players = new Set<string | null>();
  for (const memberId of members) {
    const ruling = rulingOnMember(question, entry.command_type, memberId);
    if (!ruling.allowed) return { ruling, memberId };
    players.add(ruling.standsInFor);
  }
  const [player = null] = players;
  return { ruling: { allowed: true, standsInFor: players.size === 1 ? player : null }, memberId: null };
}
