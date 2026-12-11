import { describe, expect, it } from 'vitest';
import { SHAPES, monsterShape, monsterShapeOf, partyShape } from './sprites';

describe('the figure of a party member', () => {
  it('comes from the class', () => {
    for (const classId of ['fighter', 'cleric', 'magic_user', 'thief', 'dwarf', 'elf', 'halfling'] as const) {
      expect(partyShape(classId)).toBe(classId);
    }
  });

  it('is a fighter for a class with no figure of its own', () => {
    expect(partyShape('paladin')).toBe('fighter');
    expect(partyShape(undefined)).toBe('fighter');
    expect(partyShape('constructor')).toBe('fighter');
  });
});

describe('the figure of a monster', () => {
  it('comes from the words of its family id', () => {
    expect(monsterShape('red_dragon')).toBe('dragon');
    expect(monsterShape('skeleton')).toBe('skeleton');
    expect(monsterShape('zombie')).toBe('undead');
    expect(monsterShape('wraith')).toBe('ghost');
    expect(monsterShape('gelatinous_cube')).toBe('blob');
    expect(monsterShape('ogre')).toBe('brute');
    expect(monsterShape('giant_snake')).toBe('serpent');
    expect(monsterShape('giant_bat')).toBe('winged');
    expect(monsterShape('giant_spider')).toBe('insect');
    expect(monsterShape('goblin')).toBe('humanoid');
  });

  it('draws a giant as a brute only by its full name', () => {
    expect(monsterShape('hill_giant')).toBe('brute');
    expect(monsterShape('storm_giant')).toBe('brute');
    expect(monsterShape('giant')).toBe('beast');
  });

  it('matches whole words of the id, so "ant" is not found in "giant" or "elephant"', () => {
    expect(monsterShape('giant_ant')).toBe('insect');
    expect(monsterShape('giant')).not.toBe('insect');
    expect(monsterShape('elephant')).toBe('beast');
    expect(monsterShape('bandit')).toBe('thief');
  });

  it('uses the first row that matches', () => {
    // "shadow" is a ghost, and a "fire_elemental" is a ghost, though "fire" is a hue word.
    expect(monsterShapeOf('shadow')).toBe('ghost');
    expect(monsterShapeOf('fire_elemental')).toBe('ghost');
  });

  it('draws people a party might meet with the figures of the classes', () => {
    expect(monsterShape('acolyte')).toBe('cleric');
    expect(monsterShape('medium')).toBe('magic_user');
    expect(monsterShape('veteran')).toBe('fighter');
    expect(monsterShape('dwarf')).toBe('dwarf');
    expect(monsterShape('gnome')).toBe('halfling');
  });

  it('draws an unknown person as a humanoid and an unknown creature as a beast', () => {
    expect(monsterShape('wolf')).toBe('beast');
    expect(monsterShape('mystery_thing')).toBe('beast');
    expect(monsterShape('mystery_thing', ['person'])).toBe('humanoid');
    expect(monsterShape('mystery_thing', ['animal'])).toBe('beast');
    // A word in the id wins over a category.
    expect(monsterShape('red_dragon', ['person'])).toBe('dragon');
  });

  it('has a grid for every shape that a monster can take', () => {
    for (const family of [
      'red_dragon',
      'skeleton',
      'zombie',
      'wraith',
      'ooze',
      'ogre',
      'snake',
      'bat',
      'spider',
      'goblin',
      'wolf',
    ]) {
      expect(SHAPES).toContain(monsterShape(family));
    }
  });
});
