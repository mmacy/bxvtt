import type { DungeonSize, RollPlayableRequest } from '@bxvtt/shared/protocol';

/** The value of the setting control that lets the dice choose. */
export const ROLL_SETTING = 'roll';

/** The values of the form that rolls a dungeon. */
export interface RollValues {
  town: string;
  name: string;
  size: DungeonSize;
  level: number;
  setting: string;
  /** Whether the form shows the size, the level, and the setting. */
  more: boolean;
}

/** The form as it opens. */
export const START: RollValues = {
  town: '',
  name: '',
  size: 'small',
  level: 1,
  setting: ROLL_SETTING,
  more: false,
};

/** What the server takes to roll a dungeon from the form's values. */
export function rollBody(values: RollValues): RollPlayableRequest {
  return {
    name: values.name.trim(),
    town: values.town.trim(),
    size: values.size,
    top_level: values.level,
    setting: values.setting === ROLL_SETTING ? null : values.setting,
  };
}

/**
 * A setting's name before any parenthesis, such as "Settlement" for "Settlement (e.g. stronghold, city)".
 *
 * @param name - The name from the dungeon setting table.
 */
export function settingLabel(name: string): string {
  const cut = name.indexOf(' (');
  return (cut < 0 ? name : name.slice(0, cut)).trim();
}
