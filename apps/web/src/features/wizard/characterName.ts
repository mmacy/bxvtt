import { LIMITS } from '@bxvtt/shared/protocol';
import { displayStringIssue, displayStringProblem } from '@/app';

/**
 * Why the character's name can't be used, worded for the name field, or `null` when it can. The shared check's
 * own sentences say "character" for a letter, which reads as the adventurer here.
 *
 * @param name - The name as the player typed it.
 */
export function characterNameProblem(name: string): string | null {
  switch (displayStringIssue(name, LIMITS.characterName)) {
    case 'empty':
      return 'Enter a name.';
    case 'invisible':
      return 'Remove tabs and other invisible marks.';
    case 'too_long':
      return displayStringProblem(name, LIMITS.characterName);
    case null:
      return null;
  }
}
