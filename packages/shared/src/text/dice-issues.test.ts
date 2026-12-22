import { describe, expect, it } from 'vitest';
import { diceIssueText } from './dice-issues';

describe('diceIssueText', () => {
  const range = (highest: number, limit: number, minimum: number | null) =>
    diceIssueText({ type: 'dice_out_of_range', ctx: { highest, limit, minimum } });

  it('says how to write dice that the game cannot roll', () => {
    expect(diceIssueText({ type: 'dice_invalid' })).toBe(
      "The game can't roll these dice. Write them as 2d6, 1d6+1, or 1d6x100.",
    );
  });

  it('gives the numbers of dice that roll too high or too low', () => {
    expect(range(5_999_994, 1_000_000, 1)).toBe('These dice can roll 5,999,994, and the limit is 1,000,000.');
    expect(range(101, 100, null)).toBe('These dice can roll 101, and the limit is 100.');
    expect(range(-6, 1_000_000, 1)).toBe('The most these dice can roll is −6, and it has to be at least 1.');
  });

  it('says nothing about an error that is not about dice', () => {
    expect(diceIssueText({})).toBeNull();
  });
});
