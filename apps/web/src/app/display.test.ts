import { describe, expect, it } from 'vitest';
import { levelClassLine, memberClassName, shortClassLine, tokenClass } from './display';

describe('memberClassName', () => {
  it('reads the class from the view, and from the catalog only when the view is silent', () => {
    expect(memberClassName({ class_id: 'hollow_knight', class_name: 'Hollow knight' })).toBe('Hollow knight');
    expect(memberClassName({ class_id: 'magic_user', class_name: '' })).toBe('Magic-User');
  });

  it('capitalizes the first letter of a custom class and keeps the rest as the referee wrote it', () => {
    expect(memberClassName({ class_id: 'hollow_knight', class_name: 'hollow knight' })).toBe('Hollow knight');
    expect(memberClassName({ class_id: 'warlock', class_name: 'warlock of Sarn' })).toBe('Warlock of Sarn');
  });
});

describe('levelClassLine and shortClassLine', () => {
  it('leave the level out for a normal human and for a companion whose level the players do not see', () => {
    const fighter = { class_id: 'fighter', class_name: 'Fighter' };
    expect(levelClassLine({ ...fighter, level: 3 })).toBe('Level 3 Fighter');
    expect(shortClassLine({ ...fighter, level: 3 })).toBe('Fighter 3');
    expect(levelClassLine(fighter)).toBe('Fighter');
    const human = { class_id: 'normal_human', class_name: 'Normal Human', level: 0 };
    expect(levelClassLine(human)).toBe('Normal human');
    expect(shortClassLine(human)).toBe('Normal human');
  });
});

describe('tokenClass', () => {
  it('has a key for a normal human, and none for a custom class', () => {
    expect(tokenClass('normal_human')).toBe('normal-human');
    expect(tokenClass('hollow_knight')).toBeUndefined();
  });
});
