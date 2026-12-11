import { describe, expect, it } from 'vitest';
import { fieldOf, planScenery } from './plan';
import type { BoardField, Square } from './types';

const rect = (x0: number, y0: number, w: number, h: number): Square[] => {
  const squares: Square[] = [];
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) squares.push([x, y]);
  return squares;
};

const hall = (extra: Partial<BoardField> = {}): BoardField => ({
  width: 8,
  height: 6,
  origin: [0, 0],
  blocked: [],
  walls: [],
  exits: [],
  ...extra,
});

describe('a battlefield a referee supplied', () => {
  it('shows a lone blocked square as a column, and a run of them as rock', () => {
    const plan = planScenery(
      fieldOf(
        hall({
          blocked: [
            [2, 2],
            [5, 1],
            [6, 1],
          ],
        }),
      ),
    );
    expect(plan.column(2, 2)).toBe(true);
    expect(plan.rock(2, 2)).toBe(false);
    expect(plan.column(5, 1)).toBe(false);
    expect(plan.rock(5, 1)).toBe(true);
    expect(plan.rock(6, 1)).toBe(true);
  });

  it('is all floor and has no rock beyond its edge', () => {
    const plan = planScenery(fieldOf(hall()));
    expect(plan.open(0, 0)).toBe(true);
    expect(plan.rock(0, 0)).toBe(false);
    expect(plan.rock(-1, 0)).toBe(false);
    expect(plan.exitMarks).toEqual([]);
    expect(plan.passages.size).toBe(0);
  });

  it('keeps its exits as edges of the hall, with no passage beyond them', () => {
    const plan = planScenery(fieldOf(hall({ exits: ['0,2:west', '8,2:west'] })));
    expect(plan.exit(0, 2, 'west')).toBe(true);
    expect(plan.exit(8, 2, 'west')).toBe(true);
    expect(plan.passages.size).toBe(0);
  });

  it('keeps a door between two squares of floor as part of a low wall', () => {
    const plan = planScenery(fieldOf(hall({ doors: [{ edges: ['4,2:west', '4,3:west'], open: false }] })));
    expect(plan.rockDoors).toHaveLength(0);
    expect(plan.thinDoors.get('4,2:west')).toEqual({ open: false, first: true, last: false });
    expect(plan.thinDoors.get('4,3:west')).toEqual({ open: false, first: false, last: true });
  });
});

describe('a battlefield built from a dungeon map', () => {
  // A room of floor the party has seen, in the middle of ground it has not.
  const seen = rect(2, 2, 4, 3);
  const map = (extra: Partial<BoardField> = {}): BoardField => ({
    width: 8,
    height: 7,
    origin: [10, 20],
    blocked: [],
    walls: [],
    exits: [],
    seen: seen.map(([x, y]): Square => [x + 10, y + 20]),
    derived: true,
    ...extra,
  });

  it('is cut out of rock: whatever the party has not seen open is rock', () => {
    const plan = planScenery(fieldOf(map()));
    expect(plan.open(2, 2)).toBe(true);
    expect(plan.rock(2, 2)).toBe(false);
    expect(plan.rock(0, 0)).toBe(true);
    expect(plan.rock(1, 2)).toBe(true);
    expect(plan.rock(7, 6)).toBe(true);
  });

  it('shows the face of a wall on the rock north of the floor, and the top of a wall elsewhere', () => {
    const plan = planScenery(fieldOf(map()));
    expect(plan.face(3, 1)).toBe(true);
    expect(plan.face(1, 3)).toBe(false);
    expect(plan.lined(1, 3, 1, 0)).toBe(false);
    expect(plan.lined(2, 3, -1, 0)).toBe(true);
  });

  it('never draws a column, since a blocked square is rock', () => {
    const plan = planScenery(fieldOf(map({ blocked: [[13, 23]] })));
    expect(plan.column(3, 3)).toBe(false);
    expect(plan.rock(3, 3)).toBe(true);
  });

  it('runs the floor on past an exit into the dark, and marks the exit', () => {
    // An exit on the west side of the room, between the rock at 1, 3 and the floor at 2, 3.
    const plan = planScenery(fieldOf(map({ exits: ['12,23:west'] })));
    expect(plan.passages.get('1,3')).toEqual([-1, -0]);
    expect(plan.exitMarks).toEqual([{ lx: 2, ly: 3, dx: -1, dy: -0 }]);
    expect(plan.rock(1, 3)).toBe(false);
  });

  it('puts a door in the wall of rock, in its face or in its top', () => {
    const north = planScenery(
      fieldOf(map({ doors: [{ edges: ['13,22:north', '14,22:north'], open: false }] })),
    );
    expect(north.rockDoors).toHaveLength(1);
    expect(north.rockDoors[0]?.far).toBe(false);
    expect(north.thinDoors.size).toBe(0);

    const south = planScenery(fieldOf(map({ doors: [{ edges: ['13,25:north'], open: true }] })));
    expect(south.rockDoors[0]?.far).toBe(true);
    expect(south.rockDoors[0]?.open).toBe(true);
  });

  it('keeps a torch off the face that has a door', () => {
    const plan = planScenery(fieldOf(map({ doors: [{ edges: ['13,22:north'], open: false }] })));
    expect(plan.doorFaces.has('3,1')).toBe(true);
  });

  it('keeps a door between two squares of seen floor as part of a low wall', () => {
    const plan = planScenery(fieldOf(map({ doors: [{ edges: ['14,22:west'], open: false }] })));
    expect(plan.rockDoors).toHaveLength(0);
    expect(plan.thinDoors.has('4,2:west')).toBe(true);
  });
});
