import { describe, expect, it } from 'vitest';
import {
  canStandOn,
  clampCursor,
  describeSquare,
  exitCells,
  startCursor,
  stepCursor,
  tokenOn,
} from './cursor';
import { fieldOf, planScenery } from './plan';
import { hall, token } from './testSupport';
import type { BoardField } from './types';

const field = fieldOf(hall());

describe('where the keyboard cursor can go', () => {
  it('moves one square at a time and stops at the edge of the battlefield', () => {
    expect(stepCursor(field, [3, 3], 'ArrowRight')).toEqual([4, 3]);
    expect(stepCursor(field, [3, 3], 'ArrowUp')).toEqual([3, 2]);
    expect(stepCursor(field, [3, 0], 'ArrowUp')).toEqual([3, 0]);
    expect(stepCursor(field, [3, 5], 'ArrowDown')).toEqual([3, 5]);
    expect(stepCursor(field, [7, 4], 'ArrowRight')).toEqual([7, 4]);
  });

  it('ignores a key that is not an arrow', () => {
    expect(stepCursor(field, [3, 3], 'x')).toEqual([3, 3]);
    expect(stepCursor(field, [3, 3], 'constructor')).toEqual([3, 3]);
  });

  it('steps onto the square just past an exit, so a member can choose to leave', () => {
    expect([...exitCells(field)].sort()).toEqual(['-1,2', '-1,3', '8,2', '8,3']);
    expect(stepCursor(field, [0, 2], 'ArrowLeft')).toEqual([-1, 2]);
    expect(stepCursor(field, [7, 3], 'ArrowRight')).toEqual([8, 3]);
  });

  it('stays within the squares past an exit, and comes back in', () => {
    expect(stepCursor(field, [-1, 2], 'ArrowLeft')).toEqual([-1, 2]);
    // The exit is two squares wide, so the cursor can slide along it.
    expect(stepCursor(field, [-1, 2], 'ArrowDown')).toEqual([-1, 3]);
    // Past the exit's width is rock.
    expect(stepCursor(field, [-1, 3], 'ArrowDown')).toEqual([-1, 3]);
    expect(stepCursor(field, [-1, 3], 'ArrowRight')).toEqual([0, 3]);
  });

  it('cannot leave a battlefield that has no exit there', () => {
    expect(canStandOn(field, [-1, 0])).toBe(false);
    expect(stepCursor(field, [0, 0], 'ArrowLeft')).toEqual([0, 0]);
  });

  it('counts squares from the battlefield origin, as a map-built battlefield numbers them', () => {
    const offset = fieldOf(hall({ origin: [20, 40], exits: ['20,42:west'] }));
    expect(canStandOn(offset, [20, 40])).toBe(true);
    expect(canStandOn(offset, [27, 45])).toBe(true);
    expect(canStandOn(offset, [0, 0])).toBe(false);
    expect(stepCursor(offset, [20, 42], 'ArrowLeft')).toEqual([19, 42]);
  });

  it('puts a square off the battlefield on the nearest square of it', () => {
    expect(clampCursor(field, [-4, 9])).toEqual([0, 5]);
    expect(clampCursor(field, [3, 3])).toEqual([3, 3]);
  });
});

describe('where the keyboard cursor starts', () => {
  const party = (id: string, extra = {}) => token(id, [1, 1], { side: 'party', ...extra });

  it('starts on the selected member', () => {
    const tokens = [
      party('a', { square: [2, 2], acting: true }),
      party('b', { square: [4, 1], selected: true }),
    ];
    expect(startCursor(field, tokens, [0, 0])).toEqual([4, 1]);
  });

  it('starts on the first member who can act when none is selected', () => {
    const tokens = [party('a', { square: [2, 2] }), party('b', { square: [4, 1], acting: true })];
    expect(startCursor(field, tokens, [0, 0])).toEqual([4, 1]);
  });

  it('starts in the middle of the view otherwise, kept on the battlefield', () => {
    expect(startCursor(field, [], [3, 2])).toEqual([3, 2]);
    expect(startCursor(field, [], [30, 2])).toEqual([7, 2]);
  });
});

describe('the sentence for a square', () => {
  const plan = planScenery(
    fieldOf(
      hall({
        blocked: [
          [5, 1],
          [6, 1],
          [5, 0],
        ],
        walls: ['2,4:north', '4,3:west'],
      }),
    ),
  );
  const scene = (tokens = [token('wren', [2, 2], { name: 'Wren', selected: true })], extra = {}) => ({
    plan,
    tokens,
    bodies: [],
    effects: [],
    ...extra,
  });

  it('names the figure, its side, and what the board shows of it', () => {
    const text = describeSquare(
      scene([
        token('wren', [2, 2], { name: 'Wren', selected: true, facing: 'east', hp: { current: 3, max: 6 } }),
      ]),
      [2, 2],
    );
    expect(text).toBe(
      'Wren, a member of the party, facing east, selected, 3 of 6 hit points. Where Wren stands.',
    );
  });

  it('says where a square is from the selected member', () => {
    expect(describeSquare(scene(), [5, 2])).toBe('Open floor. 3 squares east of Wren.');
    expect(describeSquare(scene(), [1, 0])).toBe('Open floor. 1 square west and 2 squares north of Wren.');
  });

  it('falls back to the square number when no member is selected', () => {
    expect(describeSquare(scene([]), [6, 4])).toBe('Open floor. Square 6, 4.');
  });

  it('tells a monster the party cannot see', () => {
    const goblin = token('monster-0001', [6, 4], { side: 'monsters', name: 'Goblin 1', unseen: true });
    expect(describeSquare(scene([goblin]), [6, 4])).toContain("Goblin 1, a monster, the party can't see it.");
  });

  it('names the terrain, the walls and exits on the sides, a body, and an effect', () => {
    expect(describeSquare(scene([]), [5, 1])).toContain('Solid stone.');
    // A blocked square with floor on all four sides is a round column.
    expect(
      describeSquare(scene([], { plan: planScenery(fieldOf(hall({ blocked: [[4, 4]] }))) }), [4, 4]),
    ).toContain('A column.');
    expect(describeSquare(scene([]), [2, 4])).toContain('A wall on the north side.');
    expect(describeSquare(scene([]), [3, 3])).toContain('A wall on the east side.');
    expect(describeSquare(scene([]), [0, 2])).toContain('An exit on the west side.');
    expect(describeSquare(scene([]), [-1, 2])).toContain('Past an exit.');
    expect(describeSquare(scene([], { bodies: [{ square: [1, 1] }] }), [1, 1])).toContain(
      'A body lies here.',
    );
    expect(describeSquare(scene([], { effects: [{ kind: 'web', squares: [[6, 5]] }] }), [6, 5])).toContain(
      'A web.',
    );
  });

  it('names a door and whether it stands open', () => {
    const withDoors: BoardField = hall({
      doors: [
        { edges: ['4,2:west', '4,3:west'], open: false },
        { edges: ['2,2:north'], open: true },
      ],
    });
    const doorPlan = planScenery(fieldOf(withDoors));
    const doorScene = { plan: doorPlan, tokens: [], bodies: [], effects: [] };
    expect(describeSquare(doorScene, [4, 2])).toContain('A closed door on the west side.');
    expect(describeSquare(doorScene, [3, 2])).toContain('A closed door on the east side.');
    expect(describeSquare(doorScene, [2, 2])).toContain('An open door on the north side.');
  });

  it('prefers the figure the party sees where two stand on one square', () => {
    const hidden = token('h', [1, 1], { unseen: true, name: 'Hidden' });
    const seen = token('s', [1, 1], { name: 'Seen' });
    expect(tokenOn([hidden, seen], [1, 1])?.id).toBe('s');
    expect(tokenOn([hidden], [1, 1])?.id).toBe('h');
    expect(tokenOn([hidden, seen], [0, 0])).toBeNull();
  });
});
