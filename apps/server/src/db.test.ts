import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { USER_COLORS, osrlibDefaultRuleset } from '@bxvtt/shared/protocol';
import { Database, SCHEMA_VERSION } from './db';
import { hashToken } from './ids';
import { SignIns } from './sign-ins';
import { SYSTEM_CLOCK } from './util';

const UNDO_VERSION_28 = `
  DROP TRIGGER transfer_party_seats;
  DROP TRIGGER clear_party_seats;
  DROP TABLE campaign_seats;
  DROP TABLE games_from_saves;
  ALTER TABLE campaigns DROP COLUMN lost;
  ALTER TABLE campaigns DROP COLUMN read_json;
  ALTER TABLE campaign_visits DROP COLUMN stuck;
  ALTER TABLE campaign_adventures DROP COLUMN reserved_by;
  ALTER TABLE campaign_adventures DROP COLUMN published;
  ALTER TABLE personal_adventures DROP COLUMN placement_fields;
  ALTER TABLE saves DROP COLUMN lobby_return;
  DROP INDEX annotations_by_level;
  ALTER TABLE annotations DROP COLUMN adventure_id;
  CREATE INDEX annotations_by_level ON annotations(table_id, dungeon_id, level_number, seq);`;

/** Takes a new database back to layout version 25, before anyone waited in town. */
const UNDO_VERSION_26 = `${UNDO_VERSION_28}
  DROP TABLE campaign_adventures;
  DROP TABLE campaign_visits;
  DROP TABLE campaigns;
  DROP TABLE leftovers;
  DROP TABLE acts;
  DROP TRIGGER new_membership;
  DROP TRIGGER moved_membership;
  ALTER TABLE members DROP COLUMN membership_id;
  ALTER TABLE tables DROP COLUMN apart_from;
  ALTER TABLE tables DROP COLUMN campaign_id;
  ALTER TABLE tables DROP COLUMN run;
  ALTER TABLE table_sessions DROP COLUMN campaign_id;
  ALTER TABLE table_sessions DROP COLUMN run;
  ALTER TABLE saves DROP COLUMN apart_from;
  ALTER TABLE saves DROP COLUMN campaign_id;
  ALTER TABLE saves DROP COLUMN run;
  ALTER TABLE seats DROP COLUMN waits;
  ALTER TABLE personal_adventures DROP COLUMN wins_on_return;`;

/** Takes a new database back to layout version 24, before the checks of adventures. */
const UNDO_VERSION_25 = `${UNDO_VERSION_26}
  DROP TABLE adventure_checks;`;

/** Takes a new database back to layout version 23, before games had numbers, and unreadable sessions and doors had marks. */
const UNDO_VERSION_24 = `${UNDO_VERSION_25}
  ALTER TABLE tables DROP COLUMN game_number;
  ALTER TABLE table_sessions DROP COLUMN unreadable;
  ALTER TABLE saves DROP COLUMN door_marks_json;`;

/** Takes a new database back to layout version 22, before a place in a game could move. */
const UNDO_VERSION_23 = `${UNDO_VERSION_24}
  DROP TABLE moved_places;
  ALTER TABLE user_tokens DROP COLUMN last_used_at;
  ALTER TABLE retired_tokens DROP COLUMN ended_by;
`;

/** Takes a new database back to layout version 21, before return links. */
const UNDO_VERSION_22 = `${UNDO_VERSION_23}
  DROP TABLE return_links;
`;

/** Takes a new database back to layout version 20, where a user has one token: the newest sign-in's. */
const UNDO_VERSION_21 = `${UNDO_VERSION_22}
  UPDATE users SET token_hash = coalesce((SELECT token_hash FROM user_tokens WHERE user_id = users.id
    ORDER BY created_at DESC, rowid DESC LIMIT 1), token_hash);
  DROP TABLE user_tokens;
`;

/** Takes a new database back to layout version 19, before the history of games. */
const UNDO_VERSION_20 = `${UNDO_VERSION_21}
  ALTER TABLE members DROP COLUMN last_played_at;
  ALTER TABLE tables DROP COLUMN last_connected_at;
  ALTER TABLE tables DROP COLUMN next_table_id;
`;

/** Takes a new database back to layout version 18, before anyone stood in for another. */
const UNDO_VERSION_19 = `${UNDO_VERSION_20}
  ALTER TABLE declarations DROP COLUMN for_user_id;
  ALTER TABLE tactical_declarations DROP COLUMN for_user_id;
`;

/** Takes a new database back to layout version 17, before ready-made parties. */
const UNDO_VERSION_18 = `${UNDO_VERSION_19}
  DROP INDEX characters_by_table;
  ALTER TABLE characters DROP COLUMN table_id;
  ALTER TABLE tables DROP COLUMN ready_made_size;
`;

/** Takes a new database back to layout version 16, before a person's own adventures. */
const UNDO_VERSION_17 = `${UNDO_VERSION_18}
  DROP INDEX tables_by_adventure;
  DROP TABLE personal_adventures;
`;

/** Takes a new database back to layout version 15, before the kinds of tables. */
const UNDO_VERSION_16 = `${UNDO_VERSION_17}
  DROP TRIGGER tables_keep_kind;
  DROP TRIGGER members_insert_no_referee;
  DROP TRIGGER members_update_no_referee;
  ALTER TABLE tables DROP COLUMN refereed;
  ALTER TABLE tables DROP COLUMN adventure_id;
`;

/** Takes a new database back to layout version 14, before the seats of player characters. */
const UNDO_VERSION_15 = `${UNDO_VERSION_16}
  ALTER TABLE seats DROP COLUMN player_character;
`;

/** Takes a new database back to layout version 13, before each user's default table settings. */
const UNDO_VERSION_14 = `${UNDO_VERSION_15}
  ALTER TABLE users DROP COLUMN table_defaults_json;
`;

/** Takes a new database back to layout version 12, before a tactical battle's declarations. */
const UNDO_VERSION_13 = `${UNDO_VERSION_14}
  DROP TABLE tactical_declarations;
`;

/** Takes a new database back to layout version 11, before rolled dungeons. */
const UNDO_VERSION_12 = `${UNDO_VERSION_13}
  ALTER TABLE adventures DROP COLUMN source;
  ALTER TABLE adventures DROP COLUMN unread;
  ALTER TABLE adventures DROP COLUMN stocking_json;
  ALTER TABLE saves DROP COLUMN started_on;
  ALTER TABLE saves DROP COLUMN started_unread;
`;

/** Takes a new database back to layout version 10, before the start hour of each save. */
const UNDO_VERSION_11 = `${UNDO_VERSION_12}
  ALTER TABLE saves DROP COLUMN start_hour;
`;

/** Takes a new database back to layout version 9, before the stored character of each seat. */
const UNDO_VERSION_10 = `${UNDO_VERSION_11}
  ALTER TABLE seats DROP COLUMN character_id;
  ALTER TABLE saves DROP COLUMN seats_json;
  ALTER TABLE roster DROP COLUMN left_game;
`;

/** Takes a new database back to layout version 8, before last round's declarations. */
const UNDO_VERSION_9 = `${UNDO_VERSION_10}
  DROP TABLE previous_declarations;
`;

/** Takes a new database back to layout version 7, before the table rules. */
const UNDO_VERSION_8 = `${UNDO_VERSION_9}
  ALTER TABLE tables DROP COLUMN ruleset_json;
  ALTER TABLE tables DROP COLUMN ability_score_rerolls;
  ALTER TABLE tables DROP COLUMN sub_par_restart;
  ALTER TABLE characters DROP COLUMN creation_rules_json;
  DROP TABLE ability_rolls;
  CREATE TABLE ability_rolls (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL,
    hp_class_id TEXT,
    hp_reroll INTEGER,
    hp_rolled_at TEXT,
    gold_rolled_at TEXT
  );
`;

describe('the database layout', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'bxvtt-db-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('files the pins of a version 27 table under its adventure', () => {
    new Database(dir).close();
    const raw = new DatabaseSync(join(dir, 'bxvtt.db'));
    raw.exec(`${UNDO_VERSION_28}
      INSERT INTO users(id,name,color,token_hash,created_at) VALUES('u','Ben','blue','token','today');
      INSERT INTO tables(id,name,invite_code,created_by,created_at,party_control,auto_resolve,autosave,adventure_id)
        VALUES('t','Barrow','invite','u','today','anyone',0,1,'builtin-barrow');
      INSERT INTO annotations VALUES('pin','t','dungeon',1,'pin','u','everyone','{"id":"pin","text":"Gate"}','today',1);
      PRAGMA user_version=27;`);
    raw.close();
    const db = new Database(dir);
    try {
      expect(db.get('PRAGMA user_version')).toEqual({ user_version: SCHEMA_VERSION });
      expect(
        db.all(
          "SELECT id,adventure_id,data_json->>'adventure_id' AS file,data_json->>'text' AS text FROM annotations",
        ),
      ).toEqual([{ id: 'pin', adventure_id: 'builtin-barrow', file: 'builtin-barrow', text: 'Gate' }]);
    } finally {
      db.close();
    }
  });

  it('upgrades a version 1 database and keeps its rows', () => {
    new Database(dir).close();
    const raw = new DatabaseSync(join(dir, 'bxvtt.db'));
    raw.exec(`${UNDO_VERSION_8} DROP TABLE retired_tokens; DROP TABLE bxapi_garbage; PRAGMA user_version = 1;
      DROP TABLE ability_rolls;
      CREATE TABLE ability_rolls (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL
      );
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now');
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_2', 'Wine', '#882255', 'h2', 'now');
      INSERT INTO ability_rolls (id, owner_user_id, created_at) VALUES ('rol_1', 'usr_1', 'now');`);
    raw.close();
    const db = new Database(dir);
    expect(db.get('PRAGMA user_version')).toEqual({ user_version: SCHEMA_VERSION });
    expect(db.get("SELECT name FROM users WHERE id = 'usr_1'")).toEqual({ name: 'Rhea' });
    // Version 2 added the target handles, and version 7 dropped them.
    expect(db.get("SELECT count(*) AS n FROM sqlite_master WHERE name LIKE 'target_handles%'")).toEqual({
      n: 0,
    });
    // The unreadable old colors moved to the new palette, position by position (R-002).
    expect(db.get("SELECT color FROM users WHERE id = 'usr_1'")).toEqual({ color: USER_COLORS[0] });
    expect(db.get("SELECT color FROM users WHERE id = 'usr_2'")).toEqual({ color: USER_COLORS[7] });
    // An ability roll from before version 6 has no starting rolls yet.
    expect(
      db.get(
        "SELECT owner_user_id, hp_class_id, hp_reroll, gold_rolled_at FROM ability_rolls WHERE id = 'rol_1'",
      ),
    ).toEqual({ owner_user_id: 'usr_1', hp_class_id: null, hp_reroll: null, gold_rolled_at: null });
    db.close();
  });

  it('drops the target handles, battle refusals, and declarations of a version 6 database and keeps its other rows', () => {
    new Database(dir).close();
    const raw = new DatabaseSync(join(dir, 'bxvtt.db'));
    raw.exec(`${UNDO_VERSION_8} CREATE TABLE target_handles (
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
      CREATE TABLE battle_refusals (
        table_id TEXT PRIMARY KEY REFERENCES tables(id) ON DELETE CASCADE,
        session_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        refusals_json TEXT NOT NULL
      );
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now');
      INSERT INTO tables (id, name, invite_code, party_control, auto_resolve, autosave, created_by, created_at)
        VALUES ('tbl_1', 'T', 'code', 'caller', 1, 1, 'usr_1', 'now');
      INSERT INTO target_handles VALUES ('tbl_1', 'ses_1', 'k', 'monster-0001', 'tgt_AAAAAAAAAAAAAAAA', 'goblin', 1);
      INSERT INTO battle_refusals VALUES ('tbl_1', 'ses_1', 3, '[]');
      INSERT INTO declarations (table_id, session_id, member_id, round, declaration_json, user_id, updated_at)
        VALUES ('tbl_1', 'ses_1', 'character-0001', 1,
          '{"character_id":"character-0001","action":"cast","targets":["tgt_AAAAAAAAAAAAAAAA"]}', 'usr_1', 'now');
      PRAGMA user_version = 6;`);
    raw.close();
    const db = new Database(dir);
    expect(db.get('PRAGMA user_version')).toEqual({ user_version: SCHEMA_VERSION });
    expect(db.get("SELECT count(*) AS n FROM sqlite_master WHERE name LIKE 'target_handles%'")).toEqual({
      n: 0,
    });
    expect(db.get("SELECT count(*) AS n FROM sqlite_master WHERE name = 'battle_refusals'")).toEqual({
      n: 0,
    });
    // A declaration from before version 7 names a monster by a handle that no longer exists.
    expect(db.get('SELECT count(*) AS n FROM declarations')).toEqual({ n: 0 });
    expect(db.get("SELECT name FROM tables WHERE id = 'tbl_1'")).toEqual({ name: 'T' });
    db.close();
  });

  it('gives the tables of a version 7 database the standard ruleset, and leaves its rolls and characters without rules', () => {
    new Database(dir).close();
    const raw = new DatabaseSync(join(dir, 'bxvtt.db'));
    raw.exec(`${UNDO_VERSION_8}
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now');
      INSERT INTO tables (id, name, invite_code, party_control, auto_resolve, autosave, created_by, created_at)
        VALUES ('tbl_1', 'T', 'code', 'caller', 1, 1, 'usr_1', 'now');
      INSERT INTO ability_rolls (id, owner_user_id, created_at, hp_class_id, hp_reroll)
        VALUES ('rol_1', 'usr_1', 'now', 'fighter', 1);
      INSERT INTO characters (id, owner_user_id, name, class_id, level, max_hp, created_at)
        VALUES ('chr_1', 'usr_1', 'Brenna', 'fighter', 1, 8, 'now');
      PRAGMA user_version = 7;`);
    raw.close();
    const db = new Database(dir);
    expect(db.get('PRAGMA user_version')).toEqual({ user_version: SCHEMA_VERSION });
    const table = db.get(
      "SELECT ruleset_json, ability_score_rerolls, sub_par_restart FROM tables WHERE id = 'tbl_1'",
    );
    expect(table).toMatchObject({ ability_score_rerolls: 0, sub_par_restart: 0 });
    // The rules such a table played by, whatever a new table starts with today.
    expect(JSON.parse(String(table?.ruleset_json))).toEqual({
      ...osrlibDefaultRuleset(),
      hp_reroll_at_first_level: true,
      individual_initiative: false,
      combat_mode: 'abstract',
    });
    expect(
      db.get(
        "SELECT owner_user_id, hp_class_id, table_id, rules_json, sub_par, character_id, closed_at FROM ability_rolls WHERE id = 'rol_1'",
      ),
    ).toEqual({
      owner_user_id: 'usr_1',
      hp_class_id: 'fighter',
      table_id: null,
      rules_json: null,
      sub_par: 0,
      character_id: null,
      closed_at: null,
    });
    expect(db.get("SELECT creation_rules_json FROM characters WHERE id = 'chr_1'")).toEqual({
      creation_rules_json: null,
    });
    db.close();
  });

  it("adds the table of last round's declarations to a version 8 database and keeps its declarations", () => {
    new Database(dir).close();
    const raw = new DatabaseSync(join(dir, 'bxvtt.db'));
    raw.exec(`${UNDO_VERSION_9}
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now');
      INSERT INTO tables (id, name, invite_code, party_control, auto_resolve, autosave, created_by, created_at)
        VALUES ('tbl_1', 'T', 'code', 'caller', 1, 1, 'usr_1', 'now');
      INSERT INTO declarations (table_id, session_id, member_id, round, declaration_json, user_id, updated_at)
        VALUES ('tbl_1', 'ses_1', 'character-0001', 2, '{"action":"hold"}', 'usr_1', 'now');
      PRAGMA user_version = 8;`);
    raw.close();
    const db = new Database(dir);
    expect(db.get('PRAGMA user_version')).toEqual({ user_version: SCHEMA_VERSION });
    expect(db.get('SELECT count(*) AS n FROM declarations')).toEqual({ n: 1 });
    expect(db.get('SELECT count(*) AS n FROM previous_declarations')).toEqual({ n: 0 });
    db.close();
  });

  it("gives each seat of the table's current game the stored character behind it, and leaves older games without", () => {
    new Database(dir).close();
    const raw = new DatabaseSync(join(dir, 'bxvtt.db'));
    raw.exec(`${UNDO_VERSION_10}
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now');
      INSERT INTO tables (id, name, invite_code, party_control, auto_resolve, autosave, created_by, created_at, session_id)
        VALUES ('tbl_1', 'T', 'code', 'caller', 1, 1, 'usr_1', 'now', 'ses_2'),
               ('tbl_2', 'U', 'code2', 'caller', 1, 1, 'usr_1', 'now', NULL);
      INSERT INTO characters (id, owner_user_id, name, class_id, level, max_hp, created_at) VALUES
        ('chr_1', 'usr_1', 'Brenna', 'fighter', 1, 8, 'now'),
        ('chr_2', 'usr_1', 'Wren', 'thief', 1, 4, 'now'),
        ('chr_3', 'usr_1', 'Wren', 'thief', 1, 5, 'now'),
        ('chr_4', 'usr_1', 'Dov', 'fighter', 1, 6, 'now');
      INSERT INTO roster (id, table_id, character_id, owner_user_id, position, added_at) VALUES
        ('ros_1', 'tbl_1', 'chr_1', 'usr_1', 0, 'now'),
        ('ros_2', 'tbl_1', 'chr_2', 'usr_1', 1, 'now'),
        ('ros_3', 'tbl_1', 'chr_3', 'usr_1', 5, 'now'),
        ('ros_4', 'tbl_1', 'chr_4', 'usr_1', 7, 'now'),
        ('ros_5', 'tbl_2', 'chr_2', 'usr_1', 0, 'now');
      INSERT INTO seats (table_id, session_id, member_id, user_id, name, position) VALUES
        ('tbl_1', 'ses_1', 'character-0001', 'usr_1', 'Wren', 0),
        ('tbl_1', 'ses_2', 'character-0001', 'usr_1', 'Brenna', 0),
        ('tbl_1', 'ses_2', 'character-0002', 'usr_1', 'Wren', 1),
        ('tbl_1', 'ses_2', 'character-0003', 'usr_1', 'Wren', 2),
        ('tbl_1', 'ses_2', 'character-0006', 'usr_1', 'Dov', 3),
        ('tbl_1', 'ses_2', 'character-0007', 'usr_1', 'Mox', 4),
        ('tbl_2', 'ses_3', 'character-0001', 'usr_1', 'Wren', 0);
      PRAGMA user_version = 9;`);
    raw.close();
    const db = new Database(dir);
    expect(db.get('PRAGMA user_version')).toEqual({ user_version: SCHEMA_VERSION });
    const seats = db.all(
      'SELECT session_id, member_id, character_id FROM seats ORDER BY table_id, session_id, member_id',
    );
    expect(seats).toEqual([
      // A game that is over can't match today's roster, so its seats have no character. A save of it can still
      // be restored, and the roster's characters now are not the ones that played it.
      { session_id: 'ses_1', member_id: 'character-0001', character_id: null },
      { session_id: 'ses_2', member_id: 'character-0001', character_id: 'chr_1' },
      // Two characters and two seats are named Wren, and the member numbers tell which is which.
      { session_id: 'ses_2', member_id: 'character-0002', character_id: 'chr_2' },
      { session_id: 'ses_2', member_id: 'character-0003', character_id: 'chr_3' },
      // A name that only one seat and one roster entry have matches even when the order doesn't.
      { session_id: 'ses_2', member_id: 'character-0006', character_id: 'chr_4' },
      // No roster entry has this name.
      { session_id: 'ses_2', member_id: 'character-0007', character_id: null },
      // A table with no game running has no current game.
      { session_id: 'ses_3', member_id: 'character-0001', character_id: null },
    ]);
    // No entry has left a game, and no old save knows its seats.
    expect(db.get('SELECT count(*) AS n FROM roster WHERE left_game <> 0')).toEqual({ n: 0 });
    db.close();
  });

  it('keeps the saves of a version 10 database, with no start hour', () => {
    new Database(dir).close();
    const raw = new DatabaseSync(join(dir, 'bxvtt.db'));
    raw.exec(`${UNDO_VERSION_11}
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now');
      INSERT INTO tables (id, name, invite_code, party_control, auto_resolve, autosave, created_by, created_at)
        VALUES ('tbl_1', 'T', 'code', 'caller', 1, 1, 'usr_1', 'now');
      INSERT INTO saves (id, table_id, session_id, label, autosave, mode, clock_json, adventure_name, created_by,
        created_at, seq) VALUES ('sav_1', 'tbl_1', 'ses_1', NULL, 0, 'town', '{"rounds":60,"turns":1,"days":0}',
        'The Drowned Bell', 'usr_1', 'now', 1);
      PRAGMA user_version = 10;`);
    raw.close();
    const db = new Database(dir);
    expect(db.get('PRAGMA user_version')).toEqual({ user_version: SCHEMA_VERSION });
    expect(db.get('SELECT id, start_hour FROM saves')).toEqual({ id: 'sav_1', start_hour: null });
    db.close();
  });

  it('marks the adventures of a version 11 database as uploaded and read, with no stocking', () => {
    new Database(dir).close();
    const raw = new DatabaseSync(join(dir, 'bxvtt.db'));
    raw.exec(`${UNDO_VERSION_12}
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now');
      INSERT INTO tables (id, name, invite_code, party_control, auto_resolve, autosave, created_by, created_at)
        VALUES ('tbl_1', 'T', 'code', 'caller', 1, 1, 'usr_1', 'now');
      INSERT INTO adventures (id, table_id, info_json, uploaded_by, uploaded_at)
        VALUES ('adv_1', 'tbl_1', '{}', 'usr_1', 'now');
      PRAGMA user_version = 11;`);
    raw.close();
    const db = new Database(dir);
    expect(db.get('PRAGMA user_version')).toEqual({ user_version: SCHEMA_VERSION });
    expect(db.get('SELECT source, unread, stocking_json FROM adventures')).toEqual({
      source: 'uploaded',
      unread: 0,
      stocking_json: null,
    });
    db.close();
  });

  it("adds the table of a tactical battle's declarations to a version 12 database and keeps its other rows", () => {
    new Database(dir).close();
    const raw = new DatabaseSync(join(dir, 'bxvtt.db'));
    raw.exec(`${UNDO_VERSION_13}
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now');
      INSERT INTO tables (id, name, invite_code, party_control, auto_resolve, autosave, created_by, created_at)
        VALUES ('tbl_1', 'T', 'code', 'caller', 1, 1, 'usr_1', 'now');
      INSERT INTO declarations (table_id, session_id, member_id, round, declaration_json, user_id, updated_at)
        VALUES ('tbl_1', 'ses_1', 'character-0001', 2, '{"action":"hold"}', 'usr_1', 'now');
      PRAGMA user_version = 12;`);
    raw.close();
    const db = new Database(dir);
    expect(db.get('PRAGMA user_version')).toEqual({ user_version: SCHEMA_VERSION });
    expect(db.get('SELECT count(*) AS n FROM declarations')).toEqual({ n: 1 });
    expect(db.get('SELECT count(*) AS n FROM tactical_declarations')).toEqual({ n: 0 });
    db.run(
      `INSERT INTO tactical_declarations (table_id, session_id, member_id, kind, round, declaration_json, user_id, updated_at)
       VALUES ('tbl_1', 'ses_1', 'character-0001', 'stored', 0, '{}', 'usr_1', 'now')`,
    );
    db.run("DELETE FROM tables WHERE id = 'tbl_1'");
    expect(db.get('SELECT count(*) AS n FROM tactical_declarations')).toEqual({ n: 0 });
    db.close();
  });

  it('adds the default table settings column to a version 13 database and keeps its users without one', () => {
    new Database(dir).close();
    const raw = new DatabaseSync(join(dir, 'bxvtt.db'));
    raw.exec(`${UNDO_VERSION_14}
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now');
      PRAGMA user_version = 13;`);
    raw.close();
    const db = new Database(dir);
    expect(db.get('PRAGMA user_version')).toEqual({ user_version: SCHEMA_VERSION });
    expect(db.get("SELECT name, table_defaults_json FROM users WHERE id = 'usr_1'")).toEqual({
      name: 'Rhea',
      table_defaults_json: null,
    });
    db.close();
  });

  it('gives every seat of a version 14 database to a player character', () => {
    new Database(dir).close();
    const raw = new DatabaseSync(join(dir, 'bxvtt.db'));
    raw.exec(`${UNDO_VERSION_15}
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now');
      INSERT INTO tables (id, name, invite_code, created_by, created_at, party_control, auto_resolve, autosave)
        VALUES ('tbl_1', 'Table', 'code', 'usr_1', 'now', 'caller', 1, 1);
      INSERT INTO seats (table_id, session_id, member_id, user_id, name, position)
        VALUES ('tbl_1', 'ses_1', 'character-0001', 'usr_1', 'Hild', 0);
      PRAGMA user_version = 14;`);
    raw.close();
    const db = new Database(dir);
    expect(db.get('PRAGMA user_version')).toEqual({ user_version: SCHEMA_VERSION });
    expect(db.get('SELECT name, user_id, player_character, waits FROM seats')).toEqual({
      name: 'Hild',
      user_id: 'usr_1',
      player_character: 1,
      waits: 0,
    });
    db.close();
  });

  it('makes every table of a version 15 database refereed, and keeps its members and settings', () => {
    new Database(dir).close();
    const raw = new DatabaseSync(join(dir, 'bxvtt.db'));
    raw.exec(`${UNDO_VERSION_16}
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now');
      INSERT INTO tables (id, name, invite_code, created_by, created_at, party_control, auto_resolve, autosave)
        VALUES ('tbl_1', 'Table', 'code', 'usr_1', 'now', 'caller', 0, 1);
      INSERT INTO members (table_id, user_id, role, joined_at) VALUES ('tbl_1', 'usr_1', 'referee', 'now');
      PRAGMA user_version = 15;`);
    raw.close();
    const db = new Database(dir);
    expect(db.get('PRAGMA user_version')).toEqual({ user_version: SCHEMA_VERSION });
    expect(db.get('SELECT name, party_control, auto_resolve, refereed, adventure_id FROM tables')).toEqual({
      name: 'Table',
      party_control: 'caller',
      auto_resolve: 0,
      refereed: 1,
      adventure_id: null,
    });
    expect(db.get('SELECT user_id, role FROM members')).toEqual({ user_id: 'usr_1', role: 'referee' });
    db.close();
  });

  it('adds the adventures that belong to a person to a version 16 database, and keeps its tables', () => {
    new Database(dir).close();
    const raw = new DatabaseSync(join(dir, 'bxvtt.db'));
    raw.exec(`${UNDO_VERSION_17}
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now');
      INSERT INTO tables (id, name, invite_code, created_by, created_at, party_control, auto_resolve, autosave,
        refereed, adventure_id)
        VALUES ('tbl_1', 'Barrow', 'code', 'usr_1', 'now', 'anyone', 1, 1, 0, 'builtin-barrow');
      INSERT INTO adventures (id, table_id, info_json, uploaded_by, uploaded_at)
        VALUES ('adv_1', 'tbl_1', '{}', 'usr_1', 'now');
      PRAGMA user_version = 16;`);
    raw.close();
    const db = new Database(dir);
    expect(db.get('PRAGMA user_version')).toEqual({ user_version: SCHEMA_VERSION });
    expect(db.get('SELECT adventure_id FROM tables')).toEqual({ adventure_id: 'builtin-barrow' });
    expect(db.all('SELECT id FROM adventures')).toEqual([{ id: 'adv_1' }]);
    expect(db.all('SELECT * FROM personal_adventures')).toEqual([]);
    db.close();
  });

  it('gives each game with no referee from version 17 the usual size of a ready-made party', () => {
    new Database(dir).close();
    const raw = new DatabaseSync(join(dir, 'bxvtt.db'));
    raw.exec(`${UNDO_VERSION_18}
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now');
      INSERT INTO tables (id, name, invite_code, created_by, created_at, party_control, auto_resolve, autosave, refereed)
        VALUES ('tbl_0', 'Barrow', 'one', 'usr_1', 'now', 'anyone', 1, 1, 0),
               ('tbl_1', 'Table', 'two', 'usr_1', 'now', 'anyone', 1, 1, 1);
      INSERT INTO characters (id, owner_user_id, name, class_id, level, max_hp, created_at)
        VALUES ('chr_1', 'usr_1', 'Wren', 'fighter', 1, 8, 'now');
      PRAGMA user_version = 17;`);
    raw.close();
    const db = new Database(dir);
    expect(db.all('SELECT id, ready_made_size FROM tables ORDER BY id')).toEqual([
      { id: 'tbl_0', ready_made_size: 6 },
      { id: 'tbl_1', ready_made_size: null },
    ]);
    // A character from before belongs to the person who made it.
    expect(db.get('SELECT table_id FROM characters')).toEqual({ table_id: null });
    db.close();
  });

  it('adds whom a declaration is for to a version 18 database, and keeps its declarations', () => {
    new Database(dir).close();
    const raw = new DatabaseSync(join(dir, 'bxvtt.db'));
    raw.exec(`${UNDO_VERSION_19}
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now');
      INSERT INTO tables (id, name, invite_code, created_by, created_at, party_control, auto_resolve, autosave)
        VALUES ('tbl_1', 'Barrow', 'code', 'usr_1', 'now', 'anyone', 1, 1);
      INSERT INTO declarations (table_id, session_id, member_id, round, declaration_json, user_id, updated_at)
        VALUES ('tbl_1', 'ses_1', 'character-0001', 0, '{}', 'usr_1', 'now');
      PRAGMA user_version = 18;`);
    raw.close();
    const db = new Database(dir);
    expect(db.get('PRAGMA user_version')).toEqual({ user_version: SCHEMA_VERSION });
    expect(db.get('SELECT user_id, for_user_id FROM declarations')).toEqual({
      user_id: 'usr_1',
      for_user_id: null,
    });
    db.close();
  });

  it('counts a version 19 database as connected to at its upgrade, and forgets a next game that is deleted', () => {
    new Database(dir).close();
    const raw = new DatabaseSync(join(dir, 'bxvtt.db'));
    raw.exec(`${UNDO_VERSION_20}
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now');
      INSERT INTO tables (id, name, invite_code, created_by, created_at, party_control, auto_resolve, autosave,
        refereed, adventure_id)
        VALUES ('tbl_1', 'Barrow', 'code', 'usr_1', '2026-01-01T00:00:00Z', 'anyone', 1, 1, 0, 'builtin-barrow'),
          ('tbl_2', 'Barrow', 'code2', 'usr_1', '2026-01-01T00:00:00Z', 'anyone', 1, 1, 0, 'builtin-barrow');
      INSERT INTO members (table_id, user_id, role, joined_at) VALUES ('tbl_1', 'usr_1', 'player', 'now');
      PRAGMA user_version = 19;`);
    raw.close();
    const db = new Database(dir);
    expect(db.get('PRAGMA user_version')).toEqual({ user_version: SCHEMA_VERSION });
    expect(db.get('SELECT last_played_at FROM members')).toEqual({ last_played_at: null });
    expect(
      db.get("SELECT count(*) AS n FROM tables WHERE last_connected_at > strftime('%Y', 'now', '-1 day')"),
    ).toEqual({ n: 2 });
    db.run("UPDATE tables SET next_table_id = 'tbl_2' WHERE id = 'tbl_1'");
    db.run("DELETE FROM tables WHERE id = 'tbl_2'");
    expect(db.get('SELECT id, next_table_id FROM tables')).toEqual({ id: 'tbl_1', next_table_id: null });
    db.close();
  });

  it("moves each user's token of a version 20 database to a sign-in, and back", () => {
    new Database(dir).close();
    const path = join(dir, 'bxvtt.db');
    const older = new DatabaseSync(path);
    older.exec(`${UNDO_VERSION_21}
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES
        ('usr_1', 'Rhea', '#e69f00', '${hashToken('bxt_rhea')}', 'now'),
        ('usr_2', 'Wine', '#e69f00', '${hashToken('bxt_wine')}', 'now');
      PRAGMA user_version = 20;`);
    older.close();

    const db = new Database(dir);
    const signIns = new SignIns(db, 20, SYSTEM_CLOCK);
    expect(signIns.find('bxt_rhea')?.userId).toBe('usr_1');
    expect(signIns.find('bxt_wine')?.userId).toBe('usr_2');
    const second = signIns.add('usr_1');
    signIns.end(hashToken('bxt_wine'));
    db.close();

    const back = new DatabaseSync(path);
    back.exec(UNDO_VERSION_21);
    // The older server knows one browser of each user, and a token that was signed out doesn't come back.
    expect(back.prepare('SELECT id, token_hash FROM users ORDER BY id').all()).toEqual([
      { id: 'usr_1', token_hash: hashToken(second) },
      { id: 'usr_2', token_hash: 'usr_2' },
    ]);
    back.close();
  });

  it('gives a version 24 database an empty table of checks, and opens it again', () => {
    new Database(dir).close();
    const older = new DatabaseSync(join(dir, 'bxvtt.db'));
    older.exec(`${UNDO_VERSION_25}
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now');
      PRAGMA user_version = 24;`);
    older.close();
    for (const checks of [0, 1]) {
      const db = new Database(dir);
      expect(db.get('SELECT name FROM users')).toEqual({ name: 'Rhea' });
      expect(db.all('SELECT * FROM adventure_checks')).toHaveLength(checks);
      if (checks === 0)
        db.run(
          "INSERT INTO adventure_checks (adventure_key, combat_mode, engine_version) VALUES ('adv_1', 'abstract', '1')",
        );
      db.close();
    }
  });

  it('raises the number of every table once from version 25, so none from before the upgrade comes back', () => {
    new Database(dir).close();
    const older = new DatabaseSync(join(dir, 'bxvtt.db'));
    older.exec(`${UNDO_VERSION_26}
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now');
      INSERT INTO tables (id, name, invite_code, created_by, created_at, party_control, auto_resolve, autosave, session_id, game_number)
        VALUES ('tbl_1', 'Playing', 'A', 'usr_1', 'now', 'anyone', 1, 1, 'ses_1', 0),
               ('tbl_2', 'In the lobby', 'B', 'usr_1', 'now', 'anyone', 1, 1, NULL, 3);
      PRAGMA user_version = 25;`);
    older.close();
    const numbers = (db: Database) => db.all('SELECT game_number FROM tables ORDER BY id');
    const db = new Database(dir);
    expect(numbers(db)).toEqual([{ game_number: 1 }, { game_number: 4 }]);
    db.close();
    const again = new Database(dir);
    expect(numbers(again)).toEqual([{ game_number: 1 }, { game_number: 4 }]);
    again.close();
  });

  it('numbers the games of a version 23 database', () => {
    new Database(dir).close();
    const older = new DatabaseSync(join(dir, 'bxvtt.db'));
    older.exec(`${UNDO_VERSION_24}
      INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now');
      INSERT INTO tables (id, name, invite_code, created_by, created_at, party_control, auto_resolve, autosave, session_id)
        VALUES ('tbl_1', 'Table', 'A', 'usr_1', 'now', 'anyone', 1, 1, 'ses_1');
      PRAGMA user_version = 23;`);
    older.close();
    const db = new Database(dir);
    expect(db.get('SELECT session_id, game_number FROM tables')).toEqual({
      session_id: 'ses_1',
      game_number: 1,
    });
    db.close();
  });

  it('keeps the kind of a table, and refuses a referee in a game that has none', () => {
    const db = new Database(':memory:');
    db.run(
      "INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now')",
    );
    for (const refereed of [0, 1]) {
      const id = `tbl_${refereed}`;
      db.run(
        `INSERT INTO tables (id, name, invite_code, created_by, created_at, party_control, auto_resolve, autosave, refereed)
         VALUES (?, 'Table', ?, 'usr_1', 'now', 'anyone', 1, 1, ?)`,
        id,
        id,
        refereed,
      );
      const change = () => db.run('UPDATE tables SET refereed = ? WHERE id = ?', 1 - refereed, id);
      expect(change).toThrow(/keeps its kind/);
    }
    const join = (table: string, role: string) =>
      db.run(
        "INSERT INTO members (table_id, user_id, role, joined_at) VALUES (?, 'usr_1', ?, 'now')",
        table,
        role,
      );
    const promote = (table: string) =>
      db.run("UPDATE members SET role = 'referee' WHERE table_id = ?", table);
    expect(() => join('tbl_0', 'referee')).toThrow(/no referee/);
    join('tbl_0', 'player');
    expect(() => promote('tbl_0')).toThrow(/no referee/);
    join('tbl_1', 'player');
    expect(promote('tbl_1')).toBe(1);
    db.close();
  });

  it('refuses a database from a newer server', () => {
    new Database(dir).close();
    const raw = new DatabaseSync(join(dir, 'bxvtt.db'));
    raw.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    raw.close();
    expect(() => new Database(dir)).toThrow(/layout version/);
  });
  it('signs out the browser that was unused longest, and writes the time of use sparingly', () => {
    const db = new Database(':memory:');
    db.run(
      "INSERT INTO users (id, name, color, token_hash, created_at) VALUES ('usr_1', 'Rhea', '#e69f00', 'h', 'now')",
    );
    let time = Date.parse('2026-12-23T10:00:00Z');
    const signIns = new SignIns(db, 2, { ...SYSTEM_CLOCK, now: () => time });
    const lastUse = (token: string) =>
      db.get('SELECT last_used_at FROM user_tokens WHERE token_hash = ?', hashToken(token))?.last_used_at;
    const first = signIns.add('usr_1');
    time += 60_000;
    const second = signIns.add('usr_1');
    signIns.find(first);
    expect(lastUse(first)).toBe('2026-12-23T10:00:00Z');
    time += 2 * 60 * 60_000;
    signIns.find(first);
    expect(lastUse(first)).toBe('2026-12-23T12:01:00Z');
    const third = signIns.add('usr_1');
    expect([first, second, third].map((token) => signIns.find(token) !== null)).toEqual([true, false, true]);
    expect(signIns.endedBy(hashToken(second))).toBe('limit');
    signIns.replaceAll('usr_1');
    expect(signIns.endedBy(hashToken(first))).toBe('rejoin');
    db.close();
  });
});
