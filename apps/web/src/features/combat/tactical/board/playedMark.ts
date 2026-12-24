/** The mark on a member whose turn the game plays, who takes no orders this round. */
type Ctx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

// A ring with a bar across it, 9 pixels wide and high, as rows of pixels: `#` is the outline and `o` the ring and the bar.
const BARRED_RING = [
  '..#####..',
  '.#ooooo#.',
  '#o#####o#',
  '#o#####o#',
  '#ooooooo#',
  '#o#####o#',
  '#o#####o#',
  '.#ooooo#.',
  '..#####..',
];

/** Draws the barred ring, its top left corner at a point of the scene. */
export function drawPlayedMark(scene: Ctx, x: number, y: number): void {
  BARRED_RING.forEach((row, dy) => {
    [...row].forEach((cell, dx) => {
      if (cell === '.') return;
      scene.fillStyle = cell === '#' ? '#0e0c14' : '#f2b84b';
      scene.fillRect(x + dx, y + dy, 1, 1);
    });
  });
}
