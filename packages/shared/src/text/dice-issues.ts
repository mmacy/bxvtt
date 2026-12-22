/**
 * Text for the dice of a command that the game refuses. bxapi says what's wrong in the error's `type` and `ctx`, and its
 * `message` is for developers.
 */
import type { ValidationIssue } from '../protocol/problems';
import { formatInteger } from './format';

/** A total with thousands separators, and a true minus sign when it's negative, as `signed` writes one. */
function total(n: number): string {
  return n < 0 ? `−${formatInteger(-n)}` : formatInteger(n);
}

/**
 * Says what's wrong with the dice in a command, or `null` for an error that isn't about dice.
 *
 * ```ts
 * diceIssueText({ type: 'dice_out_of_range', ctx: { highest: 5999994, limit: 1000000, minimum: 1 } });
 * // "These dice can roll 5,999,994, and the limit is 1,000,000."
 * ```
 *
 * @param issue - One entry of a `validation_error` problem's `errors`. Its `path` names the field to show the text on.
 */
export function diceIssueText(issue: Pick<ValidationIssue, 'type' | 'ctx'>): string | null {
  if (issue.type === undefined) return null;
  if (issue.type === 'dice_out_of_range' && issue.ctx !== undefined) {
    const { highest, limit, minimum } = issue.ctx;
    if (highest > limit) return `These dice can roll ${total(highest)}, and the limit is ${total(limit)}.`;
    if (minimum !== null)
      return `The most these dice can roll is ${total(highest)}, and it has to be at least ${total(minimum)}.`;
  }
  return "The game can't roll these dice. Write them as 2d6, 1d6+1, or 1d6x100.";
}
