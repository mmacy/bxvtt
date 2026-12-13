import { describe, expect, it } from 'vitest';
import {
  entriesMessage,
  invalidValuesSentence,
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
