import { describe, expect, it } from 'vitest';
import { osrlibDefaultRuleset } from './rulesets';
import type { TableSettings } from './tables';
import { UpdateTableRequest } from './tables';
import {
  SETTINGS_FILE_MAX_BYTES,
  TableSettingsFile,
  readSettingsFile,
  settingsFileOf,
  settingsInclude,
} from './settings-file';

const SETTINGS: TableSettings = {
  party_control: 'anyone',
  caller_user_id: 'usr_caller',
  auto_resolve: false,
  autosave: true,
  ruleset: { ...osrlibDefaultRuleset(), ability_score_method: '4d6_drop_lowest' },
  ability_score_rerolls: null,
  sub_par_restart: true,
};

describe('readSettingsFile', () => {
  it('reads a saved file back as the change that gives a table the same settings, without the caller', () => {
    const file = settingsFileOf(SETTINGS);
    expect(TableSettingsFile.parse(file)).toEqual(file);
    const read = readSettingsFile(JSON.stringify(file));
    expect(read).toEqual({
      kind: 'ok',
      patch: {
        party_control: 'anyone',
        auto_resolve: false,
        autosave: true,
        ruleset: SETTINGS.ruleset,
        ability_score_rerolls: null,
        sub_par_restart: true,
      },
      unknown: [],
      invalid: [],
    });
  });

  it("reports text that isn't a settings file, and a file from a newer version", () => {
    const file = settingsFileOf(SETTINGS);
    expect(readSettingsFile('{"format":')).toEqual({ kind: 'not_settings' });
    expect(readSettingsFile('[]')).toEqual({ kind: 'not_settings' });
    expect(readSettingsFile(JSON.stringify({ ...file, format: 'bxvtt-save' }))).toEqual({
      kind: 'not_settings',
    });
    expect(readSettingsFile(JSON.stringify({ ...file, settings: [] }))).toEqual({ kind: 'not_settings' });
    const padded = JSON.stringify({ ...file, note: 'x'.repeat(SETTINGS_FILE_MAX_BYTES) });
    expect(readSettingsFile(padded)).toEqual({ kind: 'not_settings' });
    expect(readSettingsFile(JSON.stringify({ ...file, version: 2 }))).toEqual({ kind: 'newer' });
  });

  it('keeps what it knows and reports unknown keys and values it rejects, dropping the name and the caller', () => {
    const read = readSettingsFile(
      JSON.stringify({
        format: 'bxvtt-table-settings',
        version: 1,
        settings: {
          name: 'Thursday',
          caller_user_id: 'usr_1',
          party_control: 'everyone',
          autosave: false,
          ability_score_rerolls: 100,
          lantern_colour: 'green',
          ruleset: { thac0_arithmetic: true, encumbrance: 'heavy', retired_rule: 1 },
        },
      }),
    );
    expect(read).toEqual({
      kind: 'ok',
      patch: { autosave: false, ruleset: { thac0_arithmetic: true } },
      unknown: [
        { key: 'lantern_colour', value: 'green' },
        { key: 'retired_rule', value: 1 },
      ],
      invalid: [
        { key: 'party_control', value: 'everyone' },
        { key: 'ability_score_rerolls', value: 100 },
        { key: 'encumbrance', value: 'heavy' },
      ],
    });
  });
  it('reads hostile text as a change that the table update accepts, with nothing from the prototype', () => {
    // JSON.parse makes "__proto__" an own key, as a file from anywhere can have it.
    const text = `{"format":"bxvtt-table-settings","version":1,"settings":{
      "__proto__":{"autosave":false},"constructor":{"prototype":{"x":1}},"toString":1,
      "name":"Thursday","caller_user_id":"usr_1","sub_par_restart":"yes","ability_score_rerolls":-1,
      "ruleset":{"__proto__":{"thac0_arithmetic":true},"constructor":true,"hasOwnProperty":1,"weapon_reload":true}}}`;
    const read = readSettingsFile(text);
    if (read.kind !== 'ok') throw new Error(`Read as ${read.kind}.`);
    expect(read.patch).toEqual({ ruleset: { weapon_reload: true } });
    expect(Object.getPrototypeOf(read.patch)).toBe(Object.prototype);
    expect(read.unknown.map((entry) => entry.key)).toEqual([
      '__proto__',
      'constructor',
      'toString',
      '__proto__',
      'constructor',
      'hasOwnProperty',
    ]);
    expect(read.invalid.map((entry) => entry.key)).toEqual(['sub_par_restart', 'ability_score_rerolls']);
    expect(UpdateTableRequest.parse({ settings: read.patch })).toEqual({ settings: read.patch });
  });

  it("reports a ruleset that isn't an object, and leaves a setting the file lacks out of the change", () => {
    for (const ruleset of [[], 'standard', null, 3]) {
      const read = readSettingsFile(
        JSON.stringify({
          format: 'bxvtt-table-settings',
          version: 1,
          settings: { autosave: false, ruleset },
        }),
      );
      expect(read).toEqual({
        kind: 'ok',
        patch: { autosave: false },
        unknown: [],
        invalid: [{ key: 'ruleset', value: ruleset }],
      });
    }
    // A file with no settings it knows changes nothing.
    expect(readSettingsFile('{"format":"bxvtt-table-settings","settings":{}}')).toEqual({
      kind: 'ok',
      patch: {},
      unknown: [],
      invalid: [],
    });
  });
});

describe('settingsInclude', () => {
  it('says whether a table already has every value of a change', () => {
    expect(
      settingsInclude({ autosave: true, ruleset: { ability_score_method: '4d6_drop_lowest' } }, SETTINGS),
    ).toBe(true);
    expect(settingsInclude({ ability_score_rerolls: 0 }, SETTINGS)).toBe(false);
    expect(
      settingsInclude({ ruleset: { thac0_arithmetic: !SETTINGS.ruleset.thac0_arithmetic } }, SETTINGS),
    ).toBe(false);
  });
});
