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

describe('a battlefield outdoors', () => {
  it('marks only reachable edges on an open boundary and all exits on a smaller doorway', () => {
    const field = hall({
      width: 2,
      height: 2,
      wilderness: true,
      reachableExits: ['0,1:west'],
      exits: [
        '0,0:west',
        '0,1:west',
        '2,0:west',
        '2,1:west',
        '0,0:north',
        '1,0:north',
        '0,2:north',
        '1,2:north',
      ],
    });
    const open = planScenery(fieldOf(field));
    expect(open.openBoundary).toBe(true);
    expect(open.exitMarks).toHaveLength(1);
    expect(open.exitMarks[0]).toMatchObject({ lx: 0, ly: 1, dx: -1 });
    const supplied = planScenery(fieldOf({ ...field, blocked: [[1, 1]], exits: ['0,0:west', '0,1:west'] }));
    expect(supplied.openBoundary).toBe(false);
    expect(supplied.exitMarks).toHaveLength(2);
    expect(supplied.rock(1, 1)).toBe(true);
  });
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

/** The keys of the walls around a rectangle of squares, as a view lists them: each on a north or west side. */
const wallsAround = (x0: number, y0: number, w: number, h: number): string[] => {
  const walls: string[] = [];
  for (let x = x0; x < x0 + w; x++) walls.push(`${x},${y0}:north`, `${x},${y0 + h}:north`);
  for (let y = y0; y < y0 + h; y++) walls.push(`${x0},${y}:west`, `${x0 + w},${y}:west`);
  return walls;
};

describe('a battlefield built from a dungeon map', () => {
  // A room of floor the party has seen, in the middle of ground it has not, with a wall all around it.
  const seen = rect(2, 2, 4, 3);
  const map = (extra: Partial<BoardField> = {}): BoardField => ({
    width: 8,
    height: 7,
    origin: [10, 20],
    blocked: [],
    walls: wallsAround(12, 22, 4, 3),
    exits: [],
    seen: seen.map(([x, y]): Square => [x + 10, y + 20]),
    derived: true,
    ...extra,
  });

  it('puts rock behind each wall the party sees, and leaves the ground farther off dark', () => {
    const plan = planScenery(fieldOf(map()));
    expect(plan.open(2, 2)).toBe(true);
    expect(plan.rock(2, 2)).toBe(false);
    expect(plan.rock(1, 2)).toBe(true);
    expect(plan.rock(6, 4)).toBe(true);
    expect(plan.rock(3, 5)).toBe(true);
    expect(plan.rock(0, 0)).toBe(false);
    expect(plan.rock(7, 6)).toBe(false);
    expect(plan.walled(2, 2, -1, 0)).toBe(true);
    expect(plan.dark(2, 2, -1, 0)).toBe(false);
  });

  it('shows the face of a wall on the rock north of the floor, and the top of a wall elsewhere', () => {
    const plan = planScenery(fieldOf(map()));
    expect(plan.face(3, 1)).toBe(true);
    // The top of the wall runs along the bottom of the rock above the face.
    expect(plan.rock(3, 0)).toBe(true);
    expect(plan.lined(3, 1, 0, 1)).toBe(true);
    expect(plan.face(1, 3)).toBe(false);
    expect(plan.lined(2, 3, 1, 0)).toBe(true);
    // The rock at the room's corner carries the top of the wall around it.
    expect(plan.rock(1, 5)).toBe(true);
    expect(plan.lined(2, 4, 1, -1)).toBe(true);
  });

  it('draws ground the party has not seen as dark where no wall stands between', () => {
    // The room's east wall stops short: the party sees no wall on the east side of its bottom row.
    const plan = planScenery(
      fieldOf(map({ walls: wallsAround(12, 22, 4, 3).filter((w) => w !== '16,24:west') })),
    );
    expect(plan.rock(6, 4)).toBe(false);
    expect(plan.dark(5, 4, 1, 0)).toBe(true);
    expect(plan.walled(5, 4, 1, 0)).toBe(false);
    expect(plan.lined(5, 4, -1, 0)).toBe(false);
    // The wall above it still stands, and so does its rock.
    expect(plan.rock(6, 3)).toBe(true);
  });

  it('puts no face or rock north of floor whose north side has no wall', () => {
    // A corridor two squares wide, where the party sees only the west half of its northern part.
    const corridor: Square[] = [...rect(2, 0, 1, 6), ...rect(3, 4, 1, 2)];
    const walls = [
      ...[0, 1, 2, 3, 4, 5].map((y) => `12,${20 + y}:west`),
      ...[4, 5].map((y) => `14,${20 + y}:west`),
    ];
    const plan = planScenery(
      fieldOf(map({ seen: corridor.map(([x, y]): Square => [x + 10, y + 20]), walls })),
    );
    // The unseen half of the corridor is dark: no face above the seen half, and no rock beside the seen squares.
    expect(plan.face(3, 3)).toBe(false);
    expect(plan.rock(3, 3)).toBe(false);
    expect(plan.dark(3, 4, 0, -1)).toBe(true);
    expect(plan.dark(2, 2, 1, 0)).toBe(true);
    // The far end of the seen ground is dark too.
    expect(plan.rock(2, -1)).toBe(false);
    expect(plan.dark(2, 0, 0, -1)).toBe(true);
    // The walls the party sees are rock.
    expect(plan.rock(1, 2)).toBe(true);
    expect(plan.rock(4, 5)).toBe(true);
  });

  it('shows the referee all the ground that is not floor as rock', () => {
    const plan = planScenery(fieldOf(map({ seen: null, walls: [], blocked: [[10, 20]] })));
    expect(plan.rock(0, 0)).toBe(true);
    expect(plan.rock(-1, 3)).toBe(true);
    expect(plan.open(1, 1)).toBe(true);
    expect(plan.face(1, 0)).toBe(false);
    expect(plan.dark(1, 1, 0, -1)).toBe(false);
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

  it('keeps a door between two squares of seen floor as part of a low wall', () => {
    const plan = planScenery(fieldOf(map({ doors: [{ edges: ['14,22:west'], open: false }] })));
    expect(plan.rockDoors).toHaveLength(0);
    expect(plan.thinDoors.has('4,2:west')).toBe(true);
  });
});
