import { osrlibDefaultRuleset, readSettingsObject, type TableSettings } from '@bxvtt/shared/protocol';
import { describe, expect, it } from 'vitest';
import {
  entriesMessage,
  gameDefaultFile,
  gameRulesFile,
  gameRulesPatch,
  hasStandardGameRules,
  invalidValuesSentence,
  isDefaultSettings,
  settingsFileName,
  unknownRulesSentence,
} from './settingsFile';

describe('settingsFileName', () => {
  it('names the file after the table, with each character a file name cannot hold as a space', () => {
    expect(settingsFileName('Thursday at the Drowned Bell')).toBe(
      'Thursday at the Drowned Bell settings.json',
    );
    expect(settingsFileName('  Bell: the "pit" <2>? ')).toBe('Bell  the  pit   2 settings.json');
    expect(settingsFileName('a/b\\c*d|e')).toBe('a b c d e settings.json');
    expect(settingsFileName('/:*?')).toBe('table settings.json');
  });
});

describe('the load confirmation', () => {
  it('counts the rules and the values the table will not use', () => {
    expect(unknownRulesSentence(1)).toBe(
      "The file has 1 setting that this version of bxvtt doesn't know, so the table won't use it.",
    );
    expect(unknownRulesSentence(3)).toBe(
      "The file has 3 settings that this version of bxvtt doesn't know, so the table won't use them.",
    );
    expect(invalidValuesSentence(1)).toBe(
      "The file has 1 setting with a value that this version of bxvtt doesn't allow, so the table keeps its current value.",
    );
    expect(invalidValuesSentence(2)).toBe(
      "The file has 2 settings with values that this version of bxvtt doesn't allow, so the table keeps their current values.",
    );
    expect(
      entriesMessage([
        { key: 'lantern_light', value: true },
        { key: 'encumbrance', value: 'heavy' },
      ]),
    ).toBe('lantern_light: true\nencumbrance: "heavy"');
  });
});

describe('the rules of a game with no referee', () => {
  const standard = { id: 'standard' as const, ruleset: osrlibDefaultRuleset() };
  const settings: TableSettings = {
    party_control: 'anyone',
    caller_user_id: null,
    auto_resolve: true,
    autosave: true,
    ability_score_rerolls: 0,
    sub_par_restart: false,
    ruleset: { ...standard.ruleset, companion_control: 'player' },
  };

  it('takes from a file only what such a game can change', () => {
    expect(
      gameRulesPatch({
        party_control: 'caller',
        auto_resolve: false,
        autosave: false,
        ability_score_rerolls: null,
        ruleset: { companion_control: 'referee', individual_initiative: true },
      }),
    ).toEqual({ ability_score_rerolls: null, ruleset: { individual_initiative: true } });
    expect(gameRulesPatch({ ruleset: { companion_control: 'referee' } })).toEqual({});
  });

  it('saves a file that any table reads, and that says nothing of how a table runs', () => {
    const read = readSettingsObject(gameRulesFile(settings));
    if (read.kind !== 'ok') throw new Error(read.kind);
    expect(read).toMatchObject({ unknown: [], invalid: [] });
    expect(read.patch.party_control).toBeUndefined();
    expect(read.patch.ruleset).not.toHaveProperty('companion_control');
    expect(settingsFileName('The Drowned Bell', true)).toBe('The Drowned Bell rules.json');
  });

  it('keeps the rest of the person’s default when the game’s rules become it', () => {
    const first = gameDefaultFile(settings, null, standard);
    expect(first.settings).toMatchObject({
      party_control: 'caller',
      ruleset: { companion_control: standard.ruleset.companion_control },
    });
    const kept = { ...first, settings: { ...first.settings, autosave: false } };
    const next = gameDefaultFile({ ...settings, sub_par_restart: true }, kept, standard);
    expect(next.settings).toMatchObject({ autosave: false, sub_par_restart: true });
    expect(isDefaultSettings(first, settings, true)).toBe(true);
    expect(isDefaultSettings(next, settings, true)).toBe(false);
  });

  it('is standard whoever controls companions, until a rule changes', () => {
    expect(hasStandardGameRules(settings, [standard])).toBe(true);
    expect(hasStandardGameRules({ ...settings, sub_par_restart: true }, [standard])).toBe(false);
    expect(hasStandardGameRules({ ...settings, ability_score_rerolls: null }, [standard])).toBe(false);
  });
});
