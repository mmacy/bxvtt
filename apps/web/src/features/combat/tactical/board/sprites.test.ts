import { describe, expect, it } from 'vitest';
import { SHAPES, monsterShapeOf, partyShape } from './sprites';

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
    expect(monsterShapeOf('red_dragon')).toBe('dragon');
    expect(monsterShapeOf('skeleton')).toBe('skeleton');
    expect(monsterShapeOf('zombie')).toBe('undead');
    expect(monsterShapeOf('wraith')).toBe('ghost');
    expect(monsterShapeOf('gelatinous_cube')).toBe('blob');
    expect(monsterShapeOf('ogre')).toBe('brute');
    expect(monsterShapeOf('giant_snake')).toBe('serpent');
    expect(monsterShapeOf('giant_bat')).toBe('winged');
    expect(monsterShapeOf('giant_spider')).toBe('insect');
    expect(monsterShapeOf('goblin')).toBe('humanoid');
  });

  it('draws a giant as a brute only by its full name', () => {
    expect(monsterShapeOf('hill_giant')).toBe('brute');
    expect(monsterShapeOf('storm_giant')).toBe('brute');
    expect(monsterShapeOf('giant')).toBeUndefined();
  });

  it('matches whole words of the id, so "ant" is not found in "giant" or "elephant"', () => {
    expect(monsterShapeOf('giant_ant')).toBe('insect');
    expect(monsterShapeOf('giant')).not.toBe('insect');
    expect(monsterShapeOf('elephant')).toBe('beast');
    expect(monsterShapeOf('bandit')).toBe('thief');
  });

  it('uses the first row that matches', () => {
    // "shadow" is a ghost, and a "fire_elemental" is a ghost, though "fire" is a hue word.
    expect(monsterShapeOf('shadow')).toBe('ghost');
    expect(monsterShapeOf('fire_elemental')).toBe('ghost');
  });

  it('draws people a party might meet with the figures of the classes', () => {
    expect(monsterShapeOf('acolyte')).toBe('cleric');
    expect(monsterShapeOf('medium')).toBe('magic_user');
    expect(monsterShapeOf('veteran')).toBe('fighter');
    expect(monsterShapeOf('dwarf')).toBe('dwarf');
    expect(monsterShapeOf('gnome')).toBe('halfling');
  });

  it('draws a four-legged animal as a beast, and has no figure for a creature it knows nothing about', () => {
    expect(monsterShapeOf('wolf')).toBe('beast');
    expect(monsterShapeOf('small_herd_animal_1')).toBe('beast');
    for (const id of ['mystery_thing', 'killer_whale', 'centaur', ''])
      expect(monsterShapeOf(id)).toBeUndefined();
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
      expect(SHAPES).toContain(monsterShapeOf(family));
    }
  });
});
