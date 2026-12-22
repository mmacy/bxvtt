import { describe, expect, it } from 'vitest';
import { memberDescription } from './pickers';

describe('memberDescription', () => {
  it('gives the level and class, and marks a member who is down', () => {
    expect(memberDescription({ classLine: 'Level 2 Hollow knight', current_hp: 4 })).toBe(
      'Level 2 Hollow knight',
    );
    expect(memberDescription({ classLine: 'Normal human', current_hp: 0 })).toBe('Normal human, down');
  });
});
