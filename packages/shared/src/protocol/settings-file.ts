import { z } from 'zod';
import type { Ruleset } from './rulesets';
import { AbilityScoreRerolls, RULESET_FIELDS, RulesetPatch, RulesetSchema } from './rulesets';
import type { TableSettings, UpdateTableRequest } from './tables';
import { PartyControl } from './tables';

/** The `format` of a table settings file. */
export const SETTINGS_FILE_FORMAT = 'bxvtt-table-settings';

/** The `version` of the table settings file that this bxvtt writes. */
export const SETTINGS_FILE_VERSION = 1;

/** The largest table settings file that {@link readSettingsFile} reads, in bytes. */
export const SETTINGS_FILE_MAX_BYTES = 64 * 1024;

/** What a new table's settings outside the rules start with, unless its creator has a default. */
export const BUILT_IN_TABLE_SETTINGS = {
  party_control: 'caller',
  auto_resolve: true,
  autosave: true,
} as const satisfies Partial<TableSettings>;

/**
 * A table's settings as a file: every setting of {@link TableSettings} except the caller, who belongs to one
 * table. A referee saves one from the table settings dialog, loads one into another table, and stores one as the
 * default for the tables they create (`PUT /api/users/me/table-defaults`). The schema checks a whole file of this
 * version. Read a file that someone chose with {@link readSettingsFile}, which accepts a partial or older file.
 */
export const TableSettingsFile = z.strictObject({
  format: z.literal(SETTINGS_FILE_FORMAT),
  version: z.literal(SETTINGS_FILE_VERSION),
  settings: z.strictObject({
    party_control: PartyControl,
    auto_resolve: z.boolean(),
    autosave: z.boolean(),
    ability_score_rerolls: AbilityScoreRerolls,
    sub_par_restart: z.boolean(),
    ruleset: RulesetSchema,
  }),
});
/** A table's settings as a file. */
export type TableSettingsFile = z.infer<typeof TableSettingsFile>;

/** Response of `GET` and `PUT /api/users/me/table-defaults`: the user's default settings, or `null` for none. */
export const TableDefaultsResponse = z.object({ defaults: TableSettingsFile.nullable() });
/** Response of `GET` and `PUT /api/users/me/table-defaults`. */
export type TableDefaultsResponse = z.infer<typeof TableDefaultsResponse>;

/**
 * The file of a table's settings.
 *
 * @param settings - The table's settings. The caller stays out of the file.
 */
export function settingsFileOf(settings: Omit<TableSettings, 'caller_user_id'>): TableSettingsFile {
  return {
    format: SETTINGS_FILE_FORMAT,
    version: SETTINGS_FILE_VERSION,
    settings: {
      party_control: settings.party_control,
      auto_resolve: settings.auto_resolve,
      autosave: settings.autosave,
      ability_score_rerolls: settings.ability_score_rerolls,
      sub_par_restart: settings.sub_par_restart,
      ruleset: settings.ruleset,
    },
  };
}

/** The settings change that a settings file makes: every known setting in the file with a valid value. */
export type SettingsPatch = NonNullable<UpdateTableRequest['settings']>;

/** A key of a settings file with its value, as the file has it. */
export interface SettingsFileEntry {
  key: string;
  value: unknown;
}

/** What {@link readSettingsFile} found. */
export type SettingsFileResult =
  /** The text isn't a table settings file. */
  | { kind: 'not_settings' }
  /** A newer bxvtt wrote the file. */
  | { kind: 'newer' }
  | {
      kind: 'ok';
      /** Every known setting with a valid value. A setting the file lacks isn't in it. */
      patch: SettingsPatch;
      /** The keys that this bxvtt doesn't know: rules missing from `RULESET_FIELDS`, and other settings. */
      unknown: SettingsFileEntry[];
      /** The known keys whose values this bxvtt doesn't allow. */
      invalid: SettingsFileEntry[];
    };

/** Whether a value is a plain object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The settings that the file holds outside the ruleset, each with the schema of its value. */
const SETTING_SCHEMAS = {
  party_control: PartyControl,
  auto_resolve: z.boolean(),
  autosave: z.boolean(),
  ability_score_rerolls: AbilityScoreRerolls,
  sub_par_restart: z.boolean(),
} as const;

function isSettingKey(key: string): key is keyof typeof SETTING_SCHEMAS {
  return Object.hasOwn(SETTING_SCHEMAS, key);
}

/** The settings of a table that a file never changes. They're dropped without a report. */
const IGNORED_KEYS: readonly string[] = ['name', 'caller_user_id'];

/**
 * Reads a table settings file that is already parsed from JSON, such as a stored default.
 *
 * @param file - The parsed file.
 * @returns What {@link readSettingsFile} returns for the same file.
 */
export function readSettingsObject(file: unknown): SettingsFileResult {
  if (!isRecord(file) || file.format !== SETTINGS_FILE_FORMAT || !isRecord(file.settings)) {
    return { kind: 'not_settings' };
  }
  if (typeof file.version === 'number' && file.version > SETTINGS_FILE_VERSION) return { kind: 'newer' };
  const patch: SettingsPatch = {};
  const unknown: SettingsFileEntry[] = [];
  const invalid: SettingsFileEntry[] = [];
  for (const [key, value] of Object.entries(file.settings)) {
    if (IGNORED_KEYS.includes(key)) continue;
    if (key === 'ruleset') {
      if (!isRecord(value)) {
        invalid.push({ key, value });
        continue;
      }
      const rules: Partial<Record<keyof Ruleset, unknown>> = {};
      for (const [name, rule] of Object.entries(value)) {
        if (!RULESET_FIELDS.some((field) => field === name)) unknown.push({ key: name, value: rule });
        else if (!RulesetPatch.safeParse({ [name]: rule }).success) invalid.push({ key: name, value: rule });
        else rules[name as keyof Ruleset] = rule;
      }
      if (Object.keys(rules).length > 0) patch.ruleset = RulesetPatch.parse(rules);
      continue;
    }
    if (!isSettingKey(key)) {
      unknown.push({ key, value });
      continue;
    }
    const parsed = SETTING_SCHEMAS[key].safeParse(value);
    if (!parsed.success) {
      invalid.push({ key, value });
      continue;
    }
    switch (key) {
      case 'party_control':
        patch.party_control = PartyControl.parse(value);
        break;
      case 'ability_score_rerolls':
        patch.ability_score_rerolls = AbilityScoreRerolls.parse(value);
        break;
      default:
        patch[key] = value === true;
    }
  }
  return { kind: 'ok', patch, unknown, invalid };
}

/**
 * Reads the text of a table settings file. It accepts a file that lacks some settings or has some that this
 * bxvtt doesn't know, and reports those. Apply the `patch` with `PATCH /api/tables/{table_id}`, which checks it as
 * it checks any change. The file's `name` and `caller_user_id` are dropped without a report, because a file never
 * changes them.
 *
 * @param text - The file's text.
 * @returns `not_settings` for text that isn't JSON, is over {@link SETTINGS_FILE_MAX_BYTES}, or isn't a table
 *   settings file; `newer` for a file of a later version; otherwise `ok`.
 */
export function readSettingsFile(text: string): SettingsFileResult {
  if (new TextEncoder().encode(text).length > SETTINGS_FILE_MAX_BYTES) return { kind: 'not_settings' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: 'not_settings' };
  }
  return readSettingsObject(parsed);
}

/**
 * Whether a table's settings already have every value of a settings change.
 *
 * @param patch - The change, such as the `patch` of a stored default.
 * @param settings - The table's settings.
 */
export function settingsInclude(patch: SettingsPatch, settings: TableSettings): boolean {
  return Object.entries(patch).every(([key, value]) => {
    if (key === 'ruleset') {
      return Object.entries(value as Partial<Ruleset>).every(
        ([name, rule]) => settings.ruleset[name as keyof Ruleset] === rule,
      );
    }
    return settings[key as keyof TableSettings] === value;
  });
}
