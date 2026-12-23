import type { AdventureInfo } from '@bxvtt/shared/protocol';
import { count } from '@bxvtt/shared/text';

/**
 * The levels that an adventure suits, such as "level 1" or "levels 3 to 5".
 *
 * @param party - The adventure's party recommendation.
 */
export function levelsText(
  party: Pick<NonNullable<AdventureInfo['party']>, 'min_level' | 'max_level'>,
): string {
  return party.min_level === party.max_level
    ? `level ${party.min_level}`
    : `levels ${party.min_level} to ${party.max_level}`;
}

/**
 * The number of characters that an adventure suits, such as "3 to 6 characters" or "3 or more characters".
 *
 * @param min - The fewest, or `null` when the adventure states none.
 * @param max - The most, or `null` when the adventure states none.
 */
export function sizeText(min: number | null, max: number | null): string {
  if (min !== null && max !== null)
    return min === max ? count(min, 'character', 'characters') : `${min} to ${max} characters`;
  if (min !== null) return `${min} or more characters`;
  if (max !== null) return `up to ${count(max, 'character', 'characters')}`;
  return 'characters';
}

/**
 * The party that an adventure suits, such as "For 3 to 6 characters of level 1".
 *
 * @param info - The adventure. Only its party recommendation counts.
 * @returns The line, or `null` when the adventure recommends no party.
 */
export function partyRecommendation({ party }: Pick<AdventureInfo, 'party'>): string | null {
  if (party === null) return null;
  return `For ${sizeText(party.min_size ?? null, party.max_size ?? null)} of ${levelsText(party)}`;
}
