import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SQLInputValue, StatementSync } from 'node:sqlite';
import { RETIRED_USER_COLORS, USER_COLORS } from '@bxvtt/shared/protocol';

/**
 * The version of the table layout. The server upgrades a database of an older version at startup with the
 * steps in {@link MIGRATIONS}, and refuses one of a newer version.
 */
export const SCHEMA_VERSION = 28;

/** The table of monster target handles, which layout version 2 added and version 7 dropped. */
const TARGET_HANDLES = `
CREATE TABLE target_handles (
  table_id TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  encounter_key TEXT NOT NULL,
  monster_id TEXT NOT NULL,
  handle TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  number INTEGER NOT NULL,
  PRIMARY KEY (session_id, monster_id)
);
CREATE INDEX target_handles_by_encounter ON target_handles(session_id, encounter_key, label);
`;

/** The table of retired token hashes, which layout version 3 added. */
const RETIRED_TOKENS = `
CREATE TABLE retired_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  retired_at TEXT NOT NULL
);
`;

/** The table of bxapi resources whose deletion failed, which layout version 5 added. */
const BXAPI_GARBAGE = `
CREATE TABLE bxapi_garbage (
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  added_at TEXT NOT NULL,
  PRIMARY KEY (kind, id)
);
`;

/**
 * The columns that record an ability roll's starting rolls, which layout version 6 added. Rolling hit points sets
 * `hp_class_id` and `hp_reroll`, which fix the class and the reroll option for the roll, and rolling the gold sets
 * `gold_rolled_at`. The dice stay in bxapi, which returns the same dice for the same choices every time.
 */
const STARTING_ROLLS = `
ALTER TABLE ability_rolls ADD COLUMN hp_class_id TEXT;
ALTER TABLE ability_rolls ADD COLUMN hp_reroll INTEGER;
ALTER TABLE ability_rolls ADD COLUMN hp_rolled_at TEXT;
ALTER TABLE ability_rolls ADD COLUMN gold_rolled_at TEXT;
`;

/**
 * Drops the two tables that layout version 7 retired. Players name a monster by the ID that bxapi's player view
 * lists, so the server no longer stores a target handle for each monster. The declarations state carries bxapi's
 * preview of the stored declarations, which gives the same rejections as resolving them, so the server no longer
 * stores the refusals of the last attempt to resolve a round.
 *
 * It also deletes every stored battle declaration. A declaration saved before version 7 names a monster by its
 * `tgt_` handle, which nothing can translate once the handles are gone, and a declaration lasts one round, so the
 * players declare that round again.
 */
const VERSION_7 = `
DROP TABLE IF EXISTS target_handles;
DROP TABLE IF EXISTS battle_refusals;
DELETE FROM declarations;
`;

/** A string as an SQL literal. */
const sqlText = (text: string): string => `'${text.replaceAll("'", "''")}'`;

/**
 * The ruleset that layout version 8 gives a table from before it. The values are written out, because a later change to
 * the `standard` starting ruleset or to osrlib's defaults must not change what an old table plays.
 */
const VERSION_8_RULESET = {
  hp_reroll_at_first_level: true,
  max_hp_at_first_level: false,
  ability_score_method: '3d6',
  encumbrance: 'basic',
  variable_weapon_damage: true,
  individual_initiative: false,
  thac0_arithmetic: false,
  weapon_reload: false,
  hd5_counts_as_magical: false,
  magic_item_death_save: true,
  xp_award_timing: 'on_return',
  deprivation_penalties: false,
  aoe_friendly_fire: true,
  formation_width_limit: true,
  failed_trap_removal_springs: true,
  back_stab_engaged_foe: true,
  back_stab_needs_both_skills: true,
  combat_mode: 'abstract',
  tactical_side_turns: 'phases',
  readying_takes_action: true,
  retainer_xp_pct: 50,
  retainer_peril_checks: true,
  companion_control: 'referee',
  referee: 'present',
  retainer_adventure_checks: true,
  forced_doors_stay_unstuck: false,
  winning_town: 'home',
};

/**
 * The table rules and the table ability rolls, which layout version 8 added.
 *
 * - `tables` gains the table's whole ruleset (`ruleset_json`), its ability score reroll limit
 *   (`ability_score_rerolls`, `NULL` for no limit), and its sub-par restart rule (`sub_par_restart`). An existing
 *   table gets {@link VERSION_8_RULESET}, a limit of 0, and no sub-par restart.
 * - `ability_rolls` gains the table it belongs to (`table_id`), the rules recorded when it was made
 *   (`rules_json`), whether bxapi reported its scores as sub-par (`sub_par`), the character made from it
 *   (`character_id`), and when it was closed without making one (`closed_at`). A roll from before version 8 has no
 *   table, and the server treats it as one the user doesn't have, so the player rolls again. Version 6's
 *   `hp_reroll` column stays but goes unused, because the recorded rules hold the re-roll rule now.
 * - `characters` gains the creation rules it was built under (`creation_rules_json`), `NULL` for a character from
 *   before version 8.
 */
const VERSION_8 = `
ALTER TABLE tables ADD COLUMN ruleset_json TEXT;
ALTER TABLE tables ADD COLUMN ability_score_rerolls INTEGER DEFAULT 0;
ALTER TABLE tables ADD COLUMN sub_par_restart INTEGER NOT NULL DEFAULT 0;
UPDATE tables SET ruleset_json = ${sqlText(JSON.stringify(VERSION_8_RULESET))};
ALTER TABLE ability_rolls ADD COLUMN table_id TEXT REFERENCES tables(id) ON DELETE CASCADE;
ALTER TABLE ability_rolls ADD COLUMN rules_json TEXT;
ALTER TABLE ability_rolls ADD COLUMN sub_par INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ability_rolls ADD COLUMN character_id TEXT;
ALTER TABLE ability_rolls ADD COLUMN closed_at TEXT;
CREATE INDEX ability_rolls_by_table ON ability_rolls(table_id, owner_user_id);
ALTER TABLE characters ADD COLUMN creation_rules_json TEXT;
`;

/**
 * The table of each member's declaration in the last battle round that resolved, which layout version 9 added. The
 * board offers it as the member's one-click choice in the next round. The server writes it when bxapi accepts a
 * round and clears it when the battle ends.
 */
const PREVIOUS_DECLARATIONS = `
CREATE TABLE previous_declarations (
  table_id TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  round INTEGER NOT NULL,
  declaration_json TEXT NOT NULL,
  PRIMARY KEY (table_id, member_id)
);
`;

/**
 * What layout version 10 added for a referee who adds characters to a running game:
 *
 * - `seats.character_id` is the `chr_` ID of the stored character that became the member, so the server can refuse
 *   to add a character that is already in the game.
 * - `saves.seats_json` records the seats, and the characters that left the game, when a save is made, so a restore
 *   puts each seat back as it was. A save made before version 10 has none.
 * - `roster.left_game` is 1 for a character whose member a referee removed from the game now playing.
 *
 * A seat of the table's current game gets the character of the roster entry that started as that member, which is
 * the entry at the member's place in the roster order (bxapi numbers the members in that order) with the member's
 * name. The seats of games that are over get none, because today's roster isn't the party that played them. A seat
 * with no such entry gets the roster character with its name, when exactly one roster entry and one seat of the
 * game have that name, and `NULL` otherwise.
 */
const SEAT_CHARACTERS = `
ALTER TABLE seats ADD COLUMN character_id TEXT;
ALTER TABLE saves ADD COLUMN seats_json TEXT;
ALTER TABLE roster ADD COLUMN left_game INTEGER NOT NULL DEFAULT 0;
UPDATE seats SET character_id = COALESCE(
  (SELECT ranked.character_id FROM (
     SELECT r.table_id, r.character_id, c.name,
       ROW_NUMBER() OVER (PARTITION BY r.table_id ORDER BY r.position, r.added_at) AS place
     FROM roster r JOIN characters c ON c.id = r.character_id) ranked
   WHERE ranked.table_id = seats.table_id AND ranked.name = seats.name
     AND seats.member_id = 'character-' || printf('%04d', ranked.place)),
  (SELECT r.character_id FROM roster r JOIN characters c ON c.id = r.character_id
   WHERE r.table_id = seats.table_id AND c.name = seats.name
     AND (SELECT count(*) FROM roster r2 JOIN characters c2 ON c2.id = r2.character_id
          WHERE r2.table_id = seats.table_id AND c2.name = seats.name) = 1
     AND (SELECT count(*) FROM seats s2
          WHERE s2.table_id = seats.table_id AND s2.session_id = seats.session_id AND s2.name = seats.name) = 1)
)
WHERE seats.session_id = (SELECT t.session_id FROM tables t WHERE t.id = seats.table_id);
`;

/**
 * What layout version 11 added: `saves.start_hour`, the hour of the day at which the game's clock read zero when the
 * save was made, so the save's time reads as the clock did. A save made before version 11 has `NULL`, and its time
 * reads as the elapsed time, as it always did.
 */
const SAVE_START_HOUR = `
ALTER TABLE saves ADD COLUMN start_hour INTEGER;
`;

/**
 * What layout version 12 added for a dungeon a referee rolls with bxapi's generator:
 *
 * - `adventures.source` is `uploaded` for a document a referee uploaded and `rolled` for a rolled dungeon.
 * - `adventures.unread` is 1 for a rolled dungeon that no referee has read, until a referee reads its stocking or a
 *   game starts on it.
 * - `adventures.stocking_json` is a rolled dungeon's stocking, the referee's sheet of what the dice put in each room.
 *   It goes with the adventure's row, so deleting the adventure or the table deletes it.
 * - `saves.started_on` is the ID from the table's adventure list that the saved game started on, and
 *   `saves.started_unread` is 1 when that game started on an unread dungeon, so a restore shows that adventure's
 *   stocking and starts the referees' lens off. A save made before version 12 has neither, and its restored game shows
 *   no stocking.
 */
const ROLLED_DUNGEONS = `
ALTER TABLE adventures ADD COLUMN source TEXT NOT NULL DEFAULT 'uploaded';
ALTER TABLE adventures ADD COLUMN unread INTEGER NOT NULL DEFAULT 0;
ALTER TABLE adventures ADD COLUMN stocking_json TEXT;
ALTER TABLE saves ADD COLUMN started_on TEXT;
ALTER TABLE saves ADD COLUMN started_unread INTEGER NOT NULL DEFAULT 0;
`;

/**
 * The table of a tactical battle's declarations, which layout version 13 added. A row of kind `stored` is what a
 * member's owner declared for the round that hasn't opened. A row of kind `sent` is what the server sent when it
 * opened the last round, which the next declare step offers again. `round` is `encounter.tactical.round` when the
 * row was written, and a row of another round or session is stale. A stored declaration may hold no field but the
 * member, which means the owner decided to declare nothing.
 */
const TACTICAL_DECLARATIONS = `
CREATE TABLE tactical_declarations (
  table_id TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  round INTEGER NOT NULL,
  declaration_json TEXT NOT NULL,
  user_id TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (table_id, member_id, kind)
);
`;

/**
 * The column that layout version 14 added: `users.table_defaults_json`, the settings a user's new tables start with,
 * as a table settings file (`TableSettingsFile`), or `NULL` for none. The server checks the file when the user
 * stores it and again when it creates a table from it.
 */
const TABLE_DEFAULTS = `
ALTER TABLE users ADD COLUMN table_defaults_json TEXT;
`;

/**
 * The column that layout version 15 added: `seats.player_character`, which is 1 for the seat of a player character. A
 * referee can make a player character a retainer, who takes orders from their employer's seat and has no seat of
 * their own. The row stays with 0, so the server still knows which stored character the member is and who played them.
 */
const PLAYER_CHARACTER_SEATS = `
ALTER TABLE seats ADD COLUMN player_character INTEGER NOT NULL DEFAULT 1;
`;

/**
 * The kind of each table, which layout version 16 added. `refereed` is 1 for a table with a referee, as every table
 * from before is, and 0 for a game that has none. `adventure_id` is the adventure of a game with no referee, as an ID
 * from the adventure list, and NULL at a refereed table. The triggers keep a table's kind for good and refuse the
 * referee role in a game that has no referee, whatever code asks for it.
 */
const TABLE_KIND = `
ALTER TABLE tables ADD COLUMN refereed INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tables ADD COLUMN adventure_id TEXT;
CREATE TRIGGER tables_keep_kind BEFORE UPDATE OF refereed ON tables
BEGIN
  SELECT RAISE(ABORT, 'a table keeps its kind');
END;
CREATE TRIGGER members_insert_no_referee BEFORE INSERT ON members
WHEN NEW.role = 'referee' AND (SELECT refereed FROM tables WHERE id = NEW.table_id) = 0
BEGIN
  SELECT RAISE(ABORT, 'this game has no referee');
END;
CREATE TRIGGER members_update_no_referee BEFORE UPDATE ON members
WHEN NEW.role = 'referee' AND (SELECT refereed FROM tables WHERE id = NEW.table_id) = 0
BEGIN
  SELECT RAISE(ABORT, 'this game has no referee');
END;
`;

/**
 * The adventures that belong to a person, which layout version 17 added. A person starts a game with no referee from
 * one, and adds it from a file (`added`) or rolls it (`rolled`). The adventures of a refereed table stay in
 * `adventures`.
 *
 * - `id` is bxapi's ID. `info_json` is bxapi's info, which has dungeon names, so the server never sends it whole.
 * - `content_hash` is the SHA-256 hash of the document, which finds a file that the person adds twice.
 * - `removed_at` is set when the owner removes the adventure. The row and bxapi's document stay while a table's
 *   `adventure_id` names them.
 * - `owner_user_id` is NULL once the owner has deleted their profile, which removes the adventure too.
 */
const PERSONAL_ADVENTURES = `
CREATE TABLE personal_adventures (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT REFERENCES users(id),
  source TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  info_json TEXT NOT NULL,
  ignored_fields INTEGER NOT NULL,
  added_at TEXT NOT NULL,
  removed_at TEXT
);
CREATE UNIQUE INDEX personal_adventures_by_owner ON personal_adventures(owner_user_id, content_hash)
  WHERE removed_at IS NULL;
CREATE INDEX tables_by_adventure ON tables(adventure_id);
`;

/**
 * The player each declaration was made for, which layout version 19 added. It is `NULL` when `user_id` made it for a
 * member of their own, or for one with no player.
 */
const STAND_INS = `
ALTER TABLE declarations ADD COLUMN for_user_id TEXT;
ALTER TABLE tactical_declarations ADD COLUMN for_user_id TEXT;
`;

/**
 * What a ready-made party needs, which layout version 18 added.
 *
 * - `characters.table_id` is the game with no referee that a ready-made character belongs to, and NULL for a character
 *   that belongs to its owner. The character goes when the game does.
 * - `tables.ready_made_size` is how many characters a ready-made party of the game has unless a person asks for
 *   another number, and NULL at a refereed table. A game from before version 18 gets 6, as an adventure that states no
 *   size does.
 */
const READY_MADE_PARTIES = `
ALTER TABLE characters ADD COLUMN table_id TEXT REFERENCES tables(id) ON DELETE CASCADE;
CREATE INDEX characters_by_table ON characters(table_id);
ALTER TABLE tables ADD COLUMN ready_made_size INTEGER;
UPDATE tables SET ready_made_size = 6 WHERE refereed = 0;
`;

/**
 * What the server keeps about the life of a game with no referee, which layout version 20 added:
 *
 * - `members.last_played_at` is when the person was last in the game while someone acted in it, or NULL.
 * - `tables.last_connected_at` is when somebody was last connected. A table from an earlier version starts at the time of
 *   the upgrade. It's NULL until somebody connects.
 * - `tables.next_table_id` is the game that someone made by starting again.
 */
const GAME_HISTORY = `
ALTER TABLE members ADD COLUMN last_played_at TEXT;
ALTER TABLE tables ADD COLUMN last_connected_at TEXT;
ALTER TABLE tables ADD COLUMN next_table_id TEXT REFERENCES tables(id) ON DELETE SET NULL;
UPDATE tables SET last_connected_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now');
`;

/**
 * The browsers where each user is signed in, which layout version 21 added: one row for each, with the hash of its token.
 * The upgrade moves each user's one token here, so everyone stays signed in. `users.token_hash` can't be dropped, because
 * it's `UNIQUE`, so each row has the user's own ID there, which is no token's hash, and nothing reads it.
 */
const SIGN_INS = `
CREATE TABLE user_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);
CREATE INDEX user_tokens_by_user ON user_tokens(user_id);
INSERT INTO user_tokens (token_hash, user_id, created_at)
  SELECT token_hash, id, strftime('%Y-%m-%dT%H:%M:%SZ', 'now') FROM users;
UPDATE users SET token_hash = id;
`;

/**
 * The links that sign their maker in from another browser, which layout version 22 added. `secret_hash` is the hash of
 * the link's secret, and `lookup` is the start of that hash, which finds the row. A higher `id` is a newer link.
 */
const RETURN_LINKS = `
CREATE TABLE return_links (
  id INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lookup TEXT NOT NULL,
  secret_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX return_links_by_user ON return_links(user_id);
CREATE INDEX return_links_by_lookup ON return_links(lookup);
`;

/**
 * The places in games with no referee that moved to another profile, which layout version 23 added, with when each browser
 * was last used and what ended a retired token.
 *
 * A row says that `user_id` had a place in the game until a friend let another profile in to it, and may take it back.
 * `holder_user_id` has the place now, and is `NULL` once the holder left the game. The rows of one place share a
 * `place_id`, and a lower `id` is an earlier holder. `characters_json` lists the characters the place had when it moved.
 * `accepted_at` is set once `user_id` said that the other browser is theirs. A member of a game has no row for it.
 *
 * Every retired token of an older database was ended by a rejoin.
 */
const MOVED_PLACES = `
CREATE TABLE moved_places (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  place_id TEXT NOT NULL,
  table_id TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  holder_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  joined_at TEXT NOT NULL,
  characters_json TEXT NOT NULL,
  moved_at TEXT NOT NULL,
  accepted_at TEXT,
  UNIQUE (table_id, user_id)
);
CREATE INDEX moved_places_by_user ON moved_places(user_id);
ALTER TABLE user_tokens ADD COLUMN last_used_at TEXT NOT NULL DEFAULT '';
UPDATE user_tokens SET last_used_at = created_at;
ALTER TABLE retired_tokens ADD COLUMN ended_by TEXT NOT NULL DEFAULT 'rejoin';
`;

/**
 * What layout version 24 added:
 *
 * - `tables.game_number` goes up by one each time a game starts, ends, or gives way to a restored save. An order names the
 *   game it was made for with it.
 * - `table_sessions.unreadable` is 1 for a session that bxapi has but can't read. The server never deletes such a session
 *   while its table exists, because the host may still recover it.
 * - `saves.door_marks_json` has the marks on the doors that wouldn't open when the save was made, for a restore. It is
 *   `null` when there were none, and for a save from before the server recorded them.
 */
const RESTORED_GAMES = `
ALTER TABLE tables ADD COLUMN game_number INTEGER NOT NULL DEFAULT 0;
ALTER TABLE table_sessions ADD COLUMN unreadable INTEGER NOT NULL DEFAULT 0;
ALTER TABLE saves ADD COLUMN door_marks_json TEXT;
`;

/**
 * What bxapi's review of each adventure counted, for a game with no referee, which layout version 25 added.
 *
 * - `adventure_key` is bxapi's ID, or `sample:` and the file's hash for a file that comes with the server.
 * - `combat_mode` is the mode of the games that the review is about.
 * - `engine_version` is the version of the engine that reviewed the adventure.
 */
const ADVENTURE_CHECKS = `
CREATE TABLE adventure_checks (
  adventure_key TEXT NOT NULL,
  combat_mode TEXT NOT NULL,
  engine_version TEXT NOT NULL,
  unfinishable INTEGER NOT NULL DEFAULT 0,
  not_checked INTEGER NOT NULL DEFAULT 0,
  never_happens INTEGER NOT NULL DEFAULT 0,
  needs_referee INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (adventure_key, combat_mode)
);
`;

/**
 * The columns that layout version 26 added:
 *
 * - `seats.waits` is 1 for a character who waits in town, outside the party. The row keeps who played the character and
 *   which stored character it is until the character comes back.
 * - `personal_adventures.wins_on_return` is 1 when a quest of the adventure wins it only once the party is back in town,
 *   0 when none does, and NULL until the server has read the quests from bxapi.
 */
const WAITING_SEATS = `
ALTER TABLE seats ADD COLUMN waits INTEGER NOT NULL DEFAULT 0;
ALTER TABLE personal_adventures ADD COLUMN wins_on_return INTEGER;
`;

export const FILE_OLD_MARKS = `CREATE TEMP TABLE filed AS
WITH history AS (
 SELECT id AS table_id,adventure_id FROM tables
 UNION SELECT id,game_json->>'adventure_id' FROM tables
 UNION SELECT table_id,started_on FROM saves
)
SELECT m.id AS original,h.adventure_id,
 CASE WHEN row_number() OVER (PARTITION BY m.id ORDER BY h.adventure_id) = 1
 THEN m.id ELSE 'ann_' || lower(hex(randomblob(16))) END AS id
FROM annotations m JOIN history h ON h.table_id=m.table_id WHERE h.adventure_id IS NOT NULL;
INSERT INTO annotations(id,table_id,dungeon_id,level_number,kind,author_id,visibility,data_json,created_at,seq,adventure_id)
SELECT f.id,m.table_id,m.dungeon_id,m.level_number,m.kind,m.author_id,m.visibility,
 json_set(m.data_json,'$.id',f.id,'$.adventure_id',f.adventure_id),m.created_at,m.seq,f.adventure_id
FROM annotations m JOIN filed f ON m.id=f.original WHERE f.id<>m.id;
UPDATE annotations AS m SET adventure_id=f.adventure_id,data_json=json_set(m.data_json,'$.adventure_id',f.adventure_id)
FROM filed f WHERE m.id=f.id AND f.id=f.original;
DROP TABLE filed;
`;

const LASTING_PARTY = `
ALTER TABLE campaigns ADD COLUMN lost INTEGER NOT NULL DEFAULT 0;
ALTER TABLE campaigns ADD COLUMN read_json TEXT;
ALTER TABLE campaign_visits ADD COLUMN stuck INTEGER NOT NULL DEFAULT 0;
ALTER TABLE campaign_adventures ADD COLUMN reserved_by TEXT REFERENCES acts(id);
ALTER TABLE campaign_adventures ADD COLUMN published INTEGER NOT NULL DEFAULT 1;
ALTER TABLE personal_adventures ADD COLUMN placement_fields TEXT;
ALTER TABLE saves ADD COLUMN lobby_return INTEGER NOT NULL DEFAULT 0;
CREATE TABLE campaign_seats (
 campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
 member_id TEXT NOT NULL, user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
 seat_json TEXT NOT NULL, town TEXT, PRIMARY KEY(campaign_id,member_id)
);
CREATE TRIGGER transfer_party_seats AFTER UPDATE OF user_id ON members WHEN OLD.user_id <> NEW.user_id BEGIN
 UPDATE campaign_seats SET user_id=NEW.user_id WHERE user_id=OLD.user_id AND campaign_id IN (SELECT id FROM campaigns WHERE table_id=OLD.table_id);
END;
CREATE TRIGGER clear_party_seats AFTER DELETE ON members BEGIN
 UPDATE campaign_seats SET user_id=NULL WHERE user_id=OLD.user_id AND campaign_id IN (SELECT id FROM campaigns WHERE table_id=OLD.table_id);
END;
CREATE TABLE games_from_saves (
 source TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE, user_id TEXT NOT NULL,
 request_id TEXT NOT NULL, destination TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
 PRIMARY KEY(source,user_id,request_id)
);

ALTER TABLE annotations ADD COLUMN adventure_id TEXT;
${FILE_OLD_MARKS}
DROP INDEX annotations_by_level;
CREATE INDEX annotations_by_level ON annotations(table_id,adventure_id,dungeon_id,level_number,seq);
`;
const CAMPAIGNS = `
ALTER TABLE members ADD COLUMN membership_id TEXT;
UPDATE members SET membership_id = lower(hex(randomblob(16)));
CREATE TRIGGER new_membership AFTER INSERT ON members BEGIN
  UPDATE members SET membership_id = lower(hex(randomblob(16))) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER moved_membership AFTER UPDATE OF user_id ON members WHEN OLD.user_id <> NEW.user_id BEGIN
  UPDATE members SET membership_id = lower(hex(randomblob(16))) WHERE rowid = NEW.rowid;
END;
ALTER TABLE tables ADD COLUMN apart_from TEXT;
ALTER TABLE tables ADD COLUMN campaign_id TEXT;
ALTER TABLE tables ADD COLUMN run INTEGER;
ALTER TABLE table_sessions ADD COLUMN campaign_id TEXT;
ALTER TABLE table_sessions ADD COLUMN run INTEGER;
ALTER TABLE saves ADD COLUMN apart_from TEXT;
ALTER TABLE saves ADD COLUMN campaign_id TEXT;
ALTER TABLE saves ADD COLUMN run INTEGER;

CREATE TABLE acts (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, table_id TEXT NOT NULL,
 asked_by TEXT NOT NULL, asked_as TEXT NOT NULL, authority TEXT NOT NULL,
 game_number INTEGER NOT NULL, campaign_id TEXT, run INTEGER, session_id TEXT, revision INTEGER,
 adventure_id TEXT, subject_json TEXT NOT NULL, calls_json TEXT NOT NULL, made_json TEXT NOT NULL,
 step INTEGER NOT NULL, status TEXT NOT NULL, cause TEXT, attempt INTEGER NOT NULL DEFAULT 0,
 recovered INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, ended_at TEXT
);
CREATE UNIQUE INDEX unresolved_act ON acts(table_id) WHERE status IN ('pending','failed');
CREATE TABLE leftovers (
 act_id TEXT PRIMARY KEY REFERENCES acts(id), map_adventure_id TEXT, calls_json TEXT NOT NULL, made_json TEXT NOT NULL
);
CREATE TABLE campaigns (
 id TEXT PRIMARY KEY, table_id TEXT NOT NULL, map_hash TEXT, map_adventure_id TEXT,
 kept_json TEXT NOT NULL, next_key INTEGER NOT NULL, state TEXT NOT NULL
);
CREATE TABLE campaign_visits (
 campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
 run INTEGER NOT NULL, key TEXT NOT NULL, session_id TEXT NOT NULL, entry_json TEXT,
 outcome TEXT, closing_session TEXT, PRIMARY KEY(campaign_id,run)
);
CREATE TABLE campaign_adventures (
 campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
 adventure_id TEXT NOT NULL, key TEXT, bxapi_id TEXT, document_version TEXT NOT NULL,
 state TEXT, listing_json TEXT NOT NULL, added_by_json TEXT, starts_over INTEGER NOT NULL,
 journal_json TEXT, door_marks_json TEXT, sessions_json TEXT, map_hash TEXT, PRIMARY KEY(campaign_id,adventure_id), UNIQUE(campaign_id,key)
);
`;

/** The SQL that upgrades a database from the version before each key to that version. */
const MIGRATIONS: Record<number, string> = {
  2: TARGET_HANDLES,
  3: RETIRED_TOKENS,
  // The palette changed to colors that read on the dark chrome. Each stored color moves to the new color at its
  // position, so nobody keeps an unreadable color.
  4: RETIRED_USER_COLORS.map(
    (old, index) =>
      `UPDATE users SET color = '${USER_COLORS[index] ?? USER_COLORS[0]}' WHERE color = '${old}';`,
  ).join('\n'),
  5: BXAPI_GARBAGE,
  6: STARTING_ROLLS,
  7: VERSION_7,
  8: VERSION_8,
  9: PREVIOUS_DECLARATIONS,
  10: SEAT_CHARACTERS,
  11: SAVE_START_HOUR,
  12: ROLLED_DUNGEONS,
  13: TACTICAL_DECLARATIONS,
  14: TABLE_DEFAULTS,
  15: PLAYER_CHARACTER_SEATS,
  16: TABLE_KIND,
  17: PERSONAL_ADVENTURES,
  18: READY_MADE_PARTIES,
  19: STAND_INS,
  20: GAME_HISTORY,
  21: SIGN_INS,
  22: RETURN_LINKS,
  23: MOVED_PLACES,
  24: RESTORED_GAMES,
  25: ADVENTURE_CHECKS,
  // Before this version only a restore raised the number, so two games of a table could share one. No table keeps a number
  // that a page or a script heard before the upgrade.
  26: `${WAITING_SEATS}UPDATE tables SET game_number = game_number + 1;`,
  27: CAMPAIGNS,
  28: LASTING_PARTY,
};

const SCHEMA = `
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE TABLE tables (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  invite_code TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  party_control TEXT NOT NULL,
  caller_user_id TEXT,
  auto_resolve INTEGER NOT NULL,
  autosave INTEGER NOT NULL,
  session_id TEXT,
  game_json TEXT
);
CREATE TABLE members (
  table_id TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL,
  joined_at TEXT NOT NULL,
  PRIMARY KEY (table_id, user_id)
);
CREATE INDEX members_by_user ON members(user_id);
CREATE TABLE characters (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  class_id TEXT NOT NULL,
  level INTEGER NOT NULL,
  max_hp INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX characters_by_owner ON characters(owner_user_id);
CREATE TABLE ability_rolls (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE TABLE roster (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL REFERENCES users(id),
  position INTEGER NOT NULL,
  added_at TEXT NOT NULL,
  UNIQUE (table_id, character_id)
);
CREATE TABLE table_sessions (
  table_id TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  restored_from TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (table_id, session_id)
);
CREATE TABLE seats (
  table_id TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  user_id TEXT,
  name TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (table_id, session_id, member_id)
);
CREATE TABLE declarations (
  table_id TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  round INTEGER NOT NULL,
  declaration_json TEXT NOT NULL,
  user_id TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (table_id, session_id, member_id)
);
CREATE TABLE saves (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  label TEXT,
  autosave INTEGER NOT NULL,
  mode TEXT NOT NULL,
  clock_json TEXT NOT NULL,
  adventure_name TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  seq INTEGER NOT NULL
);
CREATE INDEX saves_by_table ON saves(table_id, seq);
CREATE TABLE feed (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  table_id TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  user_id TEXT,
  visibility TEXT NOT NULL,
  to_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  data_json TEXT NOT NULL,
  referee_json TEXT
);
CREATE INDEX feed_by_table ON feed(table_id, seq);
CREATE TABLE annotations (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  dungeon_id TEXT NOT NULL,
  level_number INTEGER NOT NULL,
  kind TEXT NOT NULL,
  author_id TEXT NOT NULL,
  visibility TEXT NOT NULL,
  data_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  seq INTEGER NOT NULL
);
CREATE INDEX annotations_by_level ON annotations(table_id, dungeon_id, level_number, seq);
CREATE TABLE notes (
  table_id TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  version INTEGER NOT NULL,
  updated_by TEXT,
  updated_at TEXT,
  PRIMARY KEY (table_id, kind)
);
CREATE TABLE adventures (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
  info_json TEXT NOT NULL,
  uploaded_by TEXT NOT NULL,
  uploaded_at TEXT NOT NULL
);
CREATE TABLE samples (
  file_name TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  adventure_id TEXT NOT NULL,
  info_json TEXT NOT NULL,
  uploaded_at TEXT NOT NULL,
  PRIMARY KEY (file_name, content_hash)
);
${RETIRED_TOKENS}${BXAPI_GARBAGE}${STARTING_ROLLS}${VERSION_8}${PREVIOUS_DECLARATIONS}${SEAT_CHARACTERS}${SAVE_START_HOUR}${ROLLED_DUNGEONS}${TACTICAL_DECLARATIONS}${TABLE_DEFAULTS}${PLAYER_CHARACTER_SEATS}${TABLE_KIND}${PERSONAL_ADVENTURES}${READY_MADE_PARTIES}${STAND_INS}${GAME_HISTORY}${SIGN_INS}${RETURN_LINKS}${MOVED_PLACES}${RESTORED_GAMES}${ADVENTURE_CHECKS}${WAITING_SEATS}${CAMPAIGNS}${LASTING_PARTY}`;

/** A row as `node:sqlite` returns it. */
export type Row = Record<string, SQLInputValue>;

/**
 * The bxvtt SQLite database. It wraps one `node:sqlite` connection with write-ahead logging, caches prepared
 * statements, and creates the tables in a new file.
 */
export class Database {
  private readonly db: DatabaseSync;
  private readonly statements = new Map<string, StatementSync>();

  /**
   * Opens the database file `bxvtt.db` in a directory, creating both when they don't exist.
   *
   * @param dataDir - The directory, or `:memory:` for a database that lives in memory.
   * @throws Error when the file has a table layout of another version.
   */
  constructor(dataDir: string) {
    let path = ':memory:';
    if (dataDir !== ':memory:') {
      mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      path = join(dataDir, 'bxvtt.db');
    }
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    const version = Number((this.db.prepare('PRAGMA user_version').get() as Row).user_version);
    if (version === 0) {
      const tables = this.db
        .prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'")
        .get() as Row;
      if (Number(tables.n) > 0) {
        throw new Error(
          `The database ${path} has tables but no layout version. Move it away and start again.`,
        );
      }
      this.db.exec(`BEGIN; ${SCHEMA} PRAGMA user_version = ${SCHEMA_VERSION}; COMMIT;`);
    } else if (version < SCHEMA_VERSION) {
      for (let next = version + 1; next <= SCHEMA_VERSION; next += 1) {
        this.db.exec(`BEGIN; ${MIGRATIONS[next] ?? ''} PRAGMA user_version = ${next}; COMMIT;`);
      }
    } else if (version !== SCHEMA_VERSION) {
      throw new Error(
        `The database ${path} has table layout version ${version}, and this server expects ${SCHEMA_VERSION}.`,
      );
    }
  }

  private statement(sql: string): StatementSync {
    let statement = this.statements.get(sql);
    if (statement === undefined) {
      statement = this.db.prepare(sql);
      this.statements.set(sql, statement);
    }
    return statement;
  }

  /**
   * Runs a statement that changes rows.
   *
   * @param sql - The SQL, with `?` or `:name` parameters.
   * @param params - The parameters.
   * @returns The number of rows changed.
   */
  run(sql: string, ...params: SQLInputValue[]): number {
    return Number(this.statement(sql).run(...params).changes);
  }

  /**
   * Runs a statement with named parameters that changes rows.
   *
   * @param sql - The SQL, with `:name` parameters.
   * @param params - The parameters by name.
   */
  runNamed(sql: string, params: Record<string, SQLInputValue>): number {
    return Number(this.statement(sql).run(params).changes);
  }

  /**
   * Reads one row.
   *
   * @param sql - The SQL.
   * @param params - The parameters.
   * @returns The row, or `undefined`.
   */
  get(sql: string, ...params: SQLInputValue[]): Row | undefined {
    return this.statement(sql).get(...params) as Row | undefined;
  }

  /**
   * Reads every matching row.
   *
   * @param sql - The SQL.
   * @param params - The parameters.
   */
  all(sql: string, ...params: SQLInputValue[]): Row[] {
    return this.statement(sql).all(...params) as Row[];
  }

  /**
   * Reads every matching row, with named parameters.
   *
   * @param sql - The SQL, with `:name` parameters.
   * @param params - The parameters by name.
   */
  allNamed(sql: string, params: Record<string, SQLInputValue>): Row[] {
    return this.statement(sql).all(params) as Row[];
  }

  /**
   * Runs a function in a transaction, committing when it returns and rolling back when it throws.
   *
   * @param fn - The function. It must be synchronous.
   */
  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  /** Closes the connection. */
  close(): void {
    this.statements.clear();
    this.db.close();
  }
}

/**
 * Reads a column as a string.
 *
 * @param row - The row.
 * @param column - The column name.
 */
export function str(row: Row, column: string): string {
  return String(row[column]);
}

/**
 * Reads a column as a string, or `null`.
 *
 * @param row - The row.
 * @param column - The column name.
 */
export function strOrNull(row: Row, column: string): string | null {
  const value = row[column];
  return value === null || value === undefined ? null : String(value);
}

/**
 * Reads a column as a number.
 *
 * @param row - The row.
 * @param column - The column name.
 */
export function num(row: Row, column: string): number {
  return Number(row[column]);
}

/**
 * Parses a JSON column.
 *
 * @param row - The row.
 * @param column - The column name.
 */
export function json<T>(row: Row, column: string): T {
  return JSON.parse(String(row[column])) as T;
}
