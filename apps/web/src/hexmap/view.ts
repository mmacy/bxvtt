/**
 * What part of the sheet the screen shows. The camera's zoom is the width of a hex in CSS pixels, so these limits are
 * hex widths. The map takes `camera.ts` of the dungeon's map for the transforms, which know nothing of squares.
 */
import { clampToBounds, clampZoom, type Camera, type Viewport, type ZoomLimits } from '@/map/camera';
import { centreOf, hexBounds, RADIUS, APOTHEM, type Bounds, type SheetSize } from './geometry';
import { VELLUM } from './theme';

/** A map whose whole sheet would have narrower hexes opens on the party instead. */
export const SMALLEST_OPENING_HEX = 44;
/** The closest zoom. */
export const LARGEST_HEX = 220;

/** The strips of the map that something else covers, such as a card over its top, in CSS pixels. */
export interface MapInset {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** The size of a card in the top right corner of the map, with the space around it, in CSS pixels. */
export interface MapCover {
  width: number;
  height: number;
}

export const NOTHING_COVERED: MapInset = { top: 0, right: 0, bottom: 0, left: 0 };

/** The sheet: its hexes, and the border around them. */
export function sheetBounds(size: SheetSize): Bounds {
  const { minX, minY, maxX, maxY } = hexBounds(size);
  const border = VELLUM.border;
  return { minX: minX - border, minY: minY - border, maxX: maxX + border, maxY: maxY + border };
}

/** The part of the viewport that nothing covers, inside a margin. */
function room(viewport: Viewport, inset: MapInset, margin: number) {
  const left = inset.left + margin;
  const top = inset.top + margin;
  const width = Math.max(1, viewport.width - inset.right - margin - left);
  const height = Math.max(1, viewport.height - inset.bottom - margin - top);
  return { left, top, width, height };
}

/** A camera at a zoom with a point of the world in the middle of the free part of the viewport. */
function lookAt(point: { x: number; y: number }, zoom: number, viewport: Viewport, inset: MapInset): Camera {
  const { left, top, width, height } = room(viewport, inset, 0);
  return {
    zoom,
    x: point.x - (left + width / 2 - viewport.width / 2) / zoom,
    y: point.y - (top + height / 2 - viewport.height / 2) / zoom,
  };
}

/** The camera that shows the whole sheet, with a margin around it. */
export function fitSheet(
  size: SheetSize,
  viewport: Viewport,
  margin: number,
  inset = NOTHING_COVERED,
): Camera {
  const sheet = sheetBounds(size);
  const free = room(viewport, inset, margin);
  const across = sheet.maxX - sheet.minX;
  const down = sheet.maxY - sheet.minY;
  const zoom = Math.min(LARGEST_HEX, free.width / across, free.height / down);
  return lookAt(
    { x: (sheet.minX + sheet.maxX) / 2, y: (sheet.minY + sheet.maxY) / 2 },
    zoom,
    viewport,
    inset,
  );
}

/** From the whole sheet up to one large hex. */
export function zoomLimits(
  size: SheetSize,
  viewport: Viewport,
  margin: number,
  inset = NOTHING_COVERED,
): ZoomLimits {
  return { min: fitSheet(size, viewport, margin, inset).zoom, max: LARGEST_HEX };
}

/** The camera a map opens with: the whole sheet, or a large map's hexes at a readable size around the party. */
export function openingView(
  size: SheetSize,
  party: string,
  viewport: Viewport,
  margin: number,
  inset = NOTHING_COVERED,
): Camera {
  const whole = fitSheet(size, viewport, margin, inset);
  if (whole.zoom >= SMALLEST_OPENING_HEX) return whole;
  return keepOnSheet(lookAt(centreOf(party), SMALLEST_OPENING_HEX, viewport, inset), size, viewport);
}

/** The camera with a hex in the middle, at the zoom it has. */
export function centredOn(at: string, camera: Camera, viewport: Viewport, inset = NOTHING_COVERED): Camera {
  return lookAt(centreOf(at), camera.zoom, viewport, inset);
}

/** Keeps part of the sheet on screen however far a drag goes. */
export function keepOnSheet(camera: Camera, size: SheetSize, viewport: Viewport): Camera {
  return clampToBounds(camera, viewport, sheetBounds(size), Math.min(viewport.width, viewport.height) / 3);
}

/** The rectangle around a hex, and with `neighbours`, around the six hexes beside it too. */
export function around(at: string, neighbours: boolean): Bounds {
  const { x, y } = centreOf(at);
  const across = neighbours ? 2.5 * RADIUS : RADIUS;
  const down = neighbours ? 3 * APOTHEM : APOTHEM;
  return { minX: x - across, minY: y - down, maxX: x + across, maxY: y + down };
}

/**
 * The camera moved the least that brings a rectangle of the world onto the free part of the screen, or `null` when it's
 * all there already. A rectangle too large for the screen goes in its middle.
 */
export function bringIn(
  area: Bounds,
  camera: Camera,
  viewport: Viewport,
  inset = NOTHING_COVERED,
): Camera | null {
  const { left, top, width, height } = room(viewport, inset, 0);
  const shift = (from: number, to: number, start: number, length: number): number => {
    if (to - from > length) return (from + to) / 2 - (start + length / 2);
    if (from < start) return from - start;
    if (to > start + length) return to - (start + length);
    return 0;
  };
  const screenX = (x: number) => (x - camera.x) * camera.zoom + viewport.width / 2;
  const screenY = (y: number) => (y - camera.y) * camera.zoom + viewport.height / 2;
  const dx = shift(screenX(area.minX), screenX(area.maxX), left, width);
  const dy = shift(screenY(area.minY), screenY(area.maxY), top, height);
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return null;
  return { ...camera, x: camera.x + dx / camera.zoom, y: camera.y + dy / camera.zoom };
}

/**
 * The camera moved the least that takes a rectangle of the world out from under a card in the top right corner, or `null`
 * when the card doesn't cover it. It moves to the left of the card where there's room, or else below it.
 */
export function clearOf(area: Bounds, camera: Camera, viewport: Viewport, cover: MapCover): Camera | null {
  const screenX = (x: number) => (x - camera.x) * camera.zoom + viewport.width / 2;
  const screenY = (y: number) => (y - camera.y) * camera.zoom + viewport.height / 2;
  const across = screenX(area.maxX) - (viewport.width - cover.width);
  const down = cover.height - screenY(area.minY);
  if (across <= 0 || down <= 0) return null;
  const goesLeft = screenX(area.minX) - across >= 0;
  const goesDown = screenY(area.maxY) + down <= viewport.height;
  if (goesLeft && (across <= down || !goesDown)) return { ...camera, x: camera.x + across / camera.zoom };
  return goesDown ? { ...camera, y: camera.y - down / camera.zoom } : null;
}

export { clampZoom };
