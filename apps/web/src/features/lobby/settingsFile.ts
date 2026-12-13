/**
 * The words and the file name around a table settings file. `readSettingsFile` from the protocol reads the file,
 * and the server checks every setting it changes.
 */
import type { SettingsFileEntry } from '@bxvtt/shared/protocol';

/** The characters that a file name can't hold on some systems. Each becomes a space. */
const UNSAFE_IN_FILE_NAME = /[/\\:*?"<>|]/g;

/**
 * The name of the file that saves a table's settings: `{table name} settings.json`.
 *
 * @param tableName - The table's name.
 */
export function settingsFileName(tableName: string): string {
  const base = tableName.replace(UNSAFE_IN_FILE_NAME, ' ').trim();
  return `${base === '' ? 'table' : base} settings.json`;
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

/**
 * The keys a file has that the table won't use, one `key: value` line each, for a `FullMessage` section.
 *
 * @param entries - The keys with their values, as the file has them.
 */
export function entriesMessage(entries: readonly SettingsFileEntry[]): string {
  return entries.map(({ key, value }) => `${key}: ${JSON.stringify(value) ?? String(value)}`).join('\n');
}
