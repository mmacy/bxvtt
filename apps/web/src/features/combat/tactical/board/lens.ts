/**
 * What a referee's lens adds to the board: the squares the party hasn't seen, drawn darker so the party's own view
 * stays readable, and the mark on a creature the party can't see. Both draw only what the screen passes in, and the
 * screen passes them only to a referee with the lens on.
 */
import { TILE_H, TILE_W } from './metrics';
import type { Square } from './types';

type Ctx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

/** Darkens each square of the set, which are squares of the battlefield that the party hasn't seen. */
export function drawUnseenShade(scene: Ctx, origin: Square, unseen: readonly Square[]): void {
  if (unseen.length === 0) return;
  scene.fillStyle = 'rgba(4, 3, 9, 0.5)';
  for (const [x, y] of unseen) {
    scene.fillRect((x - origin[0]) * TILE_W, (y - origin[1]) * TILE_H, TILE_W, TILE_H);
  }
}

// An eye 9 pixels wide as rows of pixels: `#` is the outline and `o` the white.
const EYE = ['..#####..', '.#ooooo#.', '#oo###oo#', '.#ooooo#.', '..#####..'];

/** Draws an eye with a slash through it, its top left corner at a point of the scene. */
export function drawUnseenMark(scene: Ctx, x: number, y: number): void {
  EYE.forEach((row, dy) => {
    [...row].forEach((cell, dx) => {
      if (cell === '.') return;
      scene.fillStyle = cell === '#' ? '#0e0c14' : '#e8e2d2';
      scene.fillRect(x + dx, y + 1 + dy, 1, 1);
    });
  });
  // The slash runs from the upper right corner to the lower left, in a dark edge and a red line.
  for (let step = 0; step < 7; step++) {
    const dx = 8 - Math.round((step * 8) / 6);
    scene.fillStyle = '#0e0c14';
    scene.fillRect(x + dx - 1, y + step, 3, 1);
  }
  for (let step = 0; step < 7; step++) {
    const dx = 8 - Math.round((step * 8) / 6);
    scene.fillStyle = '#ff6b61';
    scene.fillRect(x + dx, y + step, 1, 1);
  }
}
