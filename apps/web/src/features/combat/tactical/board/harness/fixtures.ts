/**
 * Battlefields and figures for the harness. Every field has the board's own shape, as the battle screen will build
 * it from bxapi's tactical view.
 */
import { spriteFor, SHAPES, type ShapeName } from '../sprites';
import type { BoardBody, BoardDoor, BoardEffect, BoardField, BoardToken, Facing, Square } from '../types';
import { buildHall, type HallKind } from './halls';

export type SceneId = 'captured' | 'map' | HallKind | 'figures';

export interface Scene {
  id: SceneId;
  label: string;
  field: BoardField;
  tokens: BoardToken[];
  bodies: BoardBody[];
  effects: BoardEffect[];
}

/**
 * The walls a view lists around the squares the party has seen: each side of a seen square where the ground ends,
 * unless the side is an exit.
 */
function wallsAroundSeen(seen: readonly Square[], exits: readonly string[]): string[] {
  const keys = new Set(seen.map(([x, y]) => `${x},${y}`));
  const walls = new Set<string>();
  for (const [x, y] of seen) {
    const sides: [number, number, string][] = [
      [x, y - 1, `${x},${y}:north`],
      [x, y + 1, `${x},${y + 1}:north`],
      [x - 1, y, `${x},${y}:west`],
      [x + 1, y, `${x + 1},${y}:west`],
    ];
    for (const [nx, ny, edge] of sides)
      if (!keys.has(`${nx},${ny}`) && !exits.includes(edge)) walls.add(edge);
  }
  return [...walls];
}

const CLASSES = [
  'fighter',
  'cleric',
  'magic_user',
  'thief',
  'dwarf',
  'elf',
  'halfling',
  'normal_human',
] as const;
const NAMES: Record<(typeof CLASSES)[number], string> = {
  fighter: 'Brenna',
  cleric: 'Tomas',
  magic_user: 'Ilsabet',
  thief: 'Wren',
  dwarf: 'Dagna',
  elf: 'Aelar',
  halfling: 'Pip',
  normal_human: 'Wat',
};

type MonsterShape = Exclude<ShapeName, 'normal_human'>;

/** One monster family id for each shape of figure that a monster has. */
const MONSTER_FAMILIES: Record<MonsterShape, string> = {
  fighter: 'veteran',
  cleric: 'acolyte',
  magic_user: 'medium',
  thief: 'bandit',
  dwarf: 'dwarf',
  elf: 'elf',
  halfling: 'halfling',
  humanoid: 'goblin',
  brute: 'ogre',
  beast: 'wolf',
  skeleton: 'skeleton',
  undead: 'zombie',
  ghost: 'wraith',
  serpent: 'giant_snake',
  winged: 'giant_bat',
  dragon: 'red_dragon',
  blob: 'gelatinous_cube',
  insect: 'giant_spider',
};

function member(
  classId: (typeof CLASSES)[number],
  square: Square,
  facing: Facing,
  extra: Partial<BoardToken> = {},
): BoardToken {
  return {
    id: `character-${classId}`,
    square,
    facing,
    side: 'party',
    name: NAMES[classId],
    sprite: spriteFor({ side: 'party', classId }),
    hp: { current: 6, max: 6 },
    able: true,
    ...extra,
  };
}

function monster(
  number: number,
  family: string,
  square: Square,
  facing: Facing,
  extra: Partial<BoardToken> = {},
): BoardToken {
  return {
    id: `monster-${String(number).padStart(4, '0')}`,
    square,
    facing,
    side: 'monsters',
    name: `${family.replaceAll('_', ' ')} ${number}`,
    badge: String(number),
    sprite: spriteFor({ side: 'monsters', familyId: family, initials: family.charAt(0).toUpperCase() }),
    hp: { current: 5, max: 5 },
    able: true,
    ...extra,
  };
}

/** The squares the party saw in the barrow's guard room. */
const CAPTURED_SEEN: Square[] = [
  [0, 0],
  [1, 0],
  [2, 0],
  [3, 0],
  [4, 0],
  [5, 0],
  [0, 1],
  [1, 1],
  [2, 1],
  [3, 1],
  [4, 1],
  [5, 1],
];

/**
 * A battlefield the session built from a dungeon map, as bxapi 0.15.0 gave it for the barrow's guard room, with the
 * walls a later bxapi lists around the ground the party has seen.
 */
const captured: Scene = {
  id: 'captured',
  label: 'Captured',
  field: {
    width: 6,
    height: 2,
    origin: [0, 0],
    blocked: [],
    walls: wallsAroundSeen(CAPTURED_SEEN, []),
    exits: [],
    seen: CAPTURED_SEEN,
    doors: [],
    derived: true,
  },
  tokens: [
    member('fighter', [5, 0], 'east', { id: 'character-0001', selected: true }),
    member('cleric', [5, 1], 'northeast', { id: 'character-0002' }),
    member('thief', [4, 0], 'east', { id: 'character-0003' }),
  ],
  bodies: [],
  effects: [],
};

/**
 * The map of a level as rooms and corridors, drawn in squares. A battlefield cut from it lists the squares the party
 * has seen and a wall on each side where the seen ground ends.
 */
const OPEN_RECTS: readonly (readonly [number, number, number, number])[] = [
  // The hall, where the party stands.
  [1, 1, 10, 8],
  // A passage east, behind a door.
  [11, 4, 5, 2],
  // The chamber beyond.
  [16, 2, 12, 10],
  // A stair of squares that leads south to an exit.
  [4, 9, 2, 4],
  // A recess in the chamber's wall.
  [20, 12, 3, 2],
];

function mapScene(): Scene {
  const seen: Square[] = [];
  for (const [x0, y0, w, h] of OPEN_RECTS) {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) seen.push([x, y]);
  }
  const unique = [...new Map(seen.map((square) => [square.join(','), square])).values()].sort(
    (a, b) => a[1] - b[1] || a[0] - b[0],
  );
  const doors: BoardDoor[] = [
    // A closed door between two squares of floor is part of a low wall.
    { edges: ['11,4:west', '11,5:west'], open: false },
    // A door in the face of the chamber's north wall, and one that stands open.
    { edges: ['20,2:north', '21,2:north'], open: false },
    { edges: ['24,2:north', '25,2:north'], open: true },
    // A door in a wall of rock, seen from above.
    { edges: ['28,6:west', '28,7:west'], open: false },
  ];
  // Two ways out: south from the stair, and east from the chamber.
  const exits = ['4,13:north', '5,13:north', '28,8:west', '28,9:west'];
  return {
    id: 'map',
    label: 'Built from a map',
    field: {
      width: 30,
      height: 14,
      origin: [0, 0],
      blocked: [],
      walls: [...wallsAroundSeen(unique, exits), '11,4:west', '11,5:west'],
      exits,
      seen: unique,
      doors,
      derived: true,
    },
    tokens: [
      member('fighter', [6, 4], 'east', { selected: true }),
      member('cleric', [6, 5], 'east'),
      member('magic_user', [5, 4], 'east'),
      member('thief', [5, 5], 'east'),
      monster(1, 'goblin', [22, 6], 'west'),
      monster(2, 'goblin', [22, 7], 'west', { hp: { current: 2, max: 5 } }),
      monster(3, 'hobgoblin', [24, 5], 'southwest'),
    ],
    bodies: [{ square: [20, 8] }],
    effects: [],
  };
}

function hallScene(kind: HallKind, label: string): Scene {
  const { field, partyAnchor, monsterAnchor } = buildHall({ kind, width: 24, height: 12, exits: true });
  const [px, py] = partyAnchor;
  const [mx, my] = monsterAnchor;
  const tokens = [
    member('fighter', [px + 1, py], 'east', { selected: true }),
    member('cleric', [px, py + 1], 'east'),
    member('magic_user', [px, py - 1], 'east'),
    monster(1, 'ogre', [mx - 1, my], 'west', { size: 1.25 }),
    monster(2, 'goblin', [mx, my + 1], 'west'),
    monster(3, 'goblin', [mx, my - 1], 'west'),
  ];
  return { id: kind, label, field, tokens, bodies: [], effects: [] };
}

/** Every party figure in a row, and one monster of each shape in the rows below. */
function figuresScene(): Scene {
  const shapes = SHAPES.filter((shape): shape is MonsterShape => shape !== 'normal_human');
  const monsters = shapes.map((shape, index) =>
    monster(
      index + 1,
      MONSTER_FAMILIES[shape],
      [1 + (index % 9) * 2, 4 + Math.floor(index / 9) * 2],
      'west',
      {
        name: `${shape.replace('_', ' ')} (${MONSTER_FAMILIES[shape].replaceAll('_', ' ')})`,
      },
    ),
  );
  return {
    id: 'figures',
    label: 'Figures',
    field: { width: 19, height: 8, origin: [0, 0], blocked: [], walls: [], exits: [] },
    tokens: [...CLASSES.map((classId, index) => member(classId, [1 + index * 2, 1], 'east')), ...monsters],
    bodies: [],
    effects: [],
  };
}

export function scenes(): Scene[] {
  return [
    mapScene(),
    captured,
    hallScene('open', 'Open hall'),
    hallScene('pillars', 'Pillared hall'),
    hallScene('gate', 'Gatehouse'),
    figuresScene(),
  ];
}
