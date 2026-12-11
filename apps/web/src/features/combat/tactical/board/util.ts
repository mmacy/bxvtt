import type { Point, Square } from './types';

/** The item at an index of a list that is known to have it. */
export function at<T>(list: readonly T[], index: number): T {
  const item = list[index];
  if (item === undefined) throw new RangeError(`No item at index ${index} of ${list.length}.`);
  return item;
}

/** The 2D context of a canvas. */
export function context2d(canvas: OffscreenCanvas): OffscreenCanvasRenderingContext2D {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The browser gave no 2D drawing context.');
  return context;
}

export const squareKey = (x: number, y: number): string => `${x},${y}`;

export function keyOfSquare(square: Square): string {
  return squareKey(square[0], square[1]);
}

/** The square a key such as `"4,7"` names. */
export function squareOfKey(key: string): Square {
  const [x = 0, y = 0] = key.split(',').map(Number);
  return [x, y];
}

/** Split an edge key such as `"4,7:north"` into its square and its side. */
export function parseEdge(edge: string): { square: Square; side: string } {
  const [cell = '', side = ''] = edge.split(':');
  return { square: squareOfKey(cell), side };
}

export function samePoint(a: Point | Square | null, b: Point | Square | null): boolean {
  return a === b || (a !== null && b !== null && a[0] === b[0] && a[1] === b[1]);
}
