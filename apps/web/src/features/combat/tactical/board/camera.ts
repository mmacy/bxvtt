/**
 * The camera: where the board looks, and how it moves. Everything here is arithmetic on numbers, so the board's
 * canvas code and its tests share it. A camera maps a point of the art (the world) to a point of the canvas as
 * `screen = world * scale + [x, y]`.
 */
import { FEET, FIT_SCALE, MAX_SCALE, MIN_SCALE, REACH, TILE_H, TILE_W } from './metrics';
import type { Point, Square } from './types';

export interface Camera {
  scale: number;
  x: number;
  y: number;
}

/** The size of the canvas in CSS pixels. */
export interface Viewport {
  width: number;
  height: number;
  /** The width at the right edge that something covers, such as the view controls on a phone. Defaults to 0. */
  covered?: number;
}

/** The part of the canvas that nothing covers, where the camera fits what it shows. */
function clearView({ width, height, covered = 0 }: Viewport): { width: number; height: number } {
  return { width: Math.max(1, width - covered), height };
}

/** The part of a field that the camera needs. */
export interface FieldBox {
  width: number;
  height: number;
  origin: Square;
}

/** The size of the whole scene, scenery included, in units of the art. */
export function worldSize(field: Pick<FieldBox, 'width' | 'height'>): { width: number; height: number } {
  return {
    width: field.width * TILE_W + REACH.left + REACH.right,
    height: field.height * TILE_H + REACH.top + REACH.bottom,
  };
}

/** The camera that shows the whole battlefield, centred in the clear part of the canvas. */
export function fitCamera(field: FieldBox, viewport: Viewport): Camera {
  const view = clearView(viewport);
  const world = worldSize(field);
  const scale = Math.max(
    MIN_SCALE,
    Math.min(FIT_SCALE, view.width / world.width, view.height / world.height),
  );
  return {
    scale,
    x: (view.width - world.width * scale) / 2 + REACH.left * scale,
    y: (view.height - world.height * scale) / 2 + REACH.top * scale,
  };
}

/**
 * The camera that shows a group of squares with room around them, no nearer than `maxScale` and no farther than the
 * whole battlefield.
 */
export function frameCamera(
  field: FieldBox,
  viewport: Viewport,
  squares: readonly Square[],
  maxScale = 3,
): Camera {
  const view = clearView(viewport);
  const [ox, oy] = field.origin;
  const xs = squares.map(([x]) => x - ox);
  const ys = squares.map(([, y]) => y - oy);
  const pad = 2.5;
  const left = (Math.min(...xs) - pad) * TILE_W;
  const right = (Math.max(...xs) + 1 + pad) * TILE_W;
  const top = (Math.min(...ys) - pad) * TILE_H - 12;
  const bottom = (Math.max(...ys) + 1 + pad) * TILE_H;
  const world = worldSize(field);
  const whole = Math.min(FIT_SCALE, view.width / world.width, view.height / world.height);
  const scale = Math.max(
    MIN_SCALE,
    whole,
    Math.min(maxScale, view.width / (right - left), view.height / (bottom - top)),
  );
  return {
    scale,
    x: view.width / 2 - ((left + right) / 2) * scale,
    y: view.height / 2 - ((top + bottom) / 2) * scale,
  };
}

/** The camera after a zoom by `factor` that keeps the point `centre` of the canvas where it is. */
export function zoomCamera(camera: Camera, factor: number, centre: Point): Camera {
  const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, camera.scale * factor));
  const applied = scale / camera.scale;
  return {
    scale,
    x: centre[0] - (centre[0] - camera.x) * applied,
    y: centre[1] - (centre[1] - camera.y) * applied,
  };
}

/** Whether every one of the squares is in view, at least `margin` squares from the edge. */
export function seesSquares(
  camera: Camera,
  field: FieldBox,
  view: Viewport,
  squares: readonly Square[],
  margin = 1,
): boolean {
  const [ox, oy] = field.origin;
  const { scale, x: camX, y: camY } = camera;
  return squares.every(([x, y]) => {
    const left = (x - ox - margin) * TILE_W * scale + camX;
    const right = (x - ox + 1 + margin) * TILE_W * scale + camX;
    const top = (y - oy - margin) * TILE_H * scale + camY;
    const bottom = (y - oy + 1 + margin) * TILE_H * scale + camY;
    return left >= 0 && top >= 0 && right <= view.width && bottom <= view.height;
  });
}

/** The point on the floor where a figure on a square stands, in units of the art. */
export function feetOf(square: Point, origin: Square): Point {
  return [(square[0] - origin[0] + 0.5) * TILE_W, (square[1] - origin[1]) * TILE_H + FEET];
}

/**
 * The camera moved to bring a square into the middle of the view when it's near the edge or off it, or the same
 * camera when it's well in view.
 */
export function revealCamera(camera: Camera, field: FieldBox, view: Viewport, square: Square): Camera {
  const [x, y] = feetOf(square, field.origin);
  const sx = x * camera.scale + camera.x;
  const sy = y * camera.scale + camera.y;
  const margin = Math.min(60, Math.min(view.width, view.height) * 0.15);
  if (sx > margin && sy > margin && sx < view.width - margin && sy < view.height - margin) return camera;
  return { ...camera, x: camera.x + view.width / 2 - sx, y: camera.y + view.height / 2 - sy };
}

/** The point of the canvas over the middle of a square. */
export function squareCentre(camera: Camera, field: FieldBox, square: Square): Point {
  const [ox, oy] = field.origin;
  return [
    (square[0] - ox + 0.5) * TILE_W * camera.scale + camera.x,
    (square[1] - oy + 0.5) * TILE_H * camera.scale + camera.y,
  ];
}
