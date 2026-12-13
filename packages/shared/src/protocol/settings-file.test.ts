import { describe, expect, it } from 'vitest';
import { osrlibDefaultRuleset } from './rulesets';
import type { TableSettings } from './tables';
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
