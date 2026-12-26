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
  /** The height at the bottom edge that something covers for a while, such as an open battle sheet. Defaults to 0. */
  coveredBottom?: number;
}

/** The part of the canvas that nothing covers, where the camera fits what it shows. */
function clearView({ width, height, covered = 0 }: Viewport): { width: number; height: number } {
  return { width: Math.max(1, width - covered), height };
}

/** The part of the canvas that nothing covers now, where the close view shows a square. */
function openView(viewport: Viewport): { width: number; height: number } {
  const { width, height } = clearView(viewport);
  return { width, height: Math.max(1, height - (viewport.coveredBottom ?? 0)) };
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

/** The scale at which the whole battlefield fits the clear part of the canvas. */
export function fitScale(field: FieldBox, viewport: Viewport): number {
  const view = clearView(viewport);
  const world = worldSize(field);
  return Math.max(MIN_SCALE, Math.min(FIT_SCALE, view.width / world.width, view.height / world.height));
}

/** The camera that shows the whole battlefield, centred in the clear part of the canvas. */
export function fitCamera(field: FieldBox, viewport: Viewport): Camera {
  const view = clearView(viewport);
  const world = worldSize(field);
  const scale = fitScale(field, viewport);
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

/** The point on the floor where a figure on a square stands, in units of the art. */
export function feetOf(square: Point, origin: Square): Point {
  return [(square[0] - origin[0] + 0.5) * TILE_W, (square[1] - origin[1]) * TILE_H + FEET];
}

/** Where the view may stand along one axis, as offsets of the world, and whether the battlefield is longer than it. */
function reachOf(
  { scale, room }: { scale: number; room: number },
  [start, end]: Span,
): { lowest: number; highest: number; longer: boolean } {
  const [atStart, atEnd] = [-start * scale, room - end * scale];
  return { lowest: Math.min(atStart, atEnd), highest: Math.max(atStart, atEnd), longer: atEnd < atStart };
}

/** A stretch of the world along one axis, in units of the art. */
type Span = readonly [number, number];

const clamp = (value: number, lowest: number, highest: number): number =>
  Math.max(lowest, Math.min(highest, value));

/** The stretches that a square covers, and the stretches of the whole scene. */
function spansOf(field: FieldBox, [x, y]: Square): { square: [Span, Span]; scene: [Span, Span] } {
  const [ox, oy] = field.origin;
  const [left, top] = [(x - ox) * TILE_W, (y - oy) * TILE_H];
  return {
    square: [
      [left, left + TILE_W],
      [top, top + TILE_H],
    ],
    scene: [
      [-REACH.left, field.width * TILE_W + REACH.right],
      [-REACH.top, field.height * TILE_H + REACH.bottom],
    ],
  };
}

/** A part of a pixel that rounding can leave, which is no reason to move the view. */
const SLACK = 0.01;

/**
 * The camera moved by the smallest distance that puts a square at least `margin` squares inside every edge of the clear
 * part of the canvas, or the same camera when the square is already there. The scale stays.
 *
 * The margin is at most a third of the clear part's shorter side. Along an axis where the battlefield is longer than the
 * view, the view stops at the battlefield's edge. Along one where all of it fits, the view shows all of it. A square past
 * the edge, such as the one beyond an exit, counts as part of the battlefield.
 */
export function showCamera(
  camera: Camera,
  field: FieldBox,
  viewport: Viewport,
  square: Square,
  margin: number,
): Camera {
  const { scale } = camera;
  const view = openView(viewport);
  const most = Math.min(view.width / TILE_W, view.height / TILE_H) / scale / 3;
  const inset = Math.min(margin, most) * TILE_W;
  const spans = spansOf(field, square);
  const along = (at: number, room: number, axis: 0 | 1): number => {
    const [near, far] = spans.square[axis];
    const [start, end] = spans.scene[axis];
    const { lowest, highest, longer } = reachOf({ scale, room }, [Math.min(start, near), Math.max(end, far)]);
    if (!longer) return clamp(at, lowest, highest);
    const [low, high] = [(near - inset) * scale + at, (far + inset) * scale + at];
    if (low >= -SLACK && high <= room + SLACK) return at;
    return clamp(low < 0 ? at - low : at + room - high, lowest, highest);
  };
  const [x, y] = [along(camera.x, view.width, 0), along(camera.y, view.height, 1)];
  return Math.abs(x - camera.x) < SLACK && Math.abs(y - camera.y) < SLACK ? camera : { scale, x, y };
}

/** Whether a square shows whole beside what covers the right edge of the canvas. What covers its bottom doesn't count. */
export function showsSquare(camera: Camera, field: FieldBox, viewport: Viewport, square: Square): boolean {
  const { width, height } = clearView(viewport);
  const [x, y] = squareCentre(camera, field, square);
  const half = (TILE_W / 2) * camera.scale - SLACK;
  return x >= half && y >= half && x <= width - half && y <= height - half;
}

/**
 * The camera at `scale` with a square in the middle of the clear part of the canvas. With `within`, the view stops at the
 * battlefield's edge, and along an axis where all of the battlefield fits, the battlefield is in the middle instead.
 */
export function centreCamera(
  field: FieldBox,
  viewport: Viewport,
  square: Square,
  scale: number,
  { within = false }: { within?: boolean } = {},
): Camera {
  const view = openView(viewport);
  const spans = spansOf(field, square);
  const along = (room: number, axis: 0 | 1): number => {
    const [near, far] = spans.square[axis];
    const middle = room / 2 - ((near + far) / 2) * scale;
    if (!within) return middle;
    const { lowest, highest, longer } = reachOf({ scale, room }, spans.scene[axis]);
    return longer ? clamp(middle, lowest, highest) : (lowest + highest) / 2;
  };
  return { scale, x: along(view.width, 0), y: along(view.height, 1) };
}

/** The camera a part `t` of the way from one to another, which keeps the middle of the view on a straight line. */
export function betweenCameras(from: Camera, to: Camera, t: number, { width, height }: Viewport): Camera {
  const scale = from.scale * (to.scale / from.scale) ** t;
  const middle = (camera: Camera): Point => [
    (width / 2 - camera.x) / camera.scale,
    (height / 2 - camera.y) / camera.scale,
  ];
  const [a, b] = [middle(from), middle(to)];
  return {
    scale,
    x: width / 2 - (a[0] + (b[0] - a[0]) * t) * scale,
    y: height / 2 - (a[1] + (b[1] - a[1]) * t) * scale,
  };
}

/** The point of the canvas over the middle of a square. */
export function squareCentre(camera: Camera, field: FieldBox, square: Square): Point {
  const [ox, oy] = field.origin;
  return [
    (square[0] - ox + 0.5) * TILE_W * camera.scale + camera.x,
    (square[1] - oy + 0.5) * TILE_H * camera.scale + camera.y,
  ];
}
