import { z } from 'zod';
import type { AdventureInfo, UnknownField } from '../bxapi';
import { Timestamp, UserId, displayString } from './common';

export type { AdventureInfo, UnknownField };

/** The most characters of a map's name in bxapi. An emoji counts once here, as it does there. */
export const MAP_NAME_MAX = 200;

/**
 * The name of the map of the wilderness that a party crosses in an adventure, which can be empty, or `null` for an
 * adventure with no map. A copy without the field reads as `null`.
 */
const MapName = z.string().max(MAP_NAME_MAX).nullable().default(null);

/**
 * Where an adventure comes from: `builtin` adventures come with bxapi, `sample` adventures are the documents in
 * the repository's `adventures/` directory, `uploaded` adventures are documents a referee of the table
 * uploaded, and `rolled` adventures are dungeons a referee of the table rolled with bxapi's generator.
 */
export const AdventureSource = z.enum(['builtin', 'sample', 'uploaded', 'rolled']);
/** Where an adventure comes from. */
export type AdventureSource = z.infer<typeof AdventureSource>;

/**
 * How much text an adventure's author wrote for the referee, counted from its document. `sections` counts the
 * adventure's `referee_sections`. `npcs` and `factions` count its `roster` entries of each `kind`. `rooms` counts the
 * areas of every level of every dungeon, and `rooms_with_notes` counts those whose `referee_notes` has text.
 */
export const RefereeTextCounts = z.object({
  sections: z.number().int().nonnegative(),
  npcs: z.number().int().nonnegative(),
  factions: z.number().int().nonnegative(),
  rooms: z.number().int().nonnegative(),
  rooms_with_notes: z.number().int().nonnegative(),
});
/** How much text an adventure's author wrote for the referee. */
export type RefereeTextCounts = z.infer<typeof RefereeTextCounts>;

/**
 * One adventure a table can play. `id` is what `POST /api/tables/{table_id}/game` takes as `adventure_id`: a
 * bxapi ID for a built-in or uploaded adventure, and `sample:<file name>` for a sample, which the server uploads
 * to bxapi the first time a table plays it. `info` is bxapi's adventure info. A player's copy has an empty
 * description, no hooks, no party recommendation, and an empty town, and its dungeons keep only `id` and `name`. The
 * `size` is missing from a player's copy, and from the listing of a game whose adventure the table no longer has.
 * `map_name` is the name of its map, which can be empty, or `null` for an adventure with no map.
 *
 * A referee's copy of a `rolled` adventure also has `unread`, true until a referee reads its stocking or a game
 * starts on it, and `setting_name`, the rolled setting's name before any parenthesis, which is `null` while the
 * dungeon is unread. A player's copy never has either field.
 *
 * A referee's copy of a `builtin`, `sample`, or `uploaded` adventure also has `referee_text`, the counts of the text
 * its author wrote for the referee. It's missing while the counts are unknown, because the server hasn't read the
 * document or couldn't, and that isn't the same as counts of 0. A `rolled` adventure, which has only the stocking, and a
 * player's copy never have it.
 */
export const AdventureListing = z.object({
  id: z.string(),
  source: AdventureSource,
  info: z.custom<Omit<AdventureInfo, 'size'> & Partial<Pick<AdventureInfo, 'size'>>>(),
  map_name: MapName,
  uploaded_by: UserId.nullable(),
  uploaded_at: Timestamp.nullable(),
  unread: z.boolean().optional(),
  setting_name: z.string().nullable().optional(),
  referee_text: RefereeTextCounts.optional(),
});
/** One adventure a table can play. */
export type AdventureListing = z.infer<typeof AdventureListing>;

/** Response of `GET /api/tables/{table_id}/adventures`: built-in adventures, then samples, then uploads. */
export const AdventureList = z.object({ items: z.array(AdventureListing) });
/** Response of `GET /api/tables/{table_id}/adventures`. */
export type AdventureList = z.infer<typeof AdventureList>;

/**
 * An adventure document, as osr-forge and osr-editor write it: an envelope with `kind`, `schema_version`,
 * `engine_version`, and `payload`. The server checks only that it's a JSON object, and bxapi validates it.
 */
export const AdventureDocument = z.looseObject({
  kind: z.string(),
});
/** An adventure document. */
export type AdventureDocument = z.infer<typeof AdventureDocument>;

/** The most problems a refused adventure lists, which is as many as bxapi lists. */
export const ADVENTURE_PROBLEMS_MAX = 20;

/**
 * One problem in an adventure file that the game service refused. `place` names where the problem is, in the words
 * of the file's author, such as `The Cellar, level 1 “The Oil Store”, room “Oil store”, referee notes`, and is
 * `null` for a problem with the adventure as a whole. `message` is the game service's message for the problem.
 */
export const AdventureProblem = z.object({
  place: z.string().nullable(),
  message: z.string(),
});
/** One problem in an adventure file that the game service refused. */
export type AdventureProblem = z.infer<typeof AdventureProblem>;

/**
 * Response of `POST /api/tables/{table_id}/adventures/validate`: bxapi's verdict. Only a referee can ask for it.
 *
 * A valid file comes with `referee_text`, the counts of the text its author wrote for the referee, as a referee's
 * adventure listing has them.
 *
 * `valid: false` comes with the `code` and `detail` that an upload would return. For `content_invalid`, `detail`
 * says who fixes the file, and `engine_detail` holds the game service's whole message as it sent it. When the file
 * doesn't fit the game's model of an adventure, `problems` lists the first 20 problems, each with its place, and
 * `problems_more` counts the problems the list leaves out. Any other refusal, such as a monster that the game
 * doesn't know, has no `problems`, and `engine_detail` alone describes it. For `version_unsupported`, a file made
 * for a newer version of the game service, `detail` says that the server host updates the game service, and
 * `engine_detail` holds the game service's message.
 */
export const AdventureValidation = z.union([
  z.object({
    valid: z.literal(true),
    adventure: z.custom<AdventureInfo>(),
    referee_text: RefereeTextCounts.optional(),
    unknown_fields: z.array(z.custom<UnknownField>()).optional(),
    unknown_field_count: z.number().int().optional(),
  }),
  z.object({
    valid: z.literal(false),
    code: z.string(),
    detail: z.string(),
    engine_detail: z.string().optional(),
    problems: z.array(AdventureProblem).max(ADVENTURE_PROBLEMS_MAX).optional(),
    problems_more: z.number().int().nonnegative().optional(),
    unknown_fields: z.array(z.custom<UnknownField>()).optional(),
    unknown_field_count: z.number().int().optional(),
  }),
]);
/** Response of `POST /api/tables/{table_id}/adventures/validate`. */
export type AdventureValidation = z.infer<typeof AdventureValidation>;

/** How big a rolled dungeon is: bxapi's `size`, which sets the number of levels and rooms. */
export const DungeonSize = z.enum(['small', 'medium', 'large']);
/** How big a rolled dungeon is. */
export type DungeonSize = z.infer<typeof DungeonSize>;

/** The longest name or town name, in characters, that a referee can give a rolled dungeon. */
export const ROLLED_NAME_MAX = 200;

/**
 * Body of `POST /api/tables/{table_id}/adventures/roll`: roll a dungeon with bxapi's generator. Referee only.
 * `name` is empty to name the dungeon after its rolled setting. `town` names the base town. `setting` is the `id`
 * of a row of `settings` in `GET /api/rules/tables/dungeon-design`, or `null` to let the dice choose. With
 * `unread: true` the server adds the dungeon to the table at once and sends nobody its document or stocking.
 */
export const RollDungeonRequest = z.strictObject({
  name: z.union([z.string().trim().length(0), displayString(ROLLED_NAME_MAX)]).default(''),
  town: displayString(ROLLED_NAME_MAX),
  size: DungeonSize.default('small'),
  top_level: z.number().int().min(1).max(100).default(1),
  setting: z.string().min(1).max(64).nullable().default(null),
  unread: z.boolean().default(false),
});
/** Body of `POST /api/tables/{table_id}/adventures/roll`. */
export type RollDungeonRequest = z.input<typeof RollDungeonRequest>;

/** What the dice put in a room of a rolled dungeon. `lair` is the level's lair. */
export const StockingContents = z.enum(['empty', 'monster', 'special', 'trap', 'lair']);
/** What the dice put in a room of a rolled dungeon. */
export type StockingContents = z.infer<typeof StockingContents>;

/**
 * The longest ID, name, or dice expression in a stocking, in characters. The other bounds of a stocking follow
 * bxapi's generator, which rolls at most 10 levels of at most 64 rooms.
 */
export const STOCKING_TEXT_MAX = 200;

/** One kind of monster in a room of a rolled dungeon: a fixed count or the dice for it. */
export const StockingMonster = z.object({
  template_id: z.string().max(STOCKING_TEXT_MAX),
  count_fixed: z.number().int().nullable(),
  count_dice: z.string().max(STOCKING_TEXT_MAX).nullable(),
});
/** One kind of monster in a room of a rolled dungeon. */
export type StockingMonster = z.infer<typeof StockingMonster>;

/**
 * One room of a rolled dungeon, as the generator stocked it. `name` is the area's name in the document. `trap_example`
 * is the SRD's example trap for a trap room. `hidden` is true for a room whose only way in is a secret door.
 */
export const StockingRoom = z.object({
  area_id: z.string().max(STOCKING_TEXT_MAX),
  name: z.string().max(STOCKING_TEXT_MAX),
  contents: StockingContents,
  monsters: z.array(StockingMonster).max(20),
  npc_party: z.boolean(),
  treasure: z.boolean(),
  trap_example: z
    .object({ id: z.string().max(STOCKING_TEXT_MAX), name: z.string().max(STOCKING_TEXT_MAX) })
    .nullable(),
  hidden: z.boolean(),
});
/** One room of a rolled dungeon. */
export type StockingRoom = z.infer<typeof StockingRoom>;

/** One level of a rolled dungeon, its rooms in the document's area order. */
export const StockingLevel = z.object({
  number: z.number().int(),
  rooms: z.array(StockingRoom).max(64),
});
/** One level of a rolled dungeon. */
export type StockingLevel = z.infer<typeof StockingLevel>;

/**
 * The stocking of a rolled dungeon: the referee's sheet of what the dice put in each room. The server builds it
 * from bxapi's generator response and stores it beside the table's adventure. Only a referee receives it.
 */
export const Stocking = z.object({
  setting: z.object({ id: z.string().max(STOCKING_TEXT_MAX), name: z.string().max(STOCKING_TEXT_MAX) }),
  dungeon_id: z.string().max(STOCKING_TEXT_MAX),
  levels: z.array(StockingLevel).max(10),
});
/** The stocking of a rolled dungeon. */
export type Stocking = z.infer<typeof Stocking>;

/**
 * A rolled dungeon: its adventure document and its stocking. The response of a roll that isn't unread, of
 * `GET .../adventures/{adventure_id}/stocking`, and of `POST .../adventures/{adventure_id}/read`, and the body of
 * `POST /api/tables/{table_id}/adventures/rolled`. Referee only.
 *
 * The response of a roll has a `seal`, which shows the server that the document comes back unchanged. On a server with a
 * host key, a dungeon with no seal, or with one from before the server restarted, needs the key.
 */
export const RolledDungeon = z.object({
  document: AdventureDocument,
  stocking: Stocking,
  seal: z.string().max(100).optional(),
});
/** A rolled dungeon. */
export type RolledDungeon = z.infer<typeof RolledDungeon>;

/** Response of `GET /api/tables/{table_id}/game/stocking`: the stocking of the game's adventure, or `null`. */
export const GameStocking = z.object({ stocking: Stocking.nullable() });
/** Response of `GET /api/tables/{table_id}/game/stocking`. */
export type GameStocking = z.infer<typeof GameStocking>;

/**
 * Where an adventure that a person can play comes from: `included` with the server, `added` by the person from a file,
 * or `rolled` by the person.
 */
export const PlayableSource = z.enum(['included', 'added', 'rolled']);
/** Where an adventure that a person can play comes from. */
export type PlayableSource = z.infer<typeof PlayableSource>;

/**
 * What stands in the way of an adventure when it is played with no referee, from the game service's review of it:
 *
 * - `unfinishable`: the review reports that the party can't finish the adventure. The count gives no cause.
 * - `not_checked`: it is too large for the game service to tell whether a party can finish it.
 * - `some_gaps`: it leaves some things to a referee, and neither of the others applies.
 *
 * The worst case that applies is the `verdict`. `needs_referee` is how many things need a referee. The review's other
 * counts and its findings never leave the server.
 */
export const AdventureCheck = z.discriminatedUnion('verdict', [
  z.strictObject({ verdict: z.literal('unfinishable') }),
  z.strictObject({ verdict: z.literal('not_checked'), needs_referee: z.number().int().nonnegative() }),
  z.strictObject({ verdict: z.literal('some_gaps'), needs_referee: z.number().int().positive() }),
]);
/** What stands in the way of an adventure when it is played with no referee. */
export type AdventureCheck = z.infer<typeof AdventureCheck>;

/**
 * An adventure that a person can start a game with no referee from, with only what a player may read before play. It
 * never says how many dungeons, levels, or rooms the adventure has, or what is on its map. `id` is what `POST /api/tables` takes as
 * `adventure_id`.
 */
export const PlayableAdventure = z.strictObject({
  id: z.string(),
  source: PlayableSource,
  name: z.string(),
  /** The author's text for the players, or `""`. */
  description: z.string(),
  /** The author's reasons for the party to go, as written. */
  hooks: z.array(z.string()),
  /** The levels and the number of characters that the adventure is for, or `null` when it states none. */
  party: z
    .strictObject({
      min_level: z.number().int(),
      max_level: z.number().int(),
      min_size: z.number().int().nullable(),
      max_size: z.number().int().nullable(),
    })
    .nullable(),
  /** How long the adventure is, or `null` until the server has read it from the game service. */
  size: z.enum(['small', 'medium', 'large']).nullable(),
  /** The file's one line of credit, as its author wrote it, or `""`. */
  author: z.string(),
  /** The file's one line about what the adventure is based on, or `""`. */
  based_on: z.string(),
  /** The licence text that has to go wherever the credit does, with its line breaks, or `""`. */
  license_notice: z.string(),
  /** The author's version of the file, in any form, or `""`. */
  document_version: z.string(),
  town: z.strictObject({ name: z.string(), description: z.string() }),
  /**
   * The name of the map that the party crosses, which can be empty, or `null` for an adventure with no map and for one
   * that the server hasn't read since it gained the field.
   */
  map_name: MapName,
  /** When the person added or rolled it, or `null` for an adventure that comes with the server. */
  added_at: Timestamp.nullable(),
  /** How many fields of the person's file the game ignores. 0 for an adventure that the person didn't add. */
  ignored_fields: z.number().int().nonnegative(),
  /**
   * Whether the party wins only once it's back in town after the last quest, which no screen tells the players in play.
   * `false` for an adventure that the person didn't add, and `null` until the server has read the quests.
   */
  wins_on_return: z.boolean().nullable(),
  /** What stands in its way with no referee, or `null` when nothing does or the server doesn't know. */
  check: AdventureCheck.nullable(),
});
/** An adventure that a person can start a game with no referee from. */
export type PlayableAdventure = z.infer<typeof PlayableAdventure>;

/**
 * An adventure in a list, without `license_notice`, whose length has no limit of its own. Read the adventure itself to
 * show its licence. `check` is the verdict alone, and `null` for `some_gaps`, which only the adventure's page shows.
 */
export const ListedAdventure = PlayableAdventure.omit({ license_notice: true, check: true }).extend({
  check: z.enum(['unfinishable', 'not_checked']).nullable(),
});
/** An adventure in a list. */
export type ListedAdventure = z.infer<typeof ListedAdventure>;

/** What the page of an invite code says about a game's adventure: the parts that a player may read before play. */
export const InvitedAdventure = PlayableAdventure.pick({
  name: true,
  description: true,
  hooks: true,
  party: true,
  size: true,
  author: true,
  based_on: true,
  license_notice: true,
  document_version: true,
  town: true,
});
/** What the page of an invite code says about a game's adventure. */
export type InvitedAdventure = z.infer<typeof InvitedAdventure>;

/**
 * The header that carries the server's host key on `POST /api/adventures` and `POST /api/adventures/roll`, whose bodies
 * have no place for it. The key is percent-encoded, as `encodeURIComponent` does it, because a header holds only ASCII.
 */
export const HOST_KEY_HEADER = 'x-host-key';

/**
 * Response of `GET /api/adventures`: the person's own adventures, newest first, and then the server's. Without a user
 * token, only the server's.
 */
export const PlayableAdventureList = z.strictObject({ items: z.array(ListedAdventure) });
/** Response of `GET /api/adventures`. */
export type PlayableAdventureList = z.infer<typeof PlayableAdventureList>;

/**
 * Response of `POST /api/adventures`. `added` is `false` when the person already has the adventure from the same file,
 * and `adventure` is then the one they have.
 */
export const AddedAdventure = z.strictObject({ adventure: PlayableAdventure, added: z.boolean() });
/** Response of `POST /api/adventures`. */
export type AddedAdventure = z.infer<typeof AddedAdventure>;

/**
 * Why `POST /api/adventures` refused a file with `content_invalid`: the file isn't an adventure (`not_adventure`), it's
 * one with problems that the game service found (`problems`), which `problem_count` counts, or the server doesn't store
 * one of its texts. Every reason about a text but `name_empty` comes with the server's `limit`: the most characters, or
 * the most hooks. When several apply, the server sends the first in this order.
 */
export const RefusedAdventureReason = z.enum([
  'not_adventure',
  'problems',
  'name_empty',
  'name_too_long',
  'description_too_long',
  'too_many_hooks',
  'hook_too_long',
  'town_too_long',
]);
/** Why `POST /api/adventures` refused a file. */
export type RefusedAdventureReason = z.infer<typeof RefusedAdventureReason>;

/**
 * Body of `POST /api/adventures/roll`: roll a dungeon for the person who asks. The fields are those of
 * {@link RollDungeonRequest} without `unread`, because nobody receives the dungeon's stocking.
 */
export const RollPlayableRequest = RollDungeonRequest.omit({ unread: true });
/** Body of `POST /api/adventures/roll`. */
export type RollPlayableRequest = z.input<typeof RollPlayableRequest>;
