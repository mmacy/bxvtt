/**
 * Paints the parts of a battlefield that never move: the flagstone floor, the rock and the walls around it, and the
 * low walls, doors, and columns that stand on it. One unit is one pixel of the art, and a square is `TILE_W` by
 * `TILE_H` of them. The floor is one picture, with the rock in it: a square of rock north of open floor shows its
 * face, and every other square of rock beside the floor shows the top of the wall along that side. Everything that
 * stands on a row of squares is one picture for that row, so the board can paint a row's walls, then the figures
 * that stand in front of them. `plan.ts` decides what to paint, and this module paints it.
 */
import { BACK_H, REACH, RIM, TILE_H, TILE_W } from './metrics';
import type { ScenePlan } from './plan';
import { at, context2d } from './util';

export { REACH, TILE_H, TILE_W };

const COLUMN_H = 18;
const WALL_H = 10;
const WALL_T = 4;
// How wide the top of a wall of rock is, seen from above.
const WALL_TOP = 8;

const PAD_X = 14;
const PAD_TOP = BACK_H + 10;
const PAD_BOTTOM = 20;
const STRIP_UP = 16;
const STRIP_DOWN = 3;

/** Mix a "#rrggbb" colour toward white (amount above 0) or toward black (amount below 0). */
function shift(hex: string, amount: number): string {
  const value = parseInt(hex.slice(1), 16);
  const channel = (bits: number): number => {
    const part = (value >> bits) & 255;
    return Math.round(amount < 0 ? part * (1 + amount) : part + (255 - part) * amount);
  };
  return `rgb(${channel(16)}, ${channel(8)}, ${channel(0)})`;
}

interface Tone {
  base: string;
  light: string;
  dark: string;
}

const tones = (hex: string, light = 0.12, dark = -0.16): Tone => ({
  base: hex,
  light: shift(hex, light),
  dark: shift(hex, dark),
});

const STONE = {
  joint: '#3d3f4a',
  slabs: ['#74767f', '#6d6f79', '#7b7d86', '#686a74'].map((hex) => tones(hex, 0.07, -0.1)),
  moss: ['#587a55', '#6a9160', '#4b6b4e'],
  caps: ['#9d978b', '#958f83', '#a49e92'].map((hex) => tones(hex, 0.16, -0.2)),
  capJoint: '#7b7569',
  bricks: ['#8a8173', '#81786b', '#93897a'].map((hex) => tones(hex, 0.12, -0.18)),
  mortar: '#4d463f',
  backBricks: ['#6f6a70', '#686369', '#767177', '#625d63'].map((hex) => tones(hex, 0.1, -0.16)),
  backMortar: '#3a363d',
  iron: '#2b2729',
  ironLight: '#5a5458',
  exit: '#63e6a4',
  dark: '#08070d',
};
const WOOD = { base: '#8a5a33', light: '#ad7a45', dark: '#5c3a21', top: '#9c6a3a' };

const AMBIENT = 'rgb(180, 182, 208)';
const WARM = [150, 104, 44] as const;
const EXIT_LIGHT = [30, 96, 60] as const;

function hash(x: number, y: number, salt: number): number {
  let mixed =
    Math.imul(x + 374761393, 668265263) ^ Math.imul(y + 1274126177, 2246822519) ^ Math.imul(salt, 3266489917);
  mixed = Math.imul(mixed ^ (mixed >>> 13), 1274126177);
  return (mixed ^ (mixed >>> 16)) >>> 0;
}

/** Return a random number generator that gives the same numbers for the same square. */
function randomFor(x: number, y: number, salt: number): () => number {
  let state = hash(x, y, salt);
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** Return a number from -1 to 1 that changes slowly from square to square. */
function warmth(lx: number, ly: number): number {
  const corner = (cx: number, cy: number): number => (hash(cx, cy, 97) % 2001) / 1000 - 1;
  const [gx, gy] = [lx / 3.5, ly / 3.5];
  const [x0, y0] = [Math.floor(gx), Math.floor(gy)];
  const [fx, fy] = [gx - x0, gy - y0];
  const top = corner(x0, y0) * (1 - fx) + corner(x0 + 1, y0) * fx;
  const bottom = corner(x0, y0 + 1) * (1 - fx) + corner(x0 + 1, y0 + 1) * fx;
  return top * (1 - fy) + bottom * fy;
}

/** A drawing surface whose coordinates are the battlefield's, whatever part of it the canvas covers. */
class Painter {
  readonly canvas: OffscreenCanvas;
  readonly context: OffscreenCanvasRenderingContext2D;

  constructor(
    width: number,
    height: number,
    readonly left: number,
    readonly top: number,
  ) {
    this.canvas = new OffscreenCanvas(width, height);
    this.context = context2d(this.canvas);
  }

  rect(x: number, y: number, width: number, height: number, colour: string): void {
    this.context.fillStyle = colour;
    this.context.fillRect(x - this.left, y - this.top, width, height);
  }

  /** Fill an ellipse, one row at a time, so its edge is whole pixels. */
  ellipse(cx: number, cy: number, rx: number, ry: number, colour: string, from = -ry, to = ry): void {
    for (let dy = from; dy <= to; dy++) {
      const half = Math.round(rx * Math.sqrt(Math.max(0, 1 - (dy / (ry + 0.5)) ** 2)));
      this.rect(cx - half, cy + dy, half * 2, 1, colour);
    }
  }
}

function paintBricks(
  painter: Painter,
  x: number,
  y: number,
  width: number,
  height: number,
  mortar: string,
  bricks: readonly Tone[],
  course: number,
  length: number,
): void {
  painter.rect(x, y, width, height, mortar);
  let bottom = y + height;
  for (let index = 0; bottom > y; index++) {
    const top = Math.max(y, bottom - course);
    const offset = (index % 2) * Math.floor(length / 2);
    for (
      let start = Math.floor((x - offset) / length) * length + offset;
      start < x + width;
      start += length
    ) {
      const left = Math.max(x, start + 1);
      const right = Math.min(x + width, start + length);
      if (right <= left || bottom - top < 2) continue;
      const brick = at(bricks, hash(start, bottom, 5) % bricks.length);
      painter.rect(left, top, right - left, bottom - top - 1, brick.base);
      painter.rect(left, top, right - left, 1, brick.light);
    }
    bottom = top;
  }
}

function paintFloorTile(painter: Painter, lx: number, ly: number): void {
  const x0 = lx * TILE_W;
  const y0 = ly * TILE_H;
  painter.rect(x0, y0, TILE_W, TILE_H, STONE.joint);
  const random = randomFor(lx, ly, 11);
  const wide = TILE_W - 1;
  const tall = TILE_H - 1;
  const across = 8 + Math.floor(random() * 7);
  const down = 8 + Math.floor(random() * 7);
  const pick = random();
  let slabs: [number, number, number, number][];
  if (pick < 0.2) slabs = [[0, 0, wide, tall]];
  else if (pick < 0.46)
    slabs = [
      [0, 0, across, tall],
      [across + 1, 0, wide - across - 1, tall],
    ];
  else if (pick < 0.68)
    slabs = [
      [0, 0, wide, down],
      [0, down + 1, wide, tall - down - 1],
    ];
  else if (pick < 0.79) {
    slabs = [
      [0, 0, across, tall],
      [across + 1, 0, wide - across - 1, down],
      [across + 1, down + 1, wide - across - 1, tall - down - 1],
    ];
  } else if (pick < 0.9) {
    slabs = [
      [0, 0, across, down],
      [0, down + 1, across, tall - down - 1],
      [across + 1, 0, wide - across - 1, tall],
    ];
  } else {
    slabs = [
      [0, 0, across, down],
      [across + 1, 0, wide - across - 1, down],
      [0, down + 1, across, tall - down - 1],
      [across + 1, down + 1, wide - across - 1, tall - down - 1],
    ];
  }
  for (const [sx, sy, width, height] of slabs) {
    const slab = at(STONE.slabs, Math.floor(random() * STONE.slabs.length));
    const x = x0 + 1 + sx;
    const y = y0 + 1 + sy;
    painter.rect(x, y, width, height, slab.base);
    painter.rect(x, y, width, 1, slab.light);
    painter.rect(x, y, 1, height, slab.light);
    painter.rect(x, y + height - 1, width, 1, slab.dark);
    painter.rect(x + width - 1, y, 1, height, slab.dark);
    for (let speck = 0; speck < 3 && width > 4 && height > 4; speck++) {
      const px = x + 1 + Math.floor(random() * (width - 2));
      const py = y + 1 + Math.floor(random() * (height - 2));
      painter.rect(px, py, 1, 1, random() < 0.5 ? slab.light : slab.dark);
    }
  }
  // Patches of the floor are a little warmer or a little cooler than the rest.
  const patch = warmth(lx, ly);
  if (Math.abs(patch) > 0.12) {
    painter.rect(
      x0 + 1,
      y0 + 1,
      wide,
      tall,
      `rgba(${patch > 0 ? '150, 108, 70' : '70, 96, 150'}, ${Math.abs(patch) * 0.22})`,
    );
  }
  if (random() < 0.08) {
    let px = x0 + 4 + Math.floor(random() * (TILE_W - 8));
    for (
      let py = y0 + 2 + Math.floor(random() * 5), steps = 5 + Math.floor(random() * 6);
      steps > 0;
      steps--, py++
    ) {
      if (py >= y0 + TILE_H - 1) break;
      painter.rect(px, py, 1, 1, STONE.joint);
      px += Math.floor(random() * 3) - 1;
    }
  }
}

function paintMoss(painter: Painter, lx: number, ly: number, alongNorth: boolean): void {
  const random = randomFor(lx, ly, 23);
  if (random() > 0.34) return;
  const count = 4 + Math.floor(random() * 7);
  for (let index = 0; index < count; index++) {
    const along = Math.floor(random() * (alongNorth ? TILE_W - 2 : TILE_H - 2)) + 1;
    const out = 1 + Math.floor(random() * random() * 5);
    const x = lx * TILE_W + (alongNorth ? along : out);
    const y = ly * TILE_H + (alongNorth ? out : along);
    painter.rect(x, y, 1 + Math.floor(random() * 2), 1, at(STONE.moss, index % STONE.moss.length));
  }
}

const shade = (alpha: number): string => `rgba(8, 6, 16, ${alpha})`;
const NORTH_SHADE = [0.46, 0.34, 0.24, 0.15, 0.08, 0.03];
const WEST_SHADE = [0.36, 0.26, 0.17, 0.1, 0.05];

/** The face of a wall of rock, on the square of rock north of open floor. */
function paintFace(painter: Painter, lx: number, ly: number, lip: boolean): void {
  const x0 = lx * TILE_W;
  const y0 = ly * TILE_H;
  paintBricks(painter, x0, y0, TILE_W, TILE_H, STONE.backMortar, STONE.backBricks, 6, 14);
  const from = lip ? WALL_TOP : 0;
  for (let row = 0; row < 5; row++) painter.rect(x0, y0 + from + row, TILE_W, 1, shade(0.34 - row * 0.07));
  for (let row = 0; row < 3; row++)
    painter.rect(x0, y0 + TILE_H - 1 - row, TILE_W, 1, shade(0.3 - row * 0.09));
}

/** Floor that runs on past the edge of the battlefield and into the dark, away from the square at dx, dy. */
function paintPassage(painter: Painter, lx: number, ly: number, dx: number, dy: number): void {
  const x0 = lx * TILE_W;
  const y0 = ly * TILE_H;
  paintFloorTile(painter, lx, ly);
  for (let step = 0; step < TILE_W; step++) {
    const alpha = Math.min(1, 0.3 + (step / (TILE_W - 1)) * 0.9);
    if (dy > 0) painter.rect(x0, y0 + TILE_H - 1 - step, TILE_W, 1, shade(alpha));
    else if (dy < 0) painter.rect(x0, y0 + step, TILE_W, 1, shade(alpha));
    else if (dx > 0) painter.rect(x0 + TILE_W - 1 - step, y0, 1, TILE_H, shade(alpha));
    else painter.rect(x0 + step, y0, 1, TILE_H, shade(alpha));
  }
}

const DUSK = [0.3, 0.2, 0.12, 0.06];

/** Fade the edges of a square of floor where the ground beyond is ground the party hasn't seen. */
function paintDusk(
  painter: Painter,
  lx: number,
  ly: number,
  dark: (dx: number, dy: number) => boolean,
): void {
  const x0 = lx * TILE_W;
  const y0 = ly * TILE_H;
  DUSK.forEach((alpha, step) => {
    const colour = shade(alpha);
    if (dark(0, -1)) painter.rect(x0, y0 + step, TILE_W, 1, colour);
    if (dark(0, 1)) painter.rect(x0, y0 + TILE_H - 1 - step, TILE_W, 1, colour);
    if (dark(-1, 0)) painter.rect(x0 + step, y0, 1, TILE_H, colour);
    if (dark(1, 0)) painter.rect(x0 + TILE_W - 1 - step, y0, 1, TILE_H, colour);
  });
}

function paintPlanks(painter: Painter, x: number, y: number, width: number, height: number): void {
  painter.rect(x, y, width, height, WOOD.base);
  for (let plank = x + 4; plank < x + width - 1; plank += 5) painter.rect(plank, y, 1, height, WOOD.dark);
  painter.rect(x, y, width, 1, WOOD.light);
}

/** A door in the face of a wall, with its foot at the bottom of the face and its middle at cx. */
function paintFaceDoor(painter: Painter, cx: number, bottom: number, open: boolean): void {
  const [width, height] = [20, 21];
  const x = cx - width / 2;
  const y = bottom - height;
  const frame = at(STONE.caps, 0);
  painter.rect(x - 2, y - 2, width + 4, height + 2, frame.dark);
  painter.rect(x - 2, y - 2, width + 4, 1, frame.light);
  painter.rect(x - 2, y - 1, 1, height + 1, frame.base);
  if (open) {
    painter.rect(x, y, width, height, STONE.dark);
    // The door stands open against the frame, seen edge on.
    painter.rect(x, y, 2, height, WOOD.base);
    painter.rect(x, y, 1, height, WOOD.light);
    return;
  }
  paintPlanks(painter, x, y, width, height);
  for (const band of [4, height - 6]) {
    painter.rect(x, y + band, width, 2, STONE.iron);
    painter.rect(x, y + band, width, 1, STONE.ironLight);
  }
  painter.rect(x + width - 5, y + 10, 2, 3, STONE.ironLight);
}

/** A door in the top of a wall, seen from above: a rectangle of the wall's top, in wood or standing open. */
function paintTopDoor(
  painter: Painter,
  x: number,
  y: number,
  width: number,
  height: number,
  open: boolean,
): void {
  if (open) {
    painter.rect(x, y, width, height, STONE.dark);
    return;
  }
  painter.rect(x, y, width, height, WOOD.top);
  painter.rect(x, y, width, 1, WOOD.light);
  painter.rect(x, y, 1, height, WOOD.light);
  painter.rect(x, y + height - 1, width, 1, WOOD.dark);
  painter.rect(x + width - 1, y, 1, height, WOOD.dark);
}

function paintPost(painter: Painter, x: number, top: number, height: number): void {
  const cap = at(STONE.caps, 0);
  painter.rect(x, top, 3, height, cap.dark);
  painter.rect(x, top, 3, 3, cap.base);
  painter.rect(x, top, 3, 1, cap.light);
}

/** One square's width of a door in a low wall on the north side of a square. */
function paintNorthDoor(
  painter: Painter,
  lx: number,
  ly: number,
  open: boolean,
  first: boolean,
  last: boolean,
): void {
  const x = lx * TILE_W;
  const bottom = ly * TILE_H + WALL_T / 2;
  const top = bottom - WALL_H - WALL_T;
  if (open) {
    // The leaf stands open against the post, seen edge on.
    if (first) painter.rect(x + 2, top, 2, bottom - top, WOOD.base);
  } else {
    paintPlanks(painter, x, top, TILE_W, bottom - top);
    painter.rect(x, top + 5, TILE_W, 2, STONE.iron);
    painter.rect(x, bottom - 1, TILE_W, 1, shade(0.3));
    if (last) painter.rect(x + 3, top + 8, 2, 2, STONE.ironLight);
  }
  if (first) paintPost(painter, x - 1, top - 1, bottom - top + 1);
  if (last) paintPost(painter, x + TILE_W - 2, top - 1, bottom - top + 1);
}

/** One square's length of a door in a low wall on the west side of a square. */
function paintWestDoor(
  painter: Painter,
  lx: number,
  ly: number,
  open: boolean,
  first: boolean,
  last: boolean,
): void {
  const x = lx * TILE_W - WALL_T / 2;
  const top = ly * TILE_H - WALL_H;
  const bottom = (ly + 1) * TILE_H - WALL_H;
  if (open) {
    // The leaf stands open across the floor, with its face to the viewer.
    if (first) paintPlanks(painter, x + WALL_T, top + 2, 14, WALL_H + 2);
  } else {
    painter.rect(x, top, WALL_T, bottom - top, WOOD.top);
    painter.rect(x, top, 1, bottom - top, WOOD.light);
    painter.rect(x + WALL_T - 1, top, 1, bottom - top, WOOD.dark);
    if (last) {
      painter.rect(x, bottom, WALL_T, WALL_H, WOOD.base);
      painter.rect(x, bottom, WALL_T, 1, shade(0.26));
      painter.rect(x, bottom + 4, WALL_T, 2, STONE.iron);
    }
  }
  if (first) paintPost(painter, x, top - 2, WALL_H + 3);
  if (last) paintPost(painter, x, bottom - 3, WALL_H + 3);
}

// In a hall, a blocked square with open floor on all four sides is a round column.
const SHAFT = [-0.3, -0.12, 0.08, 0.2, 0.2, 0.1, 0, 0, -0.06, -0.12, -0.2, -0.28, -0.36, -0.42];

function paintColumn(painter: Painter, lx: number, ly: number): void {
  const cx = lx * TILE_W + TILE_W / 2;
  const foot = ly * TILE_H + 14;
  const head = foot - COLUMN_H;
  const stone = at(STONE.caps, 1).base;
  painter.ellipse(cx + 2, foot + 2, 11, 5, shade(0.3));
  painter.ellipse(cx, foot + 1, 9, 5, shift(stone, -0.34));
  painter.ellipse(cx, foot, 9, 5, shift(stone, -0.12));
  painter.ellipse(cx, foot, 9, 5, shift(stone, 0.12), -5, -4);
  SHAFT.forEach((amount, index) => {
    const dx = index - 7;
    const drop = Math.round(4 * Math.sqrt(1 - (Math.abs(dx + 0.5) / 7.5) ** 2));
    painter.rect(cx + dx, head, 1, foot - head - 1 + drop, shift(stone, amount));
  });
  painter.rect(cx - 7, foot - 6, 14, 1, shade(0.16));
  painter.rect(cx - 7, head + 7, 14, 1, shade(0.12));
  painter.ellipse(cx, head + 2, 8, 4, shift(stone, -0.3));
  painter.ellipse(cx, head, 8, 4, shift(stone, 0.16));
  painter.ellipse(cx, head, 8, 4, shift(stone, 0.34), -4, -3);
  painter.ellipse(cx, head, 5, 2, shift(stone, 0.06));
}

function paintNorthWall(painter: Painter, lx: number, ly: number): void {
  const x = lx * TILE_W - WALL_T / 2;
  const width = TILE_W + WALL_T;
  const faceBottom = ly * TILE_H + WALL_T / 2;
  const faceTop = faceBottom - WALL_H;
  const cap = at(STONE.caps, hash(lx, ly, 41) % STONE.caps.length);
  paintBricks(painter, x, faceTop, width, WALL_H, STONE.mortar, STONE.bricks, 5, 12);
  painter.rect(x, faceTop, width, 1, shade(0.26));
  painter.rect(x, faceBottom - 1, width, 1, shade(0.3));
  painter.rect(x, faceTop - WALL_T, width, WALL_T, cap.base);
  painter.rect(x, faceTop - WALL_T, width, 1, cap.light);
  painter.rect(
    x + (hash(lx, ly, 43) % (TILE_W - 4)) + 2,
    faceTop - WALL_T + 1,
    1,
    WALL_T - 1,
    STONE.capJoint,
  );
}

function paintWestWall(painter: Painter, lx: number, ly: number): void {
  const x = lx * TILE_W - WALL_T / 2;
  const top = ly * TILE_H - WALL_T / 2 - WALL_H;
  const bottom = (ly + 1) * TILE_H + WALL_T / 2 - WALL_H;
  const cap = at(STONE.caps, hash(lx, ly, 47) % STONE.caps.length);
  painter.rect(x, top, WALL_T, bottom - top, cap.base);
  painter.rect(x, top, 1, bottom - top, cap.light);
  painter.rect(x + WALL_T - 1, top, 1, bottom - top, cap.dark);
  painter.rect(x + 1, top + (hash(lx, ly, 49) % (TILE_H - 4)) + 2, WALL_T - 2, 1, STONE.capJoint);
  const brick = at(STONE.bricks, hash(lx, ly, 51) % STONE.bricks.length);
  painter.rect(x, bottom, WALL_T, WALL_H, brick.base);
  painter.rect(x, bottom, WALL_T, 1, shade(0.26));
  painter.rect(x, bottom + 5, WALL_T, 1, STONE.mortar);
  painter.rect(x, bottom + WALL_H - 1, WALL_T, 1, STONE.mortar);
  painter.rect(x, bottom + 1, 1, WALL_H - 2, brick.light);
  painter.rect(x + WALL_T - 1, bottom + 1, 1, WALL_H - 2, brick.dark);
}

/** An iron bracket that holds a torch against a wall, with the flame's foot at x, y. */
function paintSconce(painter: Painter, x: number, y: number): void {
  painter.rect(x - 2, y, 5, 1, STONE.ironLight);
  painter.rect(x - 1, y + 1, 3, 1, STONE.iron);
  painter.rect(x, y + 2, 1, 3, STONE.iron);
}

/** An iron bowl of fire that stands on top of a wall, with the flame's foot at x, y. */
function paintBowl(painter: Painter, x: number, y: number): void {
  painter.rect(x - 3, y, 7, 1, STONE.ironLight);
  painter.rect(x - 2, y + 1, 5, 1, STONE.iron);
  painter.rect(x - 1, y + 2, 3, 1, STONE.iron);
}

function paintBackWall(painter: Painter, x: number, width: number): void {
  paintBricks(painter, x, -BACK_H, width, BACK_H, STONE.backMortar, STONE.backBricks, 6, 14);
  for (let row = 0; row < 5; row++) painter.rect(x, -BACK_H + row, width, 1, shade(0.34 - row * 0.07));
  for (let row = 0; row < 3; row++) painter.rect(x, -1 - row, width, 1, shade(0.3 - row * 0.09));
  const cap = at(STONE.caps, 2);
  painter.rect(x, -BACK_H - 5, width, 5, shift(cap.base, -0.2));
  painter.rect(x, -BACK_H - 5, width, 1, cap.base);
  painter.rect(x, -BACK_H - 1, width, 1, shift(cap.base, -0.4));
}

function paintDoorway(painter: Painter, lx: number): void {
  const x = lx * TILE_W + 5;
  const frame = at(STONE.caps, 0);
  painter.rect(x - 1, -25, 16, 25, frame.dark);
  painter.rect(x, -26, 14, 1, frame.dark);
  painter.rect(x - 1, -25, 1, 25, frame.base);
  painter.rect(x, -26, 14, 1, frame.base);
  painter.rect(x, -25, 14, 25, STONE.dark);
  painter.rect(x, -25, 1, 1, frame.dark);
  painter.rect(x + 13, -25, 1, 1, frame.dark);
  // Steps that climb away into the dark.
  [0.5, 0.32, 0.18].forEach((alpha, step) => {
    painter.rect(x + step, -3 - step * 3, 14 - step * 2, 3, `rgba(99, 230, 164, ${alpha * 0.5})`);
    painter.rect(x + step, -3 - step * 3, 14 - step * 2, 1, `rgba(99, 230, 164, ${alpha})`);
  });
}

/** A glow on the floor beside an exit, and an arrow that points out through it. */
function paintExitMark(painter: Painter, lx: number, ly: number, dx: number, dy: number): void {
  const x0 = lx * TILE_W;
  const y0 = ly * TILE_H;
  [0.42, 0.28, 0.17, 0.08].forEach((alpha, step) => {
    const colour = `rgba(99, 230, 164, ${alpha})`;
    if (dy < 0) painter.rect(x0 + 1, y0 + 1 + step, TILE_W - 1, 1, colour);
    if (dy > 0) painter.rect(x0 + 1, y0 + TILE_H - 1 - step, TILE_W - 1, 1, colour);
    if (dx < 0) painter.rect(x0 + 1 + step, y0 + 1, 1, TILE_H - 1, colour);
    if (dx > 0) painter.rect(x0 + TILE_W - 1 - step, y0 + 1, 1, TILE_H - 1, colour);
  });
  const cx = x0 + TILE_W / 2 + dx * 6;
  const cy = y0 + TILE_H / 2 + dy * 4;
  for (let step = 0; step < 3; step++) {
    if (dy) painter.rect(cx - step - 1, cy - dy * step + (dy > 0 ? 1 : 0), step * 2 + 2, 1, STONE.exit);
    else painter.rect(cx - dx * step + (dx > 0 ? 1 : 0), cy - step - 1, 1, step * 2 + 2, STONE.exit);
  }
}

/** Paint a small picture from a grid of letters, where each letter picks a colour. */
export function pixelArt(grid: string, colours: Readonly<Record<string, string>>): OffscreenCanvas {
  const rows = grid.trim().split('\n');
  const canvas = new OffscreenCanvas(at(rows, 0).length, rows.length);
  const context = context2d(canvas);
  rows.forEach((row, y) => {
    [...row].forEach((letter, x) => {
      const colour = colours[letter];
      if (!colour) return;
      context.fillStyle = colour;
      context.fillRect(x, y, 1, 1);
    });
  });
  return canvas;
}

const FIRE = { r: '#d9482b', o: '#ff9d2e', y: '#ffe27a', w: '#fff6cf' };
const FLAME_GRIDS = [
  `
..o..
..o..
.oyo.
.oyo.
oyyyo
oywyo
.ror.`,
  `
.o...
..oo.
.oyo.
oyyo.
oyyyo
oywyo
.ror.`,
  `
...o.
.oo..
.oyo.
.oyyo
oyyyo
oywyo
.ror.`,
];

let flameCache: OffscreenCanvas[] | null = null;

/** Three pictures of a flame, 5 wide and 7 tall, to show in turn. */
export function flames(): readonly OffscreenCanvas[] {
  flameCache ??= FLAME_GRIDS.map((grid) => pixelArt(grid, FIRE));
  return flameCache;
}

function multiply(target: OffscreenCanvas, light: OffscreenCanvas, left: number, top: number): void {
  const mask = new OffscreenCanvas(target.width, target.height);
  context2d(mask).drawImage(target, 0, 0);
  const context = context2d(target);
  context.globalCompositeOperation = 'multiply';
  context.drawImage(light, left, top);
  context.globalCompositeOperation = 'destination-in';
  context.drawImage(mask, 0, 0);
  context.globalCompositeOperation = 'source-over';
}

/** Return the pixels of a layer that have no pixel of the layer beside them, dx and dy away, in one colour. */
function rim(layer: OffscreenCanvas, dx: number, dy: number, colour: string): OffscreenCanvas {
  const edge = new OffscreenCanvas(layer.width, layer.height);
  const context = context2d(edge);
  context.drawImage(layer, 0, 0);
  context.globalCompositeOperation = 'source-in';
  context.fillStyle = colour;
  context.fillRect(0, 0, edge.width, edge.height);
  context.globalCompositeOperation = 'destination-out';
  context.drawImage(layer, -dx, -dy);
  return edge;
}

export interface Scenery {
  floor: OffscreenCanvas;
  /** Where the floor's top left corner is, in units of the art. */
  left: number;
  top: number;
  /** One picture for each row of squares that has something standing on it, or null for a bare row. */
  rows: ({ canvas: OffscreenCanvas; top: number } | null)[];
  /** Where each torch's flame burns, and after which row it is drawn. */
  fires: { x: number; y: number; row: number }[];
}

interface Light {
  x: number;
  y: number;
  reach: number;
  colour: readonly [number, number, number];
  strength: number;
}

/** Paint a battlefield's scenery. */
export function buildScenery(plan: ScenePlan): Scenery {
  const { field } = plan;
  const { width, height, derived } = field;
  const { inside, seen, blocked, northWall, westWall, exit, column, open, rock, walled, dark, face, lined } =
    plan;
  const { thinDoors, rockDoors, passages, exitMarks, doorFaces } = plan;
  const [ox, oy] = field.origin;
  const local = (lx: number, ly: number): string => `${lx},${ly}`;

  const canvasWidth = width * TILE_W + PAD_X * 2;
  const floor = new Painter(canvasWidth, height * TILE_H + PAD_TOP + PAD_BOTTOM, -PAD_X, -PAD_TOP);
  const tops = new Painter(floor.canvas.width, floor.canvas.height, floor.left, floor.top);
  const lights: Light[] = [];
  const fires: { x: number; y: number; row: number }[] = [];
  const torch = (x: number, y: number, row: number, reach: number, lightY: number): void => {
    fires.push({ x, y, row });
    lights.push({ x, y: lightY, reach, colour: WARM, strength: 0.66 });
  };
  const south = height * TILE_H;
  const east = width * TILE_W;
  const capStone = at(STONE.caps, 1);
  /** The top of a wall, seen from above, along one side of a square of rock. */
  const top = (x: number, y: number, wide: number, tall: number): void => {
    tops.rect(x, y, wide, tall, capStone.base);
    if (wide === tall) return;
    const along = (hash(x, y, 43) % (TILE_W - 6)) + 3;
    if (wide > tall) tops.rect(x + along, y + 1, 1, tall - 2, STONE.capJoint);
    else tops.rect(x + 1, y + along, wide - 2, 1, STONE.capJoint);
  };

  const reach = derived ? 2 : 0;
  for (let ly = -reach; ly < height + reach; ly++) {
    for (let lx = -reach; lx < width + reach; lx++) {
      const x0 = lx * TILE_W;
      const y0 = ly * TILE_H;
      const way = passages.get(local(lx, ly));
      if (way) {
        paintPassage(floor, lx, ly, way[0], way[1]);
        continue;
      }
      if (rock(lx, ly)) {
        if (face(lx, ly)) {
          const lip = !rock(lx, ly - 1) || face(lx, ly - 1);
          paintFace(floor, lx, ly, lip);
          if (lip) top(x0, y0, TILE_W, WALL_TOP);
          if (lined(lx - 1, ly, -1, 0) && !rock(lx - 1, ly)) {
            floor.rect(x0, y0, 1, TILE_H, at(STONE.backBricks, 0).light);
          }
          if (lined(lx + 1, ly, 1, 0) && !rock(lx + 1, ly)) {
            floor.rect(x0 + TILE_W - 1, y0, 1, TILE_H, STONE.backMortar);
          }
          // Some of the faces have a torch on them.
          const spaced = (((lx + ox + (ly + oy) * 2) % 3) + 3) % 3 === 0;
          if (spaced && hash(lx + ox, ly + oy, 71) % 100 < 70 && !doorFaces.has(local(lx, ly))) {
            paintSconce(floor, x0 + TILE_W / 2, y0 + 9);
            torch(x0 + TILE_W / 2, y0 + 9, ly, 70, y0 + TILE_H + 6);
          }
          continue;
        }
        const n = lined(lx, ly - 1, 0, -1);
        const s = lined(lx, ly + 1, 0, 1);
        const w = lined(lx - 1, ly, -1, 0);
        const e = lined(lx + 1, ly, 1, 0);
        const far = TILE_W - WALL_TOP;
        if (n) top(x0, y0, TILE_W, WALL_TOP);
        if (s) top(x0, y0 + far, TILE_W, WALL_TOP);
        if (w) top(x0, y0, WALL_TOP, TILE_H);
        if (e) top(x0 + far, y0, WALL_TOP, TILE_H);
        if (!n && !w && lined(lx - 1, ly - 1, -1, -1)) top(x0, y0, WALL_TOP, WALL_TOP);
        if (!n && !e && lined(lx + 1, ly - 1, 1, -1)) top(x0 + far, y0, WALL_TOP, WALL_TOP);
        if (!s && !w && lined(lx - 1, ly + 1, -1, 1)) top(x0, y0 + far, WALL_TOP, WALL_TOP);
        if (!s && !e && lined(lx + 1, ly + 1, 1, 1)) top(x0 + far, y0 + far, WALL_TOP, WALL_TOP);
        continue;
      }
      if (!seen(lx, ly)) continue;
      paintFloorTile(floor, lx, ly);
      if (blocked(lx, ly)) continue;
      // Rock stands against a side of the floor, or a hall's blocked square does.
      const solid = (dx: number, dy: number): boolean =>
        derived ? walled(lx, ly, dx, dy) : blocked(lx + dx, ly + dy);
      const thinNorth = northWall(lx, ly) || thinDoors.get(`${local(lx, ly)}:north`)?.open === false;
      const thinWest = westWall(lx, ly) || thinDoors.get(`${local(lx, ly)}:west`)?.open === false;
      const solidNorth = solid(0, -1) || (!derived && ly === 0);
      const solidWest = solid(-1, 0) || (!derived && lx === 0);
      const standsNorth = solidNorth || thinNorth;
      const standsWest = solidWest || thinWest;
      if (standsNorth || standsWest) paintMoss(floor, lx, ly, standsNorth);
      if (standsNorth) {
        NORTH_SHADE.forEach((alpha, row) =>
          floor.rect(x0, y0 + row + (solidNorth ? 0 : 2), TILE_W, 1, shade(alpha)),
        );
      }
      if (standsWest) WEST_SHADE.forEach((alpha, col) => floor.rect(x0 + col, y0, 1, TILE_H, shade(alpha)));
      const corner = derived ? rock(lx - 1, ly - 1) : blocked(lx - 1, ly - 1);
      if (!standsNorth && !standsWest && corner) {
        for (let step = 0; step < 4; step++) floor.rect(x0, y0 + step, 4 - step, 1, shade(0.2));
      }
      if (solid(1, 0)) floor.rect(x0 + TILE_W - 1, y0, 1, TILE_H, shade(0.24));
      paintDusk(floor, lx, ly, (dx, dy) => dark(lx, ly, dx, dy));
    }
  }

  // The tops of the walls go on as one layer, so its outer pixels can catch the light or fall in shadow.
  const context = floor.context;
  context.drawImage(tops.canvas, 0, 0);
  context.drawImage(rim(tops.canvas, 1, 0, capStone.dark), 0, 0);
  context.drawImage(rim(tops.canvas, 0, 1, shift(capStone.base, -0.4)), 0, 0);
  context.drawImage(rim(tops.canvas, -1, 0, capStone.light), 0, 0);
  context.drawImage(rim(tops.canvas, 0, -1, capStone.light), 0, 0);

  for (const { edges, open: stands, far } of rockDoors) {
    const head = at(edges, 0);
    const { side, lx, ly } = head;
    if (side === 'north') {
      const cx = edges.reduce((sum, edge) => sum + edge.lx * TILE_W + TILE_W / 2, 0) / edges.length;
      if (far) paintTopDoor(floor, cx - 10, ly * TILE_H, 20, WALL_TOP, stands);
      else paintFaceDoor(floor, cx, ly * TILE_H, stands);
    } else {
      const cy = edges.reduce((sum, edge) => sum + edge.ly * TILE_H + TILE_H / 2, 0) / edges.length;
      paintTopDoor(floor, far ? lx * TILE_W : lx * TILE_W - WALL_TOP, cy - 10, WALL_TOP, 20, stands);
    }
  }
  for (const { lx, ly, dx, dy } of exitMarks) {
    paintExitMark(floor, lx, ly, dx, dy);
    lights.push({
      x: lx * TILE_W + TILE_W / 2 + dx * 10,
      y: ly * TILE_H + TILE_H / 2 + dy * 10,
      reach: 30,
      colour: EXIT_LIGHT,
      strength: 0.7,
    });
  }

  // Around a hall: the tall wall behind it, the low walls at its sides, and the low wall in front of it.
  for (let lx = 0; lx < width && !derived; lx++) {
    const x0 = lx * TILE_W;
    if (seen(lx, 0)) {
      const left = lx === 0 ? x0 - RIM : x0;
      const right = lx === width - 1 ? x0 + TILE_W + RIM : x0 + TILE_W;
      paintBackWall(floor, left, right - left);
      if (exit(lx, 0, 'north')) {
        paintDoorway(floor, lx);
        paintExitMark(floor, lx, 0, 0, -1);
        lights.push({ x: x0 + TILE_W / 2, y: 2, reach: 30, colour: EXIT_LIGHT, strength: 0.7 });
      } else if (lx % 4 === 1 || width < 3) {
        paintSconce(floor, x0 + TILE_W / 2, -BACK_H + 17);
        torch(x0 + TILE_W / 2, -BACK_H + 17, -1, 84, -8);
      }
    }
    if (seen(lx, height - 1)) {
      const left = lx === 0 ? x0 - RIM : x0;
      const right = lx === width - 1 ? x0 + TILE_W + RIM : x0 + TILE_W;
      const cap = at(STONE.caps, hash(lx, 0, 61) % STONE.caps.length);
      paintBricks(floor, left, south + RIM, right - left, 8, STONE.backMortar, STONE.backBricks, 4, 12);
      for (let row = 0; row < 8; row++)
        floor.rect(left, south + RIM + row, right - left, 1, shade(0.2 + row * 0.1));
      floor.rect(left, south, right - left, RIM, cap.base);
      floor.rect(left, south, right - left, 1, cap.light);
      floor.rect(left, south + RIM - 1, right - left, 1, cap.dark);
      floor.rect(x0, south + 1, 1, RIM - 2, STONE.capJoint);
      if (exit(lx, height, 'north')) {
        floor.rect(x0 + 2, south, TILE_W - 3, RIM, at(STONE.slabs, 2).base);
        floor.rect(x0 + 2, south, TILE_W - 3, 2, 'rgba(99, 230, 164, 0.5)');
        paintExitMark(floor, lx, height - 1, 0, 1);
        lights.push({ x: x0 + TILE_W / 2, y: south - 2, reach: 30, colour: EXIT_LIGHT, strength: 0.7 });
      } else if (lx % 5 === 3) {
        paintBowl(floor, x0 + TILE_W / 2, south + 1);
        torch(x0 + TILE_W / 2, south + 1, height, 62, south - 6);
      }
    }
  }
  const sideWalls: readonly (readonly [number, number, number, number, number])[] = [
    [0, -RIM, -RIM, -1, -1],
    [width - 1, east, east + RIM - 1, east, 1],
  ];
  for (let ly = 0; ly < height && !derived; ly++) {
    const y0 = ly * TILE_H;
    for (const [lx, x, outer, inner, dx] of sideWalls) {
      if (!seen(lx, ly)) continue;
      const cap = at(STONE.caps, hash(lx, ly, 63) % STONE.caps.length);
      floor.rect(x, y0, RIM, TILE_H, cap.base);
      floor.rect(outer, y0, 1, TILE_H, dx < 0 ? cap.light : cap.dark);
      floor.rect(inner, y0, 1, TILE_H, dx < 0 ? cap.dark : cap.light);
      floor.rect(x + 1, y0, RIM - 2, 1, STONE.capJoint);
      if (exit(dx < 0 ? 0 : width, ly, 'west')) {
        floor.rect(x, y0 + 2, RIM, TILE_H - 3, at(STONE.slabs, 2).base);
        floor.rect(dx < 0 ? x + RIM - 2 : x, y0 + 2, 2, TILE_H - 3, 'rgba(99, 230, 164, 0.5)');
        paintExitMark(floor, lx, ly, dx, 0);
        lights.push({
          x: dx < 0 ? 2 : east - 2,
          y: y0 + TILE_H / 2,
          reach: 30,
          colour: EXIT_LIGHT,
          strength: 0.7,
        });
      } else if (ly % 5 === 2) {
        const bowl = x + RIM / 2;
        paintBowl(floor, bowl, y0 + 12);
        torch(bowl, y0 + 12, ly, 62, y0 + 12);
      }
    }
  }

  const rows: Scenery['rows'] = [];
  for (let ly = 0; ly < height; ly++) {
    const strip: { painter: Painter | null } = { painter: null };
    const painter = (): Painter =>
      (strip.painter ??= new Painter(
        canvasWidth,
        STRIP_UP + TILE_H + STRIP_DOWN,
        -PAD_X,
        ly * TILE_H - STRIP_UP,
      ));
    // A low wall stands between two squares of floor. Where one of them is rock, the rock is the wall.
    const low = (lx: number, dx: number, dy: number): boolean =>
      derived ? open(lx, ly) && open(lx + dx, ly + dy) : seen(lx, ly) || seen(lx + dx, ly + dy);
    for (let lx = 0; lx < width; lx++) {
      const door = thinDoors.get(`${local(lx, ly)}:north`);
      if (door) paintNorthDoor(painter(), lx, ly, door.open, door.first, door.last);
      else if (northWall(lx, ly) && low(lx, 0, -1)) paintNorthWall(painter(), lx, ly);
    }
    for (let lx = 0; lx < width; lx++) {
      if (!column(lx, ly)) continue;
      paintColumn(painter(), lx, ly);
      // Some of the columns have a torch on the side that faces the viewer.
      if (inside(lx, ly + 1) && !blocked(lx, ly + 1) && hash(lx, ly, 71) % 100 < 34) {
        const x = lx * TILE_W + TILE_W / 2;
        const y = (ly + 1) * TILE_H - 10;
        paintSconce(painter(), x, y);
        torch(x, y, ly, 58, (ly + 1) * TILE_H + 5);
      }
    }
    for (let lx = 0; lx <= width; lx++) {
      const door = thinDoors.get(`${local(lx, ly)}:west`);
      if (door) paintWestDoor(painter(), lx, ly, door.open, door.first, door.last);
      else if (westWall(lx, ly) && low(lx, -1, 0)) paintWestWall(painter(), lx, ly);
    }
    const made = strip.painter;
    rows.push(made && { canvas: made.canvas, top: made.top });
  }

  // The light: a dim blue everywhere, and a warm pool around each flame. It's painted once, into the scenery.
  const light = new OffscreenCanvas(floor.canvas.width, floor.canvas.height);
  const lightContext = context2d(light);
  lightContext.fillStyle = AMBIENT;
  lightContext.fillRect(0, 0, light.width, light.height);
  lightContext.globalCompositeOperation = 'lighter';
  for (const { x, y, reach: far, colour, strength } of lights) {
    const [cx, cy] = [x - floor.left, y - floor.top];
    const glow = lightContext.createRadialGradient(cx, cy, 0, cx, cy, far);
    const rgb = colour.join(', ');
    glow.addColorStop(0, `rgba(${rgb}, ${strength})`);
    glow.addColorStop(0.45, `rgba(${rgb}, ${strength * 0.42})`);
    glow.addColorStop(1, `rgba(${rgb}, 0)`);
    lightContext.fillStyle = glow;
    lightContext.fillRect(cx - far, cy - far, far * 2, far * 2);
  }
  multiply(floor.canvas, light, 0, 0);
  for (const row of rows) if (row) multiply(row.canvas, light, 0, floor.top - row.top);

  return { floor: floor.canvas, left: floor.left, top: floor.top, rows, fires };
}
