import { describe, expect, it } from 'vitest';
import {
  canStandOn,
  clampCursor,
  describeSquare,
  exitPast,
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

  it('names what is there and where it is from the selected member, without the square numbers', () => {
    expect(describeSquare(scene(), [2, 2])).toBe("Floor, Wren's square.");
    expect(describeSquare(scene(), [5, 2])).toBe('Floor, 3 squares east of Wren.');
    expect(describeSquare(scene(), [1, 0])).toBe('Floor, 2 squares north and 1 west of Wren.');
    expect(describeSquare(scene(), [3, 3])).toBe('Floor, 1 square south and 1 east of Wren.');
  });

  it('names a creature in place of the floor it stands on, and any other figure by its name', () => {
    const goblin = token('monster-0001', [4, 2], { side: 'monsters', name: 'Goblin 2' });
    const nameless = token('monster-0002', [4, 3], { side: 'monsters', badge: '3' });
    const both = [token('wren', [2, 2], { name: 'Wren', selected: true }), goblin, nameless];
    expect(describeSquare(scene(both), [4, 2])).toBe('Goblin 2, 2 squares east of Wren.');
    expect(describeSquare(scene(both), [4, 3])).toBe('Monster 3, 1 square south and 2 east of Wren.');
  });

  it('says that a member whose turn the game plays takes no orders', () => {
    const hild = token('hild', [4, 2], { name: 'Hild', played: true });
    expect(describeSquare(scene([hild]), [4, 2])).toBe('Hild, takes no orders.');
  });

  it("says that a monster can't fight, and not that a member can't", () => {
    const beetle = token('monster-0001', [4, 2], { side: 'monsters', name: 'Fire beetle 1', able: false });
    const pim = token('pim', [4, 3], { side: 'party', name: 'Pim', able: false });
    const figures = [token('wren', [2, 2], { name: 'Wren', selected: true }), beetle, pim];
    expect(describeSquare(scene(figures), [4, 2])).toBe('Fire beetle 1, helpless, 2 squares east of Wren.');
    expect(describeSquare(scene(figures), [4, 3])).toBe('Pim, 1 square south and 2 east of Wren.');
  });

  it('says only what is there when no member is selected', () => {
    expect(describeSquare(scene([]), [6, 4])).toBe('Floor.');
    const goblin = token('monster-0001', [6, 4], { side: 'monsters', name: 'Goblin 1', unseen: true });
    expect(describeSquare(scene([goblin]), [6, 4])).toBe('Goblin 1.');
  });

  it('names the terrain, a body, and an effect in the words of the battle screen', () => {
    expect(describeSquare(scene([]), [5, 1])).toBe('Solid rock.');
    // A blocked square with floor on all four sides is a round column.
    expect(
      describeSquare(scene([], { plan: planScenery(fieldOf(hall({ blocked: [[4, 4]] }))) }), [4, 4]),
    ).toBe('Pillar.');
    expect(describeSquare(scene([], { bodies: [{ square: [1, 1], name: 'Grix' }] }), [1, 1])).toBe(
      'Body of Grix.',
    );
    expect(describeSquare(scene([], { bodies: [{ square: [1, 1] }] }), [1, 1])).toBe('Body.');
    expect(describeSquare(scene([], { effects: [{ kind: 'web', squares: [[6, 5]] }] }), [6, 5])).toBe(
      'Floor, Web.',
    );
  });

  it('names an exit and the square past it, and joins what shares a square with commas', () => {
    expect(describeSquare(scene([]), [0, 2])).toBe('Exit.');
    expect(describeSquare(scene([]), [-1, 2])).toBe('Exit.');
    const wren = token('wren', [0, 2], { name: 'Wren' });
    expect(describeSquare(scene([wren]), [0, 2])).toBe('Exit, Wren.');
  });

  it('never says the numbers of a square', () => {
    for (const square of [
      [2, 2],
      [5, 1],
      [0, 2],
      [-1, 2],
      [7, 5],
    ] as const) {
      expect(describeSquare(scene(), square)).not.toMatch(/\d,\s*\d|Square \d/);
      expect(describeSquare(scene([]), square)).not.toMatch(/\d/);
    }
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
    expect(describeSquare(doorScene, [4, 2])).toBe('Door, closed.');
    expect(describeSquare(doorScene, [3, 2])).toBe('Door, closed.');
    expect(describeSquare(doorScene, [2, 2])).toBe('Door, open.');
  });

  it('names ground the party has not seen, and says so when only walls stand between it and the seen ground', () => {
    // A corridor at x 1, from y 0 to y 3, with a wall on its west side and a door at its north end. The party sees
    // the corridor and a square east of it, at 2, 3.
    const corridor = planScenery(
      fieldOf({
        width: 3,
        height: 4,
        origin: [0, 0],
        blocked: [],
        walls: ['1,0:west', '1,1:west', '1,2:west', '1,3:west', '2,1:west', '2,2:west', '1,0:north'],
        exits: [],
        seen: [
          [1, 0],
          [1, 1],
          [1, 2],
          [1, 3],
          [2, 3],
        ],
        doors: [{ edges: ['1,0:north'], open: false }],
        derived: true,
      }),
    );
    const at = (square: [number, number]) =>
      describeSquare({ plan: corridor, tokens: [], bodies: [], effects: [] }, square);
    expect(at([0, 1])).toBe('Out of sight behind a wall.');
    expect(at([2, 1])).toBe('Out of sight behind a wall.');
    // One side walled, and one open onto the seen square below.
    expect(at([2, 2])).toBe('Out of sight.');
    // No side shared with seen ground.
    expect(at([2, 0])).toBe('Out of sight.');
    // Past the door is the door.
    expect(at([1, -1])).toBe('Door, closed.');
    // Past the edge of what the party sees, the ground is unseen too, not rock.
    expect(at([3, 3])).toBe('Out of sight.');
    expect(at([-1, 1])).toBe('Out of sight.');
    // The referee's whole field states its rock, inside it and past its edge.
    const whole = planScenery(
      fieldOf({
        width: 3,
        height: 1,
        origin: [0, 0],
        blocked: [[0, 0]],
        walls: [],
        exits: [],
        derived: true,
      }),
    );
    const onWhole = (square: [number, number]) =>
      describeSquare({ plan: whole, tokens: [], bodies: [], effects: [] }, square);
    expect(onWhole([0, 0])).toBe('Solid rock.');
    expect(onWhole([5, 0])).toBe('Solid rock.');
  });

  it('finds the exit a square lies past by its edge, inside or outside the battlefield', () => {
    expect(exitPast(plan, [-1, 2])).toBe('0,2:west');
    expect(exitPast(plan, [0, 2])).toBeNull();
    expect(exitPast(plan, [3, 3])).toBeNull();
    // A field cut to the bounding box of what was seen holds the square past an exit.
    const cut = planScenery(
      fieldOf({
        width: 3,
        height: 1,
        origin: [0, 0],
        blocked: [],
        walls: [],
        exits: ['1,0:west'],
        seen: [
          [1, 0],
          [2, 0],
        ],
        derived: true,
      }),
    );
    expect(exitPast(cut, [0, 0])).toBe('1,0:west');
    expect(exitPast(cut, [1, 0])).toBeNull();
  });

  it('prefers the figure the party sees where two stand on one square', () => {
    const hidden = token('h', [1, 1], { unseen: true, name: 'Hidden' });
    const seen = token('s', [1, 1], { name: 'Seen' });
    expect(tokenOn([hidden, seen], [1, 1])?.id).toBe('s');
    expect(tokenOn([hidden], [1, 1])?.id).toBe('h');
    expect(tokenOn([hidden, seen], [0, 0])).toBeNull();
  });
});
