import { CampaignState } from './campaigns';
import { z } from 'zod';
import {
  CharacterId,
  GameNumber,
  LIMITS,
  Role,
  TableId,
  Timestamp,
  UserColor,
  UserId,
  displayString,
} from './common';
import type { Ruleset } from './rulesets';
import { AbilityScoreRerolls, CreationRules, RulesetPatch } from './rulesets';

/**
 * Who may send party commands such as `move_party`. With `caller`, a referee or the caller. With `anyone`, a
 * referee or any member who has a seat.
 */
export const PartyControl = z.enum(['caller', 'anyone']);
/** Who may send party commands. */
export type PartyControl = z.infer<typeof PartyControl>;

/** A table's settings. Only a referee can change them. */
export const TableSettings = z.object({
  /** Who may send party commands. */
  party_control: PartyControl,
  /** The member who speaks for the party, or `null` for none. Defaults to the owner of the first seat. */
  caller_user_id: UserId.nullable(),
  /** Whether the server resolves a battle round as soon as every declarer has declared. */
  auto_resolve: z.boolean(),
  /** Whether the server saves the game by itself at meaningful moments. */
  autosave: z.boolean(),
  /**
   * The table's osrlib `Ruleset`, with every field. The server rolls ability scores, creates characters, and starts
   * games with it. A new table, and a table from before the ruleset setting, starts with the `standard` starting
   * ruleset from `GET /api/rulesets`.
   */
  ruleset: z.custom<Ruleset>(),
  /**
   * How many times a player may roll new ability scores at the table after the first roll, or `null` for no
   * limit. Defaults to 0.
   */
  ability_score_rerolls: AbilityScoreRerolls,
  /**
   * Whether a player may discard a roll that bxapi reports as sub-par and roll again without using a reroll.
   * Defaults to `false`.
   */
  sub_par_restart: z.boolean(),
});
/** A table's settings. */
export type TableSettings = z.infer<typeof TableSettings>;

/** A member of a table: a user and their role. */
export const Member = z.object({
  user_id: UserId,
  name: z.string(),
  color: UserColor,
  role: Role,
  joined_at: Timestamp,
});
/** A member of a table. */
export type Member = z.infer<typeof Member>;

/**
 * A profile whose place in a `no_referee` game a friend moved to another profile. What the profile wrote in the game stays
 * under its `user_id` and keeps its name.
 */
export const EarlierProfile = z.object({
  user_id: UserId,
  /** The member who has the place now, and may erase the profile's drawings and pins. */
  member_user_id: UserId,
  name: z.string(),
  color: UserColor,
});
/** A profile whose place in a `no_referee` game a friend moved to another profile. */
export type EarlierProfile = z.infer<typeof EarlierProfile>;

/**
 * One character on the table's roster, with the user who owns it. In the lobby the roster order is the marching
 * order. During a game, an entry with a `member_id` is in the game, and one without waits for a referee to add it.
 */
export const RosterEntry = z.object({
  id: z.string(),
  character_id: CharacterId,
  /**
   * The user whose character this is. In a `no_referee` game it is the user who plays the character when the game starts,
   * whom the character's owner may have chosen. A user who isn't in the table's `members` has left the game, and nobody
   * plays the character. Once a game runs, its seats say who plays each character.
   */
  owner_user_id: UserId,
  name: z.string(),
  class_id: z.string(),
  level: z.number().int(),
  added_at: Timestamp,
  /**
   * The creation rules the character was built under, recorded from its ability roll. `null` for a character
   * created before the server recorded them. A client compares them with the table's settings to see whether the
   * character was built under other rules.
   */
  creation_rules: CreationRules.nullable(),
  /**
   * Whether the character's ability scores were rolled at another table. `false` when they were rolled at this
   * table, and also when the server doesn't know where: a character created before the server recorded it, or one
   * whose table has since been deleted.
   */
  rolled_at_other_table: z.boolean(),
  /**
   * The party member this character became in the game now playing, such as `character-0003`, or `null` for a
   * character that isn't in the game: any entry in the lobby, a character who waits in town, and an entry that a player
   * put on the roster during a game for a referee to add. The server always sends it. Optional in the type so that older fixtures still
   * compile.
   */
  member_id: z.string().nullable().optional(),
  /**
   * `true` for a character whose member a referee removed from the game now playing, and who hasn't been added
   * since. It is `false` for a character in the game, for one that is waiting for a referee to add it, and for every
   * entry in the lobby. The roster still lists the entry, so a referee can bring the character back with
   * `POST /api/tables/{table_id}/game/members`. Starting or ending a game clears it. A restore sets it for the
   * characters that had left when the save was made. The server always sends it. Optional in the type so that older
   * fixtures still compile.
   */
  left_game: z.boolean().optional(),
  /**
   * The ID in the player view's `away` of a character who waits in town, such as `character-0003`, or `null` for any other
   * entry. Such an entry has no `member_id` and hasn't left the game, and the `rejoin` command brings the character back.
   * Optional in the type so that older fixtures still compile. This server always sends it.
   */
  away_member_id: z.string().nullable().optional(),
  /**
   * `true` for a character that the server made for this `no_referee` game (`POST /api/tables/{table_id}/roster/roll`).
   * It belongs to the game: it isn't in anyone's list of characters, and it goes when it's replaced, when it leaves the
   * roster, and when the game is deleted. Optional in the type so that older fixtures still compile. This server always
   * sends it.
   */
  ready_made: z.boolean().optional(),
});
/** One character on the lobby roster. */
export type RosterEntry = z.infer<typeof RosterEntry>;

/**
 * The kind of a table, which never changes. A `refereed` table has one or more referees. A `no_referee` table is a game
 * that nobody referees: every member has the role `player`, and nobody ever receives referee data.
 */
export const TableKind = z.enum(['refereed', 'no_referee']);
/** The kind of a table. */
export type TableKind = z.infer<typeof TableKind>;

/**
 * What a ready-made party of a `no_referee` game is unless a person asks for another size. The server works it out from
 * the party that the adventure states, so a client shows it and doesn't work it out again.
 */
export const ReadyMadeParty = z.object({
  /** How many characters it has. */
  size: z.number().int(),
});
/** What a ready-made party of a `no_referee` game is by default. */
export type ReadyMadeParty = z.infer<typeof ReadyMadeParty>;

/**
 * Where the table is: in its `lobby`, or `playing` a game. A `no_referee` game is in the `lobby` until someone starts it,
 * never goes back, and is `finished` once it is won, lost, or left. Restoring a save takes a `finished` game back to `playing`.
 * A `refereed` table is never `finished`: its {@link GameSummary} says `ended`.
 */
export const TablePhase = z.enum(['lobby', 'playing', 'finished', 'between']);
/** Where the table is: in its lobby, playing a game, or finished. */
export type TablePhase = z.infer<typeof TablePhase>;

/**
 * How a `no_referee` game finished: `won` on victory, `lost` when nobody in the party stands, and `left` when the party
 * left its adventure before either.
 */
export const GameResult = z.enum(['won', 'lost', 'left']);
/** How a `no_referee` game finished. */
export type GameResult = z.infer<typeof GameResult>;

/**
 * The short facts about a table's current game, for a table list and a lobby header. The server sends a new
 * `table` message when `mode` or `ended` changes. For the revision, read the game state.
 */
export const GameSummary = z.object({
  session_id: z.string(),
  adventure_id: z.string().nullable(),
  adventure_name: z.string(),
  mode: z.string(),
  ended: z.boolean(),
  started_at: Timestamp,
  /**
   * `true` when the server found that bxapi no longer has the game, so the game can't be loaded until a referee
   * ends it or deletes the table (`game_missing`). It stays `false` while bxapi is only unreachable, which ends
   * by itself. Optional in the type so that older fixtures still compile. This server always sends it.
   */
  missing: z.boolean().optional(),
  /**
   * `true` when the server found that bxapi has the game but can't read it, so the game can't be loaded until the
   * members restore a save or the host recovers it (`game_unreadable`). Only in a `no_referee` game.
   */
  unreadable: z.boolean().optional(),
  /** How the game finished, or `null` while it goes on. Only in a `no_referee` game. */
  result: GameResult.nullable().optional(),
  /** When the game finished, or `null` while it goes on. Only in a `no_referee` game. */
  finished_at: Timestamp.nullable().optional(),
});
/** The short facts about a table's current game. */
export type GameSummary = z.infer<typeof GameSummary>;

/** One member of a party in a list, as the players see them. */
export const PartyMemberSummary = z.strictObject({
  name: z.string(),
  class_id: z.string(),
  /** The class's name to show, such as `Magic-User`. */
  class_name: z.string(),
  dead: z.boolean(),
});
/** One member of a party in a list. */
export type PartyMemberSummary = z.infer<typeof PartyMemberSummary>;

/**
 * What a `no_referee` game's card shows besides the rest of its {@link TableSummary}, whose `name` is the adventure's name
 * and whose `game` has the mode and the result. The place, the clock, and the party are from the last state of the game
 * that the server sent, so the list loads no game.
 */
export const GameCard = z.strictObject({
  /** The adventure, as an ID from `GET /api/adventures`. */
  adventure_id: z.string().nullable(),
  /** Everyone in the game, the user included, by when they joined. */
  people: z.array(z.strictObject({ user_id: UserId, name: z.string(), color: UserColor })),
  /** The party in marching order, the dead included. Before the start, the characters on the roster. */
  party: z.array(PartyMemberSummary),
  /** The name of the town or the dungeon where the party is, or `null` before the start. */
  place: z.string().nullable(),
  /** The rounds since the game began, or `null` before the start. */
  clock_rounds: z.number().int().nullable(),
  /** The hour of the day at which the clock read zero, or `null` when the game doesn't state it. */
  start_hour: z.number().int().nullable(),
  /**
   * When the user last played, or `null` when they never have. Being in the game while someone acts is playing, and
   * being away isn't, even when someone else gives the orders of the user's characters.
   */
  last_played_at: Timestamp.nullable(),
});
/** What a `no_referee` game's card shows. */
export type GameCard = z.infer<typeof GameCard>;

/**
 * A place in a `no_referee` game that a friend moved from the user to another profile. The user isn't in the game now. They
 * take the place back with `POST /api/tables/{table_id}/moved-place/take-back`, or say that the other browser is theirs with
 * `POST /api/tables/{table_id}/moved-place/accept`.
 */
export const MovedPlace = z.strictObject({
  table_id: TableId,
  /** The adventure's name. */
  name: z.string(),
  moved_at: Timestamp,
});
/** A place in a `no_referee` game that a friend moved from the user to another profile. */
export type MovedPlace = z.infer<typeof MovedPlace>;

/** A table in the list of the user's tables. */
export const CampaignTableSummary = z.object({
  unavailable: z.boolean().optional(),
  lasting: z.boolean().optional(),
  adventure_name: z.string().nullable().optional(),
  carry_on: z.enum(['ready', 'unknown', 'nobody']).optional(),
  id: TableId,
  name: z.string(),
  /** The kind of table. Optional in the type so that older fixtures still compile. This server always sends it. */
  kind: TableKind.optional(),
  role: Role,
  phase: TablePhase,
  member_count: z.number().int(),
  /**
   * How many members have a WebSocket open to the table right now, the same users that the table's
   * `presence` message lists. Optional in the type so that older fixtures still compile. This server always
   * sends it.
   */
  online_count: z.number().int().optional(),
  game: GameSummary.nullable(),
  /** What the game's card shows. Only in a `no_referee` game. */
  card: GameCard.optional(),
  created_at: Timestamp,
});
export type CampaignTableSummary = z.infer<typeof CampaignTableSummary>;

/** The current client runs with campaigns off. Every game it lists has an adventure. */
export const TableSummary = CampaignTableSummary.extend({
  card: GameCard.extend({ adventure_id: z.string() }).optional(),
});
/** A table in the list of the user's tables. */
export type TableSummary = z.infer<typeof TableSummary>;

/**
 * Everything about a table except the game state: members, settings, roster, and, for those who may read it, the
 * invite code.
 * The `table` WebSocket message carries the same object, built for each recipient's role, so a client replaces its
 * copy with each one.
 */
export const TableDetail = z.object({
  campaign: CampaignState.optional(),
  id: TableId,
  name: z.string(),
  /** The kind of table. Optional in the type so that older fixtures still compile. This server always sends it. */
  kind: TableKind.optional(),
  /**
   * The adventure that a `no_referee` game plays, as an ID from the server's own adventures, or `null` at a `refereed`
   * table. Optional in the type so that older fixtures still compile. This server always sends it.
   */
  adventure_id: z.string().nullable().optional(),
  /**
   * The ready-made party that `POST /api/tables/{table_id}/roster/roll` makes by default, or `null` at a `refereed`
   * table. Optional in the type so that older fixtures still compile. This server always sends it.
   */
  ready_made_party: ReadyMadeParty.nullable().optional(),
  /**
   * The invite code, grouped as `XXXXX-XXXXX-XXXXX-XXXXX`. Every member of a `no_referee` game who has a name receives
   * it, and one with no name receives it in the `table` message that follows the choice of a name. At a
   * `refereed` table the server sends it only to a referee and omits it for a player. A member who becomes a referee receives it in the next `table` message, and a referee who
   * becomes a player stops receiving it.
   */
  invite_code: z.string().optional(),
  phase: TablePhase,
  /**
   * The number of the game that the table plays, or of its lobby (see {@link GameNumber}). A restore and a start from the
   * lobby send it. Optional in the type so that older fixtures still compile. This server always sends it.
   */
  game_number: GameNumber.optional(),
  settings: TableSettings,
  members: z.array(Member),
  /**
   * The earlier profiles of people who came back to a `no_referee` game through a friend. The feed, drawings, pins, and notes
   * still name an earlier profile as their author. Missing when the game has none.
   */
  earlier_profiles: z.array(EarlierProfile).optional(),
  roster: z.array(RosterEntry),
  game: GameSummary.nullable(),
  /**
   * The game that someone made with `POST /api/tables/{table_id}/again`, when the user is in it, or `null`. Only in a
   * `no_referee` game.
   */
  next_game: z
    .strictObject({
      table_id: TableId,
      /** The person who started the next game. */
      user_id: UserId,
    })
    .nullable()
    .optional(),
  created_by: UserId,
  created_at: Timestamp,
});
/** Everything about a table except the game state. */
export type TableDetail = z.infer<typeof TableDetail>;

/**
 * A table with its invite code, as a referee receives it. `POST /api/tables` and
 * `POST /api/tables/{table_id}/invite-code` answer with this shape, except that a person with no name who creates a
 * `no_referee` game receives no code.
 */
export const RefereeTableDetail = TableDetail.extend({ invite_code: z.string() });
/** A table as a referee receives it, with the invite code. */
export type RefereeTableDetail = z.infer<typeof RefereeTableDetail>;

/** Response of `GET /api/tables`: the tables the user is a member of, most recently created first. */
export const TableList = z.object({
  items: z.array(TableSummary),
  /**
   * The user's places that moved, newest first, until the user takes each one back or accepts the move. Optional in the type
   * so that older fixtures still compile. This server always sends it.
   */
  moved: z.array(MovedPlace).optional(),
});
/** Response of `GET /api/tables`. */
export type TableList = z.infer<typeof TableList>;

/** The same response with campaigns enabled. Between adventures the card has a null adventure ID. */
export const CampaignTableList = TableList.extend({ items: z.array(CampaignTableSummary) });
export type CampaignTableList = z.infer<typeof CampaignTableList>;

/**
 * Body of `POST /api/tables`. Without a `kind`, the table is `refereed`: it has the `name` in the body, and the person
 * who creates it is its referee. A `no_referee` game takes an `adventure_id` from
 * `GET /api/adventures` and has that adventure's name, and the person who creates it is a player. `host_key` is
 * required for both kinds when the server sets `BXVTT_HOST_KEY`.
 */
export const CreateTableRequest = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('refereed').optional(),
    name: displayString(LIMITS.tableName),
    host_key: z.string().max(200).optional(),
  }),
  z.strictObject({
    kind: z.literal('no_referee'),
    adventure_id: z.string().min(1).max(200),
    host_key: z.string().max(200).optional(),
  }),
]);
/** Body of `POST /api/tables`. */
export type CreateTableRequest = z.infer<typeof CreateTableRequest>;

/**
 * Body of `POST /api/tables/{table_id}/again`. `host_key` is required when the server sets `BXVTT_HOST_KEY`, as for
 * {@link CreateTableRequest}.
 */
export const StartAgainRequest = z.strictObject({ host_key: z.string().max(200).optional() });
/** Body of `POST /api/tables/{table_id}/again`. */
export type StartAgainRequest = z.infer<typeof StartAgainRequest>;

/**
 * Body of `PATCH /api/tables/{table_id}`: rename the table, change settings, or both. At a `refereed` table only a
 * referee may. In a `no_referee` game any member may change `ruleset`, `ability_score_rerolls`, and `sub_par_restart`
 * before the game starts, and nobody may change the rest, `companion_control` and `referee` included. `ruleset` holds
 * only the rules to change, which the server merges into the table's ruleset. Each key must be a `Ruleset` field
 * and each value one that bxapi's `Ruleset` schema allows, or the server answers 422 `validation_error`. A change
 * of rules applies to the next ability roll and the next game. An ability roll keeps the rules it was made under.
 *
 * Turning `auto_resolve` on can resolve the round of the battle that is on, so a request that does needs `game_number`, as
 * an order does. No other change looks at it.
 */
export const UpdateTableRequest = z.strictObject({
  /** The game or the lobby that a change to `auto_resolve: true` is for (see {@link GameNumber}). */
  game_number: GameNumber.optional(),
  name: displayString(LIMITS.tableName).optional(),
  settings: z
    .strictObject({
      party_control: PartyControl.optional(),
      caller_user_id: UserId.nullable().optional(),
      auto_resolve: z.boolean().optional(),
      autosave: z.boolean().optional(),
      ruleset: RulesetPatch.optional(),
      ability_score_rerolls: AbilityScoreRerolls.optional(),
      sub_par_restart: z.boolean().optional(),
    })
    .optional(),
});
/** Body of `PATCH /api/tables/{table_id}`. */
export type UpdateTableRequest = z.infer<typeof UpdateTableRequest>;

/** Body of `POST /api/join`: join a table with its invite code. Case and dashes don't matter. */
export const JoinTableRequest = z.strictObject({
  invite_code: z.string().min(1).max(64),
});
/** Body of `POST /api/join`. */
export type JoinTableRequest = z.infer<typeof JoinTableRequest>;

/** Body of `PATCH /api/tables/{table_id}/members/{user_id}`: change a member's role. Referee only. */
export const UpdateMemberRequest = z.strictObject({
  role: Role,
});
/** Body of `PATCH /api/tables/{table_id}/members/{user_id}`. */
export type UpdateMemberRequest = z.infer<typeof UpdateMemberRequest>;

/** Body of `POST /api/tables/{table_id}/roster`: put one of your stored characters on the roster. */
export const AddRosterEntryRequest = z.strictObject({
  character_id: CharacterId,
});
/** Body of `POST /api/tables/{table_id}/roster`. */
export type AddRosterEntryRequest = z.infer<typeof AddRosterEntryRequest>;

/**
 * Body of `PUT /api/tables/{table_id}/roster`: the roster entry IDs in the new marching order. At a `refereed` table
 * only a referee may send it, and in a `no_referee` game any member may, before the game starts.
 */
export const ReorderRosterRequest = z.strictObject({
  entry_ids: z.array(z.string().min(1).max(64)).max(LIMITS.rosterPlaces),
});
/** Body of `PUT /api/tables/{table_id}/roster`. */
export type ReorderRosterRequest = z.infer<typeof ReorderRosterRequest>;

/**
 * Body of `PUT /api/tables/{table_id}/roster/{entry_id}/player`: who plays a character on the roster of a `no_referee`
 * game that hasn't started. The person who plays the character names another member of the game. When that person has
 * left the game, any member names themselves. A `refereed` table has no such route and answers `404 not_found`.
 */
export const SetRosterPlayerRequest = z.strictObject({
  user_id: UserId,
});
/** Body of `PUT /api/tables/{table_id}/roster/{entry_id}/player`. */
export type SetRosterPlayerRequest = z.infer<typeof SetRosterPlayerRequest>;

/**
 * Body of `PUT /api/tables/{table_id}/roster/{entry_id}/name`: a new name for a character on the roster of a
 * `no_referee` game that hasn't started. Only the owner of a stored character may send it, whoever plays the character. A
 * ready-made character has no owner, so the person who plays it may. A `refereed` table has no such route and answers
 * `404 not_found`.
 */
export const RenameRosterEntryRequest = z.strictObject({
  name: displayString(LIMITS.characterName),
});
/** Body of `PUT /api/tables/{table_id}/roster/{entry_id}/name`. */
export type RenameRosterEntryRequest = z.infer<typeof RenameRosterEntryRequest>;

/** A seed for tests, which only a server that allows seeds in games with no referee accepts. */
const Seed = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional();

/**
 * Body of `POST /api/tables/{table_id}/roster/roll`: make ready-made characters for a `no_referee` game that hasn't
 * started, played by the caller. Send one of these, or neither:
 *
 * - `size` fills the party until it has this many characters, whoever made them. A party that has them already gains
 *   none, so the same request twice makes one party. Without it, the size is the table's
 *   `ready_made_party.size`.
 * - `count` makes this many more, whatever the size of the party.
 */
export const RollPartyRequest = z
  .strictObject({
    size: z.number().int().min(1).max(LIMITS.rosterPlaces).optional(),
    count: z.number().int().min(1).max(LIMITS.rosterPlaces).optional(),
    seed: Seed,
  })
  .refine((body) => body.size === undefined || body.count === undefined, 'Send size or count, not both.');
/** Body of `POST /api/tables/{table_id}/roster/roll`. */
export type RollPartyRequest = z.infer<typeof RollPartyRequest>;

/**
 * Body of `POST /api/tables/{table_id}/roster/roll-again`: replace ready-made characters of a `no_referee` game that
 * hasn't started, each with a new one in the same place. `entry_id` names one roster entry. Without it, the server
 * replaces every ready-made character that the caller or nobody plays.
 */
export const RollAgainRequest = z.strictObject({
  entry_id: z.string().min(1).max(64).optional(),
  seed: Seed,
});
/** Body of `POST /api/tables/{table_id}/roster/roll-again`. */
export type RollAgainRequest = z.infer<typeof RollAgainRequest>;
