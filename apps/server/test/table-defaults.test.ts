import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isProblem } from '@bxvtt/shared/client';
import type { TableSettings, TableSettingsFile } from '@bxvtt/shared/protocol';
import { settingsFileOf } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import { createUser, startServer } from './helpers';

describe("a user's default table settings", () => {
  let server: TestServer;
  let rhea: TestUser;
  let otto: TestUser;

  beforeAll(async () => {
    server = await startServer();
    rhea = await createUser(server, 'Rhea');
    otto = await createUser(server, 'Otto');
  });

  afterAll(async () => {
    await server.close();
  });

  /** Stores a default as raw JSON, as an older or newer server might have stored it. */
  function storeRaw(user: TestUser, text: string): void {
    server.server.ctx.db.run('UPDATE users SET table_defaults_json = ? WHERE id = ?', text, user.id);
  }

  it('starts with none, and a new table gets the built-in settings', async () => {
    expect(await rhea.client.getTableDefaults()).toEqual({ defaults: null });
    const { items } = await rhea.client.listRulesets();
    const table = await rhea.client.createTable({ name: 'Built-in' });
    expect(table.settings).toEqual({
      party_control: 'caller',
      caller_user_id: null,
      auto_resolve: true,
      autosave: true,
      ruleset: items[0]?.ruleset,
      ability_score_rerolls: 0,
      sub_par_restart: false,
    });
    const anonymous = await fetch(`${server.url}/api/users/me/table-defaults`);
    expect(anonymous.status).toBe(401);
  });

  it("stores a default, starts the user's new tables from it without a caller, and changes no table", async () => {
    const first = await rhea.client.createTable({ name: 'First' });
    const changed = await rhea.client.updateTable(first.id, {
      settings: {
        party_control: 'anyone',
        caller_user_id: rhea.id,
        auto_resolve: false,
        autosave: false,
        ability_score_rerolls: null,
        sub_par_restart: true,
        ruleset: { ability_score_method: '4d6_drop_lowest', combat_mode: 'tactical' },
      },
    });
    const file = settingsFileOf(changed.settings);
    expect(file.settings).not.toHaveProperty('caller_user_id');
    expect(await rhea.client.setTableDefaults(file)).toEqual({ defaults: file });
    expect(await rhea.client.getTableDefaults()).toEqual({ defaults: file });

    const second = await rhea.client.createTable({ name: 'Second' });
    expect(second.settings).toEqual({ ...changed.settings, caller_user_id: null });
    // Another user's tables keep the built-in settings.
    const others = await otto.client.createTable({ name: 'Otto table' });
    expect(others.settings.party_control).toBe('caller');
    expect(await otto.client.getTableDefaults()).toEqual({ defaults: null });

    // Clearing the default changes no table, and the next table gets the built-in settings again.
    await rhea.client.clearTableDefaults();
    expect(await rhea.client.getTableDefaults()).toEqual({ defaults: null });
    expect((await rhea.client.getTable(second.id)).settings).toEqual(second.settings);
    const third = await rhea.client.createTable({ name: 'Third' });
    expect(third.settings).toEqual(others.settings);
  });

  it('refuses a default that is not a whole settings file of this version', async () => {
    const table = await rhea.client.createTable({ name: 'Refusals' });
    const file = settingsFileOf(table.settings);
    const { ruleset } = file.settings;
    const { thac0_arithmetic: _dropped, ...partialRuleset } = ruleset;
    const bodies: unknown[] = [
      { ...file, format: 'something-else' },
      { ...file, version: 2 },
      { ...file, settings: { ...file.settings, caller_user_id: rhea.id } },
      { ...file, settings: { ...file.settings, party_control: 'everyone' } },
      { ...file, settings: { ...file.settings, ruleset: { ...ruleset, not_a_rule: true } } },
      { ...file, settings: { ...file.settings, ruleset: partialRuleset } },
    ];
    for (const body of bodies) {
      await expect(rhea.client.setTableDefaults(body as TableSettingsFile)).rejects.toSatisfy((error) =>
        isProblem(error, 'validation_error'),
      );
    }
    expect(await rhea.client.getTableDefaults()).toEqual({ defaults: null });
  });

  it('creates a table from a stored default that an older server wrote, keeping what this server allows', async () => {
    const { items } = await rhea.client.listRulesets();
    const standard = items[0]?.ruleset;
    if (standard === undefined) throw new Error('no standard ruleset');
    // It was saved before bxvtt had these rules, or before a new game started with today's values of the last two.
    const {
      weapon_reload: _reload,
      combat_mode: _mode,
      individual_initiative: _initiative,
      ...olderRuleset
    } = standard;
    storeRaw(
      rhea,
      JSON.stringify({
        format: 'bxvtt-table-settings',
        version: 1,
        settings: {
          party_control: 'anyone',
          auto_resolve: 'sometimes',
          ability_score_rerolls: 3,
          caller_user_id: otto.id,
          old_setting: true,
          ruleset: { ...olderRuleset, thac0_arithmetic: true, encumbrance: 'heavy', retired_rule: true },
        },
      }),
    );
    const expected: TableSettings = {
      party_control: 'anyone',
      caller_user_id: null,
      // An invalid value and a missing setting take the built-in value.
      auto_resolve: true,
      autosave: true,
      ability_score_rerolls: 3,
      sub_par_restart: false,
      // A missing rule takes the value it had when no default could state another, an invalid one too, and an unknown
      // one falls away. So the person's games keep side initiative and battles without a map.
      ruleset: {
        ...standard,
        thac0_arithmetic: true,
        combat_mode: 'abstract',
        individual_initiative: false,
      },
    };
    const table = await rhea.client.createTable({ name: 'From an older default' });
    expect(table.settings).toEqual(expected);
    const { caller_user_id: _caller, ...withoutCaller } = expected;
    expect(await rhea.client.getTableDefaults()).toEqual({ defaults: settingsFileOf(withoutCaller) });
  });

  it('leaves battles without a map and side initiative to a person who saved them, in both kinds of game', async () => {
    const pat = await createUser(server, 'Pat');
    const { settings } = await pat.client.createTable({ name: 'Mine' });
    const ruleset = { ...settings.ruleset, combat_mode: 'abstract', individual_initiative: false } as const;
    await pat.client.setTableDefaults(settingsFileOf({ ...settings, ruleset }));
    const kept = { combat_mode: 'abstract', individual_initiative: false };
    expect((await pat.client.createTable({ name: 'Next' })).settings.ruleset).toMatchObject(kept);
    const game = await pat.client.createTable({ kind: 'no_referee', adventure_id: 'builtin-barrow' });
    expect(game.settings.ruleset).toMatchObject(kept);
    // Without a default, both kinds start on a grid with individual initiative.
    await pat.client.clearTableDefaults();
    const started = { combat_mode: 'tactical', individual_initiative: true };
    expect((await pat.client.createTable({ name: 'After' })).settings.ruleset).toMatchObject(started);
    const again = await pat.client.createTable({ kind: 'no_referee', adventure_id: 'builtin-barrow' });
    expect(again.settings.ruleset).toMatchObject(started);
  });

  it('creates a table with the built-in settings when the stored default is unreadable', async () => {
    const builtIn = (await otto.client.createTable({ name: 'Built-in again' })).settings;
    const unreadable = [
      'not json',
      JSON.stringify({ format: 'bxvtt-table-settings', version: 2, settings: { party_control: 'anyone' } }),
      JSON.stringify({ format: 'other', version: 1, settings: {} }),
    ];
    for (const text of unreadable) {
      storeRaw(rhea, text);
      expect(await rhea.client.getTableDefaults()).toEqual({ defaults: null });
      const table = await rhea.client.createTable({ name: 'Unreadable default' });
      expect(table.settings).toEqual(builtIn);
    }
  });
});
