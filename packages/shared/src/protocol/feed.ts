import { z } from 'zod';
import type { RollResult } from '../bxapi';
import { LIMITS, Timestamp, UserId } from './common';
import type { GameEvent, PlayerView } from './game';
import type { Ruleset } from './rulesets';

/**
 * Who can read a feed entry: `everyone` at the table, `referees` only, or the `users` named in `to` (a
 * whisper, which its sender can read too).
 */
export const FeedVisibility = z.enum(['everyone', 'referees', 'users']);
/** Who can read a feed entry. */
export type FeedVisibility = z.infer<typeof FeedVisibility>;

/** The fields every feed entry has. `seq` increases with each entry of the table, and is the pagination cursor. */
const FeedEntryBase = z.object({
  seq: z.number().int(),
  created_at: Timestamp,
  /** The user who wrote the entry or sent the command, or `null` for the server. */
  user_id: UserId.nullable(),
  visibility: FeedVisibility,
  /** The recipients of a whisper. Empty for other visibilities. */
  to: z.array(UserId),
});

/** A chat message, or a whisper when `visibility` is `users`. */
export const ChatEntry = FeedEntryBase.extend({
  kind: z.literal('chat'),
  text: z.string(),
});

/**
 * A dice roll from a `/roll` or `/r` message. bxapi rolls it. A referee's secret roll (`/roll secret 1d20` or
 * `secret: true`) has `visibility: referees`.
 */
export const RollEntry = FeedEntryBase.extend({
  kind: z.literal('roll'),
  expression: z.string(),
  /** Text after the expression, such as `for initiative`. */
  comment: z.string(),
  total: z.number(),
  rolls: z.array(z.custom<RollResult>()),
  seed: z.number().int(),
  secret: z.boolean(),
});

/** What players called one monster group, or one monster by its group, when a feed entry was written. */
export const EntryLabel = z.object({
  /** What to call one of them: `goblin`. */
  label: z.string(),
  /** What to call several: `goblins`. */
  label_plural: z.string(),
  /** For a group, how many of it were alive when the entry was written. */
  count: z.number().int().optional(),
  /** For a group, the most it has had alive, so a group whose last member fell still reads as one or several. */
  size: z.number().int().optional(),
  /**
   * For a group, how many of it were alive before the command ran, from the player view. The text counts down
   * from it at each death in the entry's events, so each line reads singular or plural for the group as it stood
   * at that event. An entry stored before the server recorded it has none, and reads by `count` and `size` as before.
   */
  count_before: z.number().int().optional(),
  /**
   * For a monster, the group it was in before the command ran, from the player view, so a death in the entry's
   * events lowers that group's count. Missing for a group, and for an entry stored before the server recorded it.
   */
  group_id: z.string().optional(),
  /**
   * For a monster with `group_id` that was down before the command ran, `true`, so it counts again only when it
   * revives. Missing for a monster that was alive.
   */
  defeated_before: z.boolean().optional(),
  /**
   * For a living monster that the command moved to a new group, as when a cleric turns some of a group or the
   * runners leave helpless members behind, the group it was in after the command, from the player view. The text
   * moves it from `group_id` at the event that names the new group. Missing for a monster whose group didn't change.
   */
  group_after: z.string().optional(),
  /**
   * For a monster, its name in the encounter where the entry was written, such as `Goblin 2` or `Ogre`, from
   * `creatureNames`. Missing for a group, and for a monster that the player view no longer listed.
   */
  name: z.string().optional(),
});
/** What players called one monster group or monster. */
export type EntryLabel = z.infer<typeof EntryLabel>;

/**
 * The display names for the IDs in a game entry's events, as the reader could see them when the command ran, so
 * a client narrates the entry later as it read live: after the fight ended and the encounter left the player
 * view, or in a new browser. Pass it to `extendContextWithEntryNames` from `@bxvtt/shared/text`.
 *
 * Each record holds only the IDs that the entry's events name, except `groups`, which also holds every group of
 * the encounter open when the command ran, with its size, so a talk or the start of an encounter can name the
 * monsters. When the command ended the encounter, `groups` holds the groups open before it, without a count. A monster has its group's label as the player view showed it, such as `robed corpse`, never its
 * template's true name. An item has the name the party knew, so an unidentified magic item keeps its masked
 * name. The server reads every name from what a player can see, never from the referee view.
 */
export const EntryNames = z.object({
  /** Party member names by member ID: `character-0001` to `Brenna`. Retainers and companions have one too. */
  members: z.record(z.string(), z.string()),
  /**
   * The names of the people for hire in town, by applicant ID: `applicant-0001` to `Osk`. An entry written before
   * osrlib 2.35.0 has none. Optional in the type so that older fixtures and stored entries still parse.
   */
  applicants: z.record(z.string(), z.string()).optional(),
  /**
   * The IDs of the members the events name who were turned to stone before the command, from the player view, so the
   * line for a dismissed retainer says that the party leaves a statue behind. Missing when there are none.
   */
  petrified: z.array(z.string()).optional(),
  /**
   * The IDs of the members the events name whom the referee controlled when the command ran, before it or after it,
   * from the player view's `companions`. The players' copy of an event leaves out what would say what is on such a
   * member's sheet, so a client that shows a referee what the players read passes these to `redactForPlayers`. Missing
   * when there are none.
   */
  companions: z.array(z.string()).optional(),
  /** Group labels by group ID. */
  groups: z.record(z.string(), EntryLabel),
  /** The label of each monster's group, by monster ID (`monster-0003`) or NPC ID (`npc-0001`). */
  monsters: z.record(z.string(), EntryLabel),
  /**
   * What to call one of each item the events name, by item ID: the name in the player view's `item_names` from
   * after the command, or from before it for an item the command used up, sold, or left behind, and otherwise
   * the `display_name` of an `item_identified` event. An item that no player-visible source names has no entry,
   * and the text names it with a generic phrase.
   */
  items: z.record(z.string(), z.string()),
  /**
   * What to call two or more of each item in `items`, by item ID, from the same sources. An entry written
   * before osrlib 2.8 has none, and the text forms the plural itself. Optional in the type so that older
   * fixtures and stored entries still parse.
   */
  items_plural: z.record(z.string(), z.string()).optional(),
  /**
   * What to call each named valuable in `items` in the middle of a sentence, by item ID, from the player view's
   * `valuable_phrases` at the same moment as `items`. An entry written before osrlib 2.10.0 has none, and the
   * text words the name itself. Optional in the type so that older fixtures and stored entries still parse.
   */
  valuable_phrases: z.record(z.string(), z.string()).optional(),
  /**
   * Dungeon names by dungeon ID, for the dungeons the events name that the party has entered, as in the player
   * view's `dungeons`. Optional in the type so that older fixtures still compile.
   */
  dungeons: z.record(z.string(), z.string()).optional(),
  /**
   * Level names by `"{dungeon_id}:{level_number}"`, such as `"saltworks:2"` to `The Pan Halls`, for each level the
   * events name that is on the party's map, from the player view's `explored[].name` after the command. A level
   * whose author gave it no name has `""`. A level the party hasn't reached has no key, in either copy of the
   * entry. The server never reads a level's name from the adventure.
   *
   * For an entry written before the server recorded level names, the server fills this in when it serves an entry
   * of the table's current game, from the player view it holds, because a level's name never changes during a
   * game. An entry of an earlier game has none. Optional in the type so that older fixtures and stored entries
   * still parse.
   */
  levels: z.record(z.string(), z.string()).optional(),
  /**
   * The names of the towns where the party stood before and after the command, by the address of the town's hex:
   * `"0302"` to `Wethercote`. The address and the name are from the player view at that moment, so `at` in a
   * `hex_entered` event finds the town that the party reached. A command that starts in a town and stays there has that
   * one. Missing when the party stood in no town, in a game with no map, and on every entry written before the server
   * recorded it.
   */
  towns: z.record(z.string(), z.string()).optional(),
  /**
   * The name of the town that the player view named after the command (`town_name`): the one where the party is, or the
   * last one where it was. It's in every entry, with a map or without, so a line such as "Osric waits in Alder." keeps the
   * town that it was written about. Missing on an entry written before the server recorded it.
   */
  town: z.string().optional(),
  /**
   * The stance of the encounter open after the command, such as `hostile`, from the player view, so a talk that
   * changes nothing can say how the groups stay. Missing when no encounter is open, and for an entry stored before
   * the server recorded it.
   */
  stance: z.string().optional(),
});
/** The display names for the IDs in a game entry's events. */
export type EntryNames = z.infer<typeof EntryNames>;

/** A dungeon in an {@link Arrival}, with its name and its text for the players from the player view. */
export const ArrivalDungeon = z.object({
  id: z.string(),
  /** The dungeon's name, or `""` when its author gave it none. */
  name: z.string(),
  /** The dungeon's text for the players (`DungeonNameView.description`), or `""` when its author wrote none. */
  description: z.string(),
});
/** A dungeon in an arrival. */
export type ArrivalDungeon = z.infer<typeof ArrivalDungeon>;

/** A level in an {@link Arrival}, with its name and its text for the players from the player view. */
export const ArrivalLevel = z.object({
  dungeon_id: z.string(),
  level_number: z.number().int(),
  /** The level's name, or `""` when its author gave it none. */
  name: z.string(),
  /** The level's text for the players (`ExploredLevelView.description`), or `""` when its author wrote none. */
  description: z.string(),
});
/** A level in an arrival. */
export type ArrivalLevel = z.infer<typeof ArrivalLevel>;

/**
 * The places that one command put on the party's map for the first time, with the names and texts that the player
 * view after the command shows for them. The server finds them by comparing the player view before and after the
 * command: a dungeon new to `dungeons`, a level new to `explored`, and a room new to that level's `areas`, each
 * where the party stands after the command. A place the party had reached before, which is a return, is `null`.
 *
 * - `dungeon`: the dungeon, on the command that first took the party into it. `level` is then set too.
 * - `level`: the level, on the command that first took the party onto it.
 * - `area_id`: the room the party first walked into, or `null` when the party stands outside every room or in a
 *   room it had walked before. The room's name and text are in the player view's `explored[].areas`.
 *
 * Every value comes from the player view, so a player's copy and a referee's copy carry the same arrival.
 */
export const Arrival = z.object({
  dungeon: ArrivalDungeon.nullable(),
  level: ArrivalLevel.nullable(),
  area_id: z.string().nullable(),
});
/** The places one command put on the party's map for the first time. */
export type Arrival = z.infer<typeof Arrival>;

/** A party member's hit points before a command, from the player view. */
export const HitPointsBefore = z.object({
  current_hp: z.number().int(),
  max_hp: z.number().int(),
});
/** A party member's hit points before a command. */
export type HitPointsBefore = z.infer<typeof HitPointsBefore>;

/** A declaration that one person made for a member whom another person plays. */
export const StoodIn = z.object({
  member_id: z.string(),
  /** Who declared. */
  user_id: UserId,
  /** Who plays the member. */
  for_user_id: UserId,
});
/** A declaration that one person made for a member whom another person plays. */
export type StoodIn = z.infer<typeof StoodIn>;

/** What the party still needs for victory, from the players' view and the game's ruleset. */
const PendingVictory = z.object({
  winning_town: z.enum(['home', 'any']),
  town_name: z.string(),
  in_town: z.boolean(),
  expedition_open: z.boolean(),
  party_fallen: z.boolean(),
});
export type PendingVictory = z.infer<typeof PendingVictory>;

/** Outside town, the player view names home. In town it names the place the party reached. */
export function pendingVictory(
  view: PlayerView | null,
  ruleset: Ruleset | null | undefined,
): PendingVictory | null {
  if (!view?.victory_pending || view.mode === 'game_over' || view.mode === 'left') return null;
  return {
    winning_town: view.travel != null && ruleset?.winning_town === 'any' ? 'any' : 'home',
    town_name: view.town_name,
    in_town: view.location.kind === 'town',
    expedition_open: view.expedition_open,
    party_fallen: view.party_fallen,
  };
}

/**
 * The result of an accepted command. `events` and `messages` are projected for the reader: a player's copy
 * holds only player events. `command_type` is `null` in a player's copy of a referee command, and of any
 * command for a member whom only a referee orders, because the type can say what the players don't see. When such a
 * command has no event for the players, they get no entry.
 */
export const GameEntry = FeedEntryBase.extend({
  kind: z.literal('game'),
  command_type: z.string().nullable(),
  revision: z.number().int(),
  session_id: z.string(),
  /** The title at the time the party resumes an adventure. */
  adventure_name: z.string().optional(),
  events: z.array(z.custom<GameEvent>()),
  messages: z.array(z.string()),
  /**
   * The game clock after the command, in rounds since the session began (the player view's `clock_rounds`
   * at `revision`). Format it with `formatGameClock` from `@bxvtt/shared/text` and `start_hour`. The server records it for
   * every new entry. An entry written before the server recorded clocks has it only when its `revision` is
   * the game's current revision, and `null` otherwise. Optional in the type so that older fixtures still
   * compile. This server always sends it.
   */
  clock_rounds: z.number().int().nullable().optional(),
  /**
   * The game's start hour when the server wrote the entry (see `GameState.start_hour`), or `null` for a game from
   * before osrlib 2.19.0. Pass it to `formatGameClock` with `clock_rounds`. An entry written before the server
   * recorded it has none, and its clock reads the elapsed time, as it always did.
   */
  start_hour: z.number().int().min(0).max(23).nullable().optional(),
  /**
   * The names for the IDs in `events`, as the reader could see them when the command ran. See
   * {@link EntryNames}. The server records them for every new entry. For an entry written before it recorded
   * names, it fills in what it still knows when it serves the entry: the party's names, item names, and the label
   * of each monster the party has met since the server recorded labels. Optional in the type so that older
   * fixtures still compile.
   */
  names: EntryNames.optional(),
  /**
   * The party member who acted: the member a member command names, or the speaker of a `parley` and the
   * searcher of a `search`. `null` for a command that names no member, and in a player's copy that has no
   * `command_type`. `describeGameEntry` from `@bxvtt/shared/text` uses it, for example to name who talked. Optional in
   * the type so that older fixtures still compile.
   */
  actor_id: z.string().nullable().optional(),
  /**
   * In a game with no referee, the player of `actor_id` when someone else gave the order: the entry's user stood in for
   * them. Missing when the entry's user plays the member, and when the member has no player.
   */
  for_user_id: UserId.optional(),
  /**
   * In a game with no referee, the declarations of the round that someone made for another player's member. Missing on an
   * entry with none.
   */
  stood_in: z.array(StoodIn).optional(),
  /**
   * The experience each member really gained by the command, by member ID, from the player view before and after
   * it: only members whose experience changed. osrlib's `xp_awarded` states the award before a cap (one award
   * raises a character at most one level, and the rest is lost), so the text compares the two. Optional in the
   * type so that older fixtures still compile.
   */
  xp_gained: z.record(z.string(), z.number().int()).optional(),
  /**
   * The confused members whose turns the session played in the command, by member ID: those who didn't make the round's
   * saving throw in a battle on a grid. The events don't tell such a turn from one that a player ended, so the server
   * records it. `describeGameEntry` gives each turn a line. Missing on an entry that has no such turn, and on every
   * entry written before the server recorded them. Both copies of an entry carry the same value.
   */
  confused_turns: z.array(z.string()).optional(),
  /**
   * The game's mode before and after the command, when the command changed it: `battle` to `tactical` for a fight on a hex
   * that moves from ranges to the battlefield. The events don't say so. Missing when the mode stayed the same, and on
   * every entry written before the server recorded it. Both copies of an entry carry the same value, because the game
   * state gives everyone the mode.
   */
  mode_change: z.object({ from: z.string(), to: z.string() }).optional(),
  /**
   * The IDs of the members and companions who were dead when the command changed the marching order. The `party_reordered` event states
   * every member, the dead included, and `describeGameEntry` leaves these out. Missing on every other entry, when nobody
   * was dead, and on every entry written before the server recorded it. Both copies of an entry carry the same value.
   */
  dead_members: z.array(z.string()).optional(),
  /** Only the command that sets the player view's `victory_pending` records the requirement. */
  victory_pending: PendingVictory.optional(),
  /**
   * On a `leave_behind`, whether the character waits in town and can come back, from the player view after the command. A
   * character whom a fallen party leaves doesn't. The `member_removed` event doesn't say. Missing on every other entry,
   * and on every entry written before the server recorded it. Both copies of an entry carry the same value.
   */
  waits_in_town: z.boolean().optional(),
  /**
   * On a `rejoin`, what the character was when they left, from the player view before the command. The `kind` of the
   * `member_added` event differs when a retainer whose employer is gone comes back as a player character. Missing on every
   * other entry. Both copies of an entry carry the same value.
   */
  returned_from_kind: z.enum(['player_character', 'retainer', 'companion']).optional(),
  /**
   * On an entry that leaves the party in town after an arrival there, the members and companions who were dead then, from
   * the player view after the command. Missing on every other entry, and on every entry written before the server recorded
   * it. Both copies of an entry carry the same value.
   */
  dead_on_arrival: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  /**
   * The places the command put on the party's map for the first time, with their names and texts as the player
   * view after the command showed them. See {@link Arrival}. Missing on an entry whose command reached no new
   * place, and on every entry written before the server recorded arrivals, which the server doesn't fill in. Both
   * copies of an entry carry the same value.
   */
  arrival: Arrival.optional(),
  /**
   * Each party member's hit points before the command, by member ID: `current_hp` and `max_hp` from the player view
   * before it. A client follows a member's hit points through the entry by starting here and setting both from each
   * of the member's `hit_points_reported` events in order, which state the hit points after each change. The battle
   * board uses it to play back the monsters' free round from the scene before the battle opened, and the monsters'
   * account uses it to state the hit points each member lost. A level drain in the entry lowers `max_hp`, so the
   * maximum after the command can be lower than the one here.
   *
   * Present only on an entry whose players' copy of the events has a `battle_started` or a `hit_points_reported`
   * event, and on both copies of it. It comes from the player view, so a player's copy carries it. An entry has none
   * when it was stored before the server recorded it for that entry's events: for `battle_started`, or for every
   * change to a member's hit points.
   */
  hit_points_before: z.record(z.string(), HitPointsBefore).optional(),
});

/**
 * What a system notice reports. The client writes the sentence from `code` and `params`. `game_started` has the
 * `params` `session_id`, `adventure_name`, and `adventure_description`, the adventure's text for the players from
 * the player view (`""` when its author wrote none). A notice stored before `adventure_description` existed has
 * none. During a game,
 * `character_offered` (a player put a character on the roster), `character_withdrawn` (its owner took it off), and
 * `character_declined` (a referee took it off) have the `params` `name`, `class_id`, and `level` of the character,
 * and the entry's user is who acted. `adventure_uploaded` (referees only) has the `params` `adventure_id` and `name`
 * of an adventure the entry's user added, and `source` `"rolled"` when the user rolled it as a dungeon. A notice
 * stored before `source` existed has none and reads as an upload. `stocking_read` (referees only) has the `params` `adventure_id` and `name` of a
 * rolled dungeon whose stocking the entry's user read, which ends its being unread. In a game with no referee,
 * `member_away` and `member_back` say that the user in `params.user_id` is away or is back. `member_away` has
 * `characters`, the names of the living members whose orders the others may give now, such as "Garrick and Wren", or no
 * such param when the user has none. There, `member_rejoined` says that the entry's user let another browser in to a
 * member's place, and `params.user_id` is the profile that has the place now. `place_taken_back` says that the user in
 * `params.user_id` took their place back.
 * In the same games, `action_refused` says that the entry's user tried something for the party and the game refused it:
 * `command_type` is the command, and the entry has `rejections` and `names`.
 */
export const SystemNoticeCode = z.enum([
  'member_joined',
  'member_left',
  'member_removed',
  'role_changed',
  'game_started',
  'game_ended',
  'save_created',
  'save_restored',
  'seat_changed',
  'caller_changed',
  'adventure_uploaded',
  'member_rejoined',
  'character_offered',
  'character_withdrawn',
  'character_declined',
  'stocking_read',
  'member_away',
  'member_back',
  'place_taken_back',
  'action_refused',
]);
/** What a system notice reports. */
export type SystemNoticeCode = z.infer<typeof SystemNoticeCode>;

/** A system notice, such as a member joining or a save being restored. `params` holds IDs and labels. */
export const SystemEntry = FeedEntryBase.extend({
  kind: z.literal('system'),
  code: SystemNoticeCode,
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  /**
   * On `action_refused`, why the game refused the command. `describeRecordedRejections` from `@bxvtt/shared/text` words
   * them with `names`.
   */
  rejections: z
    .array(
      z.object({
        code: z.string(),
        params: z.record(
          z.string(),
          z.union([z.string(), z.number(), z.array(z.union([z.string(), z.number()]))]),
        ),
      }),
    )
    .optional(),
  /** On `action_refused`, the names for the IDs in `rejections`, as the players saw them then. */
  names: EntryNames.optional(),
});

/** One entry of the table's feed. */
export const FeedEntry = z.discriminatedUnion('kind', [ChatEntry, RollEntry, GameEntry, SystemEntry]);
/** One entry of the table's feed. */
export type FeedEntry = z.infer<typeof FeedEntry>;
/** A chat entry. */
export type ChatEntry = z.infer<typeof ChatEntry>;
/** A dice roll entry. */
export type RollEntry = z.infer<typeof RollEntry>;
/** A game entry. */
export type GameEntry = z.infer<typeof GameEntry>;
/** A system notice entry. */
export type SystemEntry = z.infer<typeof SystemEntry>;

/**
 * Query of `GET /api/tables/{table_id}/feed`. With `after`, the page holds the entries after that `seq`, oldest
 * first, for catching up. Otherwise it holds the newest entries before `before` (or the newest of all), also in
 * order oldest first, for scrolling back.
 */
export const FeedQuery = z.strictObject({
  after: z.coerce.number().int().min(0).optional(),
  before: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(LIMITS.feedPage).optional(),
});
/** Query of `GET /api/tables/{table_id}/feed`. */
export type FeedQuery = z.infer<typeof FeedQuery>;

/** A page of the feed, oldest first. `has_more` says whether more entries lie past the page in its direction. */
export const FeedPage = z.object({
  entries: z.array(FeedEntry),
  has_more: z.boolean(),
});
/** A page of the feed. */
export type FeedPage = z.infer<typeof FeedPage>;

/**
 * Body of `POST /api/tables/{table_id}/feed`. Text that starts with `/roll ` or `/r ` is a dice roll, such as
 * `/roll 2d6+1 for damage`. `to` makes the message a whisper to those members. `secret` makes a roll visible to
 * referees only, and only a referee may set it.
 */
export const PostFeedRequest = z.strictObject({
  text: z.string().trim().min(1).max(LIMITS.feedText),
  to: z.array(UserId).min(1).max(LIMITS.whisperRecipients).optional(),
  secret: z.boolean().optional(),
});
/** Body of `POST /api/tables/{table_id}/feed`. */
export type PostFeedRequest = z.infer<typeof PostFeedRequest>;

/**
 * Splits a feed message into a dice command, or returns `null` for chat. `/roll secret 1d20` asks for a secret
 * roll.
 *
 * @param text - The message text.
 * @returns The expression, the comment after it, and whether the roll is secret, or `null`.
 */
export function parseRollCommand(
  text: string,
): { expression: string; comment: string; secret: boolean } | null {
  const match = /^\/(?:roll|r)\s+(.*)$/is.exec(text.trim());
  if (!match) return null;
  let rest = (match[1] ?? '').trim();
  let secret = false;
  const secretMatch = /^(?:secret|s)\s+(.*)$/is.exec(rest);
  if (secretMatch) {
    secret = true;
    rest = (secretMatch[1] ?? '').trim();
  }
  const [expression = '', ...comment] = rest.split(/\s+/);
  if (expression === '') return null;
  return { expression, comment: comment.join(' '), secret };
}
