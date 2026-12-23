/**
 * The words and the file name around a table settings file. `readSettingsFile` from the protocol reads the file,
 * and the server checks every setting it changes.
 */
import {
  BUILT_IN_TABLE_SETTINGS,
  SETTINGS_FILE_FORMAT,
  SETTINGS_FILE_VERSION,
  readSettingsObject,
  settingsFileOf,
  settingsInclude,
  type Ruleset,
  type SettingsFileEntry,
  type SettingsPatch,
  type StartingRuleset,
  type TableSettings,
  type TableSettingsFile,
} from '@bxvtt/shared/protocol';
import { CREATION_RULE_FIELDS, GAME_PLAY_FIELDS, hasStandardPlayRules, pickRules } from './rules';

/** The characters that a file name can't hold on some systems. Each becomes a space. */
const UNSAFE_IN_FILE_NAME = /[/\\:*?"<>|]/g;

/**
 * The name of the file that saves a table's settings: `{table name} settings.json`, or `{adventure} rules.json` for a
 * game with no referee, whose name is its adventure's.
 *
 * @param tableName - The table's name.
 * @param inGame - Whether the table is a game with no referee.
 */
export function settingsFileName(tableName: string, inGame = false): string {
  const base = tableName.replace(UNSAFE_IN_FILE_NAME, ' ').trim();
  return inGame
    ? `${base === '' ? 'game' : base} rules.json`
    : `${base === '' ? 'table' : base} settings.json`;
}

/**
 * The sentence about the rules in a file that this version doesn't have.
 *
 * @param count - How many there are, at least 1.
 */
export function unknownRulesSentence(count: number): string {
  return count === 1
    ? "The file has 1 setting that this version of bxvtt doesn't know, so the table won't use it."
    : `The file has ${count} settings that this version of bxvtt doesn't know, so the table won't use them.`;
}

/**
 * The sentence about the settings in a file whose values this version doesn't allow.
 *
 * @param count - How many there are, at least 1.
 */
export function invalidValuesSentence(count: number): string {
  return count === 1
    ? "The file has 1 setting with a value that this version of bxvtt doesn't allow, so the table keeps its current value."
    : `The file has ${count} settings with values that this version of bxvtt doesn't allow, so the table keeps their current values.`;
}

/** The words of the settings dialog that differ between a table with a referee and a game with no referee. */
export interface SettingsWords {
  /** The dialog's title. */
  title: string;
  /** Under the title, for a person who may change the settings. */
  note: string;
  /** Under the title, for a person who may only read them. */
  readOnly: string;
  notSettings: string;
  changeFailed: string;
  /** Under **Save as my default**. */
  defaultHint: string;
  /** Under the badge **Your default**. */
  isDefaultHint: string;
  /** What replacing a default does. */
  replaceDefault: string;
  loadTitle: string;
  loadBody: (file: string) => string;
  unusedKeys: string;
  unusedValues: string;
  /** About the keys in a file that this version doesn't have. The number is at least 1. */
  unknownKeys: (count: number) => string;
  /** About the keys in a file whose values this version doesn't allow. The number is at least 1. */
  invalidValues: (count: number) => string;
}

/** The words at a table with a referee. */
export const TABLE_WORDS: SettingsWords = {
  title: 'Table settings',
  note: 'Changes save to this table as you make them.',
  readOnly: 'Only a referee can change these settings.',
  notSettings: "It isn't a bxvtt table settings file.",
  changeFailed: "Couldn't change the table settings",
  defaultHint: 'Tables you create later start with these settings.',
  isDefaultHint:
    'Tables you create later start with these settings. You can clear your default on the home page.',
  replaceDefault: "Tables you create later start with this table's settings instead.",
  loadTitle: "Replace this table's settings?",
  loadBody: (file) =>
    `The settings in ${file} replace this table's settings, except the table name and the caller.`,
  unusedKeys: "Settings the table won't use",
  unusedValues: "Values the table won't use",
  unknownKeys: unknownRulesSentence,
  invalidValues: invalidValuesSentence,
};

/** The words in a game with no referee. */
export const GAME_WORDS: SettingsWords = {
  title: 'Game rules',
  note: 'Changes apply as you make them.',
  readOnly: 'This game plays by the rules it began with.',
  notSettings: "It isn't a bxvtt rules file.",
  changeFailed: "Couldn't change the rules",
  defaultHint: 'Games you start later use these rules.',
  isDefaultHint: 'Games you start later use these rules.',
  replaceDefault: "Games you start later use this game's rules instead.",
  loadTitle: "Replace this game's rules?",
  loadBody: (file) => `The rules in ${file} replace this game's rules.`,
  unusedKeys: "Rules the game won't use",
  unusedValues: "Values the game won't use",
  unknownKeys: (count) =>
    count === 1
      ? "The file has 1 rule that this version of bxvtt doesn't know, so the game won't use it."
      : `The file has ${count} rules that this version of bxvtt doesn't know, so the game won't use them.`,
  invalidValues: (count) =>
    count === 1
      ? "The file has 1 rule with a value that this version of bxvtt doesn't allow, so the game keeps its current value."
      : `The file has ${count} rules with values that this version of bxvtt doesn't allow, so the game keeps their current values.`,
};

/**
 * The part of a settings change that a game with no referee accepts: its rules, without the settings that have one value
 * in every such game.
 *
 * @param patch - The change, such as the one that a file makes.
 */
export function gameRulesPatch(patch: SettingsPatch): SettingsPatch {
  const kept: SettingsPatch = {};
  if (patch.ability_score_rerolls !== undefined) kept.ability_score_rerolls = patch.ability_score_rerolls;
  if (patch.sub_par_restart !== undefined) kept.sub_par_restart = patch.sub_par_restart;
  if (patch.ruleset !== undefined) {
    const ruleset: Partial<Ruleset> = { ...patch.ruleset };
    delete ruleset.companion_control;
    if (Object.keys(ruleset).length > 0) kept.ruleset = ruleset;
  }
  return kept;
}

/**
 * The file that saves a game's rules. It has only what a game can change, so loading it at a table with a referee leaves
 * how that table runs alone.
 *
 * @param settings - The game's settings.
 */
export function gameRulesFile(settings: TableSettings): {
  format: string;
  version: number;
  settings: SettingsPatch;
} {
  return {
    format: SETTINGS_FILE_FORMAT,
    version: SETTINGS_FILE_VERSION,
    settings: gameRulesPatch(settingsFileOf(settings).settings),
  };
}

/**
 * The default that a game's rules make. A person has one default for tables and games, so what a game can't change stays
 * as the person's default has it, or as a new table has it.
 *
 * @param settings - The game's settings.
 * @param current - The person's default now, or `null` for none.
 * @param standard - The `standard` starting ruleset.
 */
export function gameDefaultFile(
  settings: TableSettings,
  current: TableSettingsFile | null,
  standard: StartingRuleset,
): TableSettingsFile {
  const kept = current?.settings ?? { ...BUILT_IN_TABLE_SETTINGS, ruleset: standard.ruleset };
  return settingsFileOf({
    ...settings,
    party_control: kept.party_control,
    auto_resolve: kept.auto_resolve,
    autosave: kept.autosave,
    ruleset: { ...settings.ruleset, ...pickRules(kept.ruleset, ['companion_control']) },
  });
}

/**
 * Whether a table's settings equal a user's default: every setting the default holds has the table's value.
 *
 * @param defaults - The default, or `null` for none.
 * @param settings - The table's settings.
 * @param inGame - Whether the table is a game with no referee, where only the rules it can change count.
 */
export function isDefaultSettings(
  defaults: TableSettingsFile | null,
  settings: TableSettings,
  inGame = false,
): boolean {
  if (defaults === null) return false;
  const read = readSettingsObject(defaults);
  return read.kind === 'ok' && settingsInclude(inGame ? gameRulesPatch(read.patch) : read.patch, settings);
}

/**
 * Whether a game with no referee has the standard rules, for creating characters and for play.
 *
 * @param settings - The game's settings.
 * @param startingRulesets - The starting rulesets from `GET /api/rulesets`.
 */
export function hasStandardGameRules(
  settings: TableSettings,
  startingRulesets: readonly StartingRuleset[],
): boolean {
  return (
    settings.ability_score_rerolls === 0 &&
    !settings.sub_par_restart &&
    hasStandardPlayRules(settings.ruleset, startingRulesets, [...CREATION_RULE_FIELDS, ...GAME_PLAY_FIELDS])
  );
}

/**
 * The keys a file has that the table won't use, one `key: value` line each, for a `FullMessage` section.
 *
 * @param entries - The keys with their values, as the file has them.
 */
export function entriesMessage(entries: readonly SettingsFileEntry[]): string {
  return entries.map(({ key, value }) => `${key}: ${JSON.stringify(value) ?? String(value)}`).join('\n');
}
