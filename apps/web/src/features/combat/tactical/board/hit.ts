/** What is under a point of the canvas: the figure and the square. */
import { feetOf, type Camera, type FieldBox } from './camera';
import { TILE_H, TILE_W } from './metrics';
import type { BoardHit, Point, Square } from './types';

/** What the board needs of a figure to find its box. `pos` is where it stands now, which moves in a walk. */
export interface Boxed {
  id: string;
  pos: Point;
  size: number;
  offset: Point;
  sprite: { figure: { width: number; height: number }; top: number };
}

export interface TokenBox {
  x: number;
  y: number;
  w: number;
  h: number;
  /** The top of the figure's head. */
  head: number;
  feetX: number;
  feetY: number;
}

/** The box a figure fills, in units of the art. */
export function tokenBox(token: Boxed, origin: Square): TokenBox {
  const [fx, fy] = feetOf(token.pos, origin);
  const { figure, top } = token.sprite;
  const w = figure.width * token.size;
  const h = figure.height * token.size;
  const x = fx - w / 2 + token.offset[0];
  // The outline's last row hangs just below the feet.
  const y = fy - h + token.size + token.offset[1];
  return { x, y, w, h, head: y + top * token.size, feetX: fx, feetY: fy };
}

/**
 * Return what's under a point of the canvas. `square` is the battlefield's square there, or null off the
 * battlefield. `cell` is the square the grid would have there either way, which is how a click just past an exit is
 * told from a click on nothing. `tokenId` is the figure the point is on: where several overlap, the one nearest the
 * viewer.
 */
export function hitTest(point: Point, camera: Camera, field: FieldBox, tokens: Iterable<Boxed>): BoardHit {
  const wx = (point[0] - camera.x) / camera.scale;
  const wy = (point[1] - camera.y) / camera.scale;
  let tokenId: string | null = null;
  let nearest = Infinity;
  for (const token of tokens) {
    const box = tokenBox(token, field.origin);
    if (wx < box.x || wx > box.x + box.w || wy < box.head || wy > box.feetY + 3) continue;
    // The figure nearest the viewer is the one the pointer is on.
    const depth = -token.pos[1] * 1000 + Math.abs(wx - (box.x + box.w / 2));
    if (depth < nearest) {
      nearest = depth;
      tokenId = token.id;
    }
  }
  const [ox, oy] = field.origin;
  const x = Math.floor(wx / TILE_W);
  const y = Math.floor(wy / TILE_H);
  const inside = x >= 0 && y >= 0 && x < field.width && y < field.height;
  return { square: inside ? [x + ox, y + oy] : null, cell: [x + ox, y + oy], exitEdge: null, tokenId, point };
}
