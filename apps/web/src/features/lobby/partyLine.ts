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
 * The party that an adventure suits, such as "For 3 to 6 characters of level 1".
 *
 * @param info - The adventure. Only its party recommendation counts.
 * @returns The line, or `null` when the adventure recommends no party.
 */
export function partyRecommendation({ party }: Pick<AdventureInfo, 'party'>): string | null {
  if (party === null) return null;
  const min = party.min_size ?? null;
  const max = party.max_size ?? null;
  let size = 'characters';
  if (min !== null && max !== null)
    size = min === max ? count(min, 'character', 'characters') : `${min} to ${max} characters`;
  else if (min !== null) size = `${min} or more characters`;
  else if (max !== null) size = `up to ${count(max, 'character', 'characters')}`;
  return `For ${size} of ${levelsText(party)}`;
}
