/**
 * The halls of bxarena: fixed battlefields that a referee supplies in place of one built from a dungeon map. Each
 * builder returns what bxapi's `set_battlefield` command takes, in the board's own field type.
 */
import type { BoardField, Square } from '../types';

export const MIN_SIDE = 8;
export const MAX_SIDE = 96;

export type HallKind = 'open' | 'pillars' | 'gate';

export const HALLS: readonly { id: HallKind; name: string; summary: string }[] = [
  { id: 'open', name: 'Open hall', summary: 'No cover. Numbers and missiles decide it.' },
  { id: 'pillars', name: 'Pillared hall', summary: 'Rows of pillars that break lines of sight.' },
  { id: 'gate', name: 'Gatehouse', summary: 'A wall across the middle with two gaps to hold.' },
];

type WallSide = 'north' | 'south' | 'west' | 'east';

/** The key of a side of a square. The east side of a square is the west side of the next one. */
export function edgeKey(x: number, y: number, side: WallSide): string {
  if (side === 'east') return `${x + 1},${y}:west`;
  if (side === 'south') return `${x},${y + 1}:north`;
  return `${x},${y}:${side}`;
}

const key = (x: number, y: number): string => `${x},${y}`;

class Draft {
  readonly blocked = new Set<string>();
  readonly walls = new Set<string>();
  readonly partyAnchor: Square;
  readonly monsterAnchor: Square;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.partyAnchor = [Math.max(1, Math.round(width * 0.14)), Math.floor(height / 2)];
    this.monsterAnchor = [Math.min(width - 2, Math.round(width * 0.86) - 1), Math.floor(height / 2)];
  }

  inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  block(x: number, y: number): void {
    if (this.inside(x, y)) this.blocked.add(key(x, y));
  }

  /** Put a wall on one side of a square, unless that side is the map's boundary. */
  wall(x: number, y: number, side: WallSide): void {
    if (!this.inside(x, y)) return;
    const next: Record<WallSide, Square> = {
      north: [x, y - 1],
      south: [x, y + 1],
      west: [x - 1, y],
      east: [x + 1, y],
    };
    const [nx, ny] = next[side];
    if (this.inside(nx, ny)) this.walls.add(edgeKey(x, y, side));
  }

  /** Open the ground around both anchors, so each side has room to form up. */
  clearAnchors(radius: number): void {
    for (const [ax, ay] of [this.partyAnchor, this.monsterAnchor]) {
      for (let y = ay - radius; y <= ay + radius; y++) {
        for (let x = ax - radius; x <= ax + radius; x++) {
          this.blocked.delete(key(x, y));
          for (const side of ['north', 'south', 'west', 'east'] as const)
            this.walls.delete(edgeKey(x, y, side));
        }
      }
    }
  }

  /** Open the ground from each anchor to the boundary behind it, where that side's exit is. */
  openExitRuns(): void {
    const runs: readonly (readonly [number, number, number])[] = [
      [0, this.partyAnchor[0], this.partyAnchor[1]],
      [this.monsterAnchor[0], this.width - 1, this.monsterAnchor[1]],
    ];
    for (const [from, to, y] of runs) {
      for (let x = from; x <= to; x++) {
        this.blocked.delete(key(x, y));
        for (const side of ['west', 'east'] as const) this.walls.delete(edgeKey(x, y, side));
      }
    }
  }

  finish(withExits: boolean): BoardField {
    const exits: string[] = [];
    if (withExits) {
      // One exit behind each side, two squares wide where the ground allows.
      const behind: readonly (readonly [Square, number, number])[] = [
        [this.partyAnchor, 0, 0],
        [this.monsterAnchor, this.width - 1, this.width],
      ];
      for (const [anchor, x, edgeX] of behind) {
        for (const y of [anchor[1], anchor[1] - 1]) {
          if (this.inside(x, y) && !this.blocked.has(key(x, y))) exits.push(`${edgeX},${y}:west`);
        }
      }
    }
    const blocked = [...this.blocked].map((square): Square => {
      const [x = 0, y = 0] = square.split(',').map(Number);
      return [x, y];
    });
    blocked.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    return { width: this.width, height: this.height, blocked, walls: [...this.walls].sort(), exits };
  }
}

function pillars(draft: Draft): void {
  for (let y = 2; y < draft.height - 2; y += 4) {
    for (let x = 4; x < draft.width - 3; x += 4) draft.block(x, y);
  }
}

function gate(draft: Draft): void {
  const x = Math.floor(draft.width / 2);
  const gaps = new Set<number>();
  for (const centre of [Math.floor(draft.height / 3), Math.floor((draft.height * 2) / 3)]) {
    gaps.add(centre);
    if (draft.height >= 12) gaps.add(centre + 1);
  }
  for (let y = 0; y < draft.height; y++) {
    if (!gaps.has(y)) draft.wall(x, y, 'west');
  }
  // A tower beside each gap gives the defenders cover.
  for (const y of gaps) {
    if (!gaps.has(y - 1)) draft.block(x, y - 1);
  }
}

/** Lay out a hall of a given size in 5-foot squares, with an exit behind each side or without. */
export function buildHall(options: { kind: HallKind; width: number; height: number; exits: boolean }): {
  field: BoardField;
  partyAnchor: Square;
  monsterAnchor: Square;
} {
  const clamp = (side: number): number =>
    Math.max(MIN_SIDE, Math.min(MAX_SIDE, Math.round(side) || MIN_SIDE));
  const draft = new Draft(clamp(options.width), clamp(options.height));
  if (options.kind === 'pillars') pillars(draft);
  else if (options.kind === 'gate') gate(draft);
  draft.clearAnchors(1);
  if (options.exits) draft.openExitRuns();
  return {
    field: draft.finish(options.exits),
    partyAnchor: draft.partyAnchor,
    monsterAnchor: draft.monsterAnchor,
  };
}
