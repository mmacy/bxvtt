import { z } from 'zod';
import { ActedFirst } from './activities';

/**
 * Every problem `code` the bxvtt server returns, with the HTTP status it comes with. A client branches on
 * `code`, never on `detail`. Codes marked "from bxapi" pass bxapi's problem through with its extra members.
 */
export const PROBLEM_CODES = {
  /** 400: the body isn't JSON, or a query parameter is malformed. */
  bad_request: 400,
  /** 401: the request has no user token, or the token is unknown. */
  unauthorized: 401,
  /**
   * 401: the token was this member's, but a referee let the member back in from another browser, which got a new
   * token and ended every other sign-in. A retired token never works again. Tell the person they are signed in elsewhere now.
   */
  token_retired: 401,
  /**
   * 401: the token was this browser's, and the user signed the browser out from another one, or signed in at one browser too
   * many while this one was unused longest. In the second case `limit` has the most browsers a user can be signed in at. The
   * token never works again. A return link signs the browser in again.
   */
  signed_out_elsewhere: 401,
  /** 403: the user isn't allowed to do this, for example a player sending another member's command. `detail` says why. */
  forbidden: 403,
  /** 403: only a referee of this table may do this. */
  referee_required: 403,
  /** 403: the request would show the user to someone else, and the user has no name yet. */
  name_required: 403,
  /** 403: creating a table, or adding or rolling an adventure, needs the host key, and the request had none or a wrong one. */
  host_key_required: 403,
  /** 403: a player sent a referee command. Extra member: `command_type`. */
  referee_command: 403,
  /**
   * 404: no resource the user can read has that ID, or no route has that path. Extra members: `resource`, `id`. For a
   * question that the person who asked it cancelled, `name` is that person.
   */
  not_found: 404,
  /** 404: the invite code matches no table. */
  invite_invalid: 404,
  /** 404: the return link is wrong, or its maker turned it off, made too many since, or deleted their profile. */
  return_link_invalid: 404,
  /** 405: the path exists, but not with that method. */
  method_not_allowed: 405,
  /**
   * 409: the change would leave a table without a referee: a demotion, or the only referee leaving or deleting their
   * user while others remain at the table.
   */
  last_referee: 409,
  /** 409: the table is playing a game, so the lobby can't change. End the game first. */
  game_active: 409,
  /** 409: the table has no game in progress. */
  no_game: 409,
  /**
   * 410: the table is playing a game that bxapi no longer has, for example because bxapi's database was reset.
   * Waiting doesn't help. A referee can end the game, which returns the table to its lobby with its saves, or
   * delete the table, and a player can leave it. `GameSummary.missing` is `true` for such a table.
   */
  game_missing: 410,
  /**
   * 502: bxapi has the game but can't read it, for example because its rules engine was updated since. Waiting doesn't
   * help. Only in a `no_referee` game, where the members can restore a save. `GameSummary.unreadable` is `true` for
   * such a game. At a `refereed` table, the same failure answers `bxapi_error`.
   */
  game_unreadable: 502,
  /** 409: the character is already on the roster, or already in the game when a referee adds it. */
  duplicate_character: 409,
  /** 409: the roster is empty, so a game can't start. */
  roster_empty: 409,
  /**
   * 409: the game moved on since the client's `expected_revision`, or the table has another game than the order's
   * `game_number`. Extra member: `revision`, unless the table is in its lobby. The server pushes the new state. In a game with no referee, `acted_first` says whose command came first, when it was someone else's.
   */
  revision_conflict: 409,
  /**
   * 409: the walk that the command is a step of is over. Extra members: `stopped_by`, the user who stopped it, or
   * `acted_first`, the command of someone else that ended it. Neither is there when the walk ended in another way.
   */
  walk_stopped: 409,
  /** 409: a notes edit started from an old version. Extra member: `notes`, the current document. */
  stale_version: 409,
  /** 409: the party isn't in a battle, so there's no round to declare for. */
  not_in_battle: 409,
  /** 409: the member doesn't have to declare this round. */
  not_a_declarer: 409,
  /** 409: some declarers have no declaration yet, and only a referee can resolve the round early. Extra member: `missing`. */
  declarations_incomplete: 409,
  /** 409: `resolve_battle_round` goes through the declarations routes, not the command route. */
  use_declarations: 409,
  /**
   * 409: a character was already created from that ability roll, or the roll was closed: the user created a
   * character from another roll at the table, or discarded this sub-par roll with a sub-par restart. bxapi returns
   * the same code for a roll it has used.
   */
  ability_roll_used: 409,
  /**
   * 409: the player rolled hit points from this ability roll for another class, which fixes the class for the
   * roll. Extra member: `class_id`, the class the hit points were rolled for. Use it, or roll new ability scores.
   */
  ability_roll_locked: 409,
  /**
   * 409: the user already has as many open ability rolls at the table as its reroll limit allows (one roll, plus
   * `ability_score_rerolls` rerolls). Create a character from the newest roll. Extra members:
   * `ability_score_rerolls`, the table's limit, and `roll_id`, the user's newest open roll at the table, which
   * `GET /api/ability-rolls/{roll_id}` reads.
   */
  ability_rerolls_used: 409,
  /**
   * 409: the ability roll is open but isn't the user's newest open roll at its table, because the user rolled
   * again since. Only the newest open roll can make a character. Extra member: `roll_id`, the user's newest open
   * roll at the table.
   */
  ability_roll_superseded: 409,
  /** 409: the request needs the hit points rolled first, such as rolling the starting gold. */
  hit_points_not_rolled: 409,
  /**
   * 409: the request buys or equips items from an ability roll whose starting gold the player hasn't rolled, so
   * its answer would reveal the gold. Roll the gold first.
   */
  gold_not_rolled: 409,
  /** 409 (from bxapi): a document is newer than bxapi's osrlib. */
  version_unsupported: 409,
  /** 409: bxapi kept the session locked, or the command's outcome is unknown after retries. Read the game state again. */
  session_busy: 409,
  campaign_refused: 409,
  campaign_conflict: 409,
  campaign_busy: 409,
  hand_off_refused: 409,
  session_in_campaign: 409,
  campaign_unreadable: 500,
  question_pending: 409,
  /** 403 (from bxapi): an adventure that comes with bxapi can't be deleted. */
  adventure_read_only: 403,
  /** 409: the rolled dungeon is unread, so a referee confirms reading its stocking first. */
  adventure_unread: 409,
  /** 409: the member is online now, so nobody needs to rejoin as them. The request, if any, has ended. */
  rejoin_member_online: 409,
  /**
   * 409: someone else's rejoin request for this member is already waiting, or this address has 3 requests
   * waiting. Wait for one to end. Asking again from the same address for the same member replaces its request.
   */
  rejoin_pending: 409,
  /** 409: the rejoin request isn't pending anymore: it was decided, it expired, or it was cancelled. */
  rejoin_not_pending: 409,
  /**
   * 409: no referee could approve the request: the member is the table's only referee, and a referee can't approve
   * their own request. The host keeps their sign-in by opening the server at `http://127.0.0.1:<port>`.
   */
  rejoin_no_approver: 409,
  /** 409: someone already asked to restore a save of this game, and the question is open. */
  restore_pending: 409,
  /** 413: the request body or WebSocket message is too large. */
  content_too_large: 413,
  /** 415: the request body isn't JSON. */
  unsupported_media_type: 415,
  /** 422: the body or query doesn't match the route's schema. Extra member: `errors`, each with `path` and `message`. */
  validation_error: 422,
  /** 422: the command type isn't one bxapi knows. Extra member: `command_type`. */
  unknown_command: 422,
  /**
   * 422 (from bxapi): a document or value is malformed, such as a dice expression bxapi can't parse. When the game
   * service refuses an adventure or a save, `detail` says who fixes the file, and the extra member `engine_detail`
   * holds the game service's own message, at most 1,000 characters, for the person who fixes it. A file that a person
   * adds to their own adventures has the extra members `reason` and `problem_count` instead, and no `engine_detail`,
   * because that message can name rooms.
   */
  content_invalid: 422,
  /** 422 (from bxapi): character choices break a rule. Extra members: `rejections`, or `field`, `index`, and `id`. */
  character_invalid: 422,
  /**
   * 422 (from bxapi): the roster's characters can't form a party, or the game's party is full, which
   * includes dead members until a referee removes them, so no one can be added. `detail` says which.
   */
  party_invalid: 422,
  /** 429: too many requests from this address or person. The `Retry-After` header and the `retry_after` member give the seconds to wait. */
  rate_limited: 429,
  /** 500: a bug in bxvtt. The server logs the cause. */
  internal_error: 500,
  /** 502: bxapi answered with an error that bxvtt didn't expect. */
  bxapi_error: 502,
  /**
   * 502: bxapi can't load the save to restore, because its rules engine was updated after the save was made and
   * refuses the save's stored state. Trying again doesn't help. Restore a newer save, or start a new game.
   */
  save_unreadable: 502,
  /** 503: a game with no referee couldn't save the current moment before a restore, so it restored nothing. Try again. */
  restore_not_saved: 503,
  /** 503: bxvtt can't reach bxapi. Start bxapi and try again. */
  bxapi_unavailable: 503,
  /**
   * 503: bxapi answers, but its rules engine is older than bxvtt needs, so the server serves no game: no command,
   * declaration, or game state. The host updates bxapi and restarts it. `GET /api/health` states the versions.
   */
  bxapi_outdated: 503,
  /**
   * 507: bxapi's storage for bxvtt is full, so nothing new can be stored: no character, game, command, or save.
   * Waiting doesn't help. Extra members: `used_bytes` and `max_bytes`. A referee frees space by deleting old
   * tables and saves, and the host can raise the limit with bxapi's `BXAPI_MAX_CLIENT_BYTES`.
   */
  bxapi_storage_full: 507,
  /**
   * 502, 503, or 504, made by the SDK rather than the server: something between the browser and the bxvtt
   * server, such as the Vite proxy or a tunnel, answered with an error page instead of a problem document,
   * usually because the bxvtt server is down. `status` is the status the proxy sent.
   */
  server_unavailable: 503,
  /**
   * Made by the SDK rather than the server: a response the SDK expected to be JSON wasn't, such as an HTML page
   * where an API response belongs. `status` is the response's status.
   */
  invalid_response: 502,
} as const;

/** A stable problem code. */
export type ProblemCode = keyof typeof PROBLEM_CODES;

/** A list of the problem codes, for a zod enum. */
const PROBLEM_CODE_LIST = Object.keys(PROBLEM_CODES) as [ProblemCode, ...ProblemCode[]];

/** A stable problem code, as a zod schema. */
export const ProblemCodeSchema = z.enum(PROBLEM_CODE_LIST);

/**
 * Why the server refused, where one code covers causes that a client words apart. A problem has a `reason` only for these
 * causes and for a file that a person adds (`RefusedAdventureReason`). A client that doesn't know a reason goes by `code`.
 */
export const ProblemReason = z.enum([
  /** `content_invalid`: the game service refuses the game's adventure, which a person added from a file. */
  'adventure_added',
  /** `content_invalid`: the game service refuses the game's adventure, which a person rolled. */
  'adventure_rolled',
  /** `content_invalid`: the game service refuses the game's adventure, which is included with bxvtt. The host fixes it. */
  'adventure_included',
  /** `content_invalid`: the game service refuses a dungeon that the game just rolled, so nothing was added. */
  'roll_refused',
  /** `host_key_required`: the request had no key. `act` has what needs it. */
  'key_missing',
  /** `host_key_required`: the request's key is wrong. `act` has what needs the right one. */
  'key_wrong',
  /** `forbidden`: only the person whose game it is may do it. `name` has the person's name, and `act` has what they may do. */
  'starter_only',
  /** `forbidden` or `validation_error`: a request that no screen offers, so no sentence says more. */
  'not_offered',
  /** `validation_error`: the person who would get the character has left the game. `name` has their name, or `null`. */
  'person_gone',
  /** `validation_error`: this server doesn't accept a `seed` when a game with no referee begins. */
  'seed_not_allowed',
  /** `forbidden`: another person plays the character in a game. `name`, `character`, and `game` have the names. */
  'played_in_game',
  /** `forbidden`: the party has fewer places than the request asks for. `places` has how many are left. */
  'party_room',
  /** `content_too_large`: the map has as many marks as the server keeps. */
  'marks_full',
  /** `rate_limited`: the person rolls characters too quickly. */
  'rolling_fast',
  /** `rate_limited`: the person starts or stops walks too quickly. */
  'acting_fast',
  /** `rate_limited`: the return link doesn't work, and the address has sent many of those. A wait doesn't change that. */
  'return_link_invalid',
  /** `rate_limited`: the server doesn't have the sign-in, and the address has sent many of those. A wait doesn't change that. */
  'unauthorized',
  /** `rate_limited`: the return link works, and the person has opened it too often in a short while. */
  'return_link_fast',
]);
/** Why the server refused, where one code covers causes that a client words apart. */
export type ProblemReason = z.infer<typeof ProblemReason>;

/** What a refused request would have done, for a refusal whose words depend on it. */
export const ProblemAct = z.enum([
  'create_table',
  'start_game',
  'go_on',
  'add_adventure',
  'roll_dungeon',
  'remove_person',
  'delete_game',
]);
/** What a refused request would have done. */
export type ProblemAct = z.infer<typeof ProblemAct>;

/** The numbers of a `dice_out_of_range` error: what the dice can roll, and what the field accepts. */
export const DiceLimits = z.object({
  /** The highest total the dice can roll. */
  highest: z.number(),
  /** The most that `highest` may be. */
  limit: z.number(),
  /** The least that `highest` may be, or `null` when the field has no minimum. */
  minimum: z.number().nullable(),
});
/** The numbers of a `dice_out_of_range` error. */
export type DiceLimits = z.infer<typeof DiceLimits>;

/**
 * One validation error: where in the request it is and what is wrong. An error about a command's dice has a `type`:
 * `dice_invalid` for an expression that bxapi can't read, and `dice_out_of_range`, with `ctx`, for one that rolls more
 * or less than the field accepts. `diceIssueText` from `@bxvtt/shared/text` words both. No other error has a `type`.
 */
export const ValidationIssue = z.object({
  path: z.array(z.union([z.string(), z.number()])),
  message: z.string(),
  type: z.enum(['dice_invalid', 'dice_out_of_range']).optional(),
  ctx: DiceLimits.optional(),
});
/** One validation error. */
export type ValidationIssue = z.infer<typeof ValidationIssue>;

/**
 * An RFC 9457 problem document, sent with the media type `application/problem+json` for every error. A client
 * reads `code` and ignores members it doesn't know. The optional members appear only with the codes that
 * {@link PROBLEM_CODES} lists for them.
 */
export const Problem = z.looseObject({
  type: z.literal('about:blank'),
  title: z.string(),
  status: z.number().int(),
  code: z.string(),
  detail: z.string(),
  request_id: z.string().optional(),
  errors: z.array(ValidationIssue).optional(),
  resource: z.string().optional(),
  id: z.unknown().optional(),
  revision: z.number().int().optional(),
  acted_first: ActedFirst.optional(),
  stopped_by: z.string().optional(),
  retry_after: z.number().int().optional(),
  limit: z.number().int().optional(),
  used_bytes: z.number().optional(),
  max_bytes: z.number().nullable().optional(),
  command_type: z.string().optional(),
  missing: z.array(z.string()).optional(),
  rejections: z
    .array(z.looseObject({ code: z.string(), params: z.record(z.string(), z.unknown()) }))
    .optional(),
  field: z.string().optional(),
  index: z.number().int().optional(),
  class_id: z.string().optional(),
  ability_score_rerolls: z.number().int().optional(),
  roll_id: z.string().nullable().optional(),
  engine_detail: z.string().optional(),
  /** A {@link ProblemReason} or a `RefusedAdventureReason`. */
  reason: z.string().optional(),
  problem_count: z.number().int().optional(),
  /**
   * `true` when the request was about a game with no referee, so `detail` and a client's own words name no referee and no
   * table. The server sends it only to someone who is in the game or holds its invite, and for the routes that only such
   * games use.
   */
  no_referee: z.boolean().optional(),
  act: ProblemAct.optional(),
  /** The name of the person that the refusal is about, or `null` when the server has none. */
  name: z.string().nullable().optional(),
  character: z.string().optional(),
  /** The name of the game that the refusal is about. */
  game: z.string().optional(),
  places: z.number().int().optional(),
});
/** An RFC 9457 problem document. */
export type Problem = z.infer<typeof Problem>;
