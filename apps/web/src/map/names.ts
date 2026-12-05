/**
 * Whether an area's name fits inside the area's own cells, for a map that names every area in place, such as the
 * level map beside a rolled dungeon's stocking. A name either fits whole, on one line, inside its room at a readable
 * size, or it isn't drawn. Nothing moves, shrinks, or abbreviates a room or a name to make it fit.
 */
import { DEFAULT_ZOOM_LIMITS, fitBounds, type Camera, type Viewport } from './camera';
import { cellKey, type Point } from './geometry';
import type { Bounds, LevelMap, MapArea } from './model';
import type { Scene } from './scene';

/** The room a name keeps clear on either side, in CSS pixels, as the label layout pads every label. */
export const NAME_PADDING = 6;
/** The line height of a name, as a multiple of its size. */
export const NAME_LINE = 1.12;
/**
 * The margin the level view leaves around a level when it fits it to its frame, in CSS pixels (`--space-4`). It is
 * narrower than the play map's, so the rooms, and the names inside them, draw as large as the frame allows.
 */
export const FIT_PADDING = 16;
/** The closest zoom the level view fits a level at, in CSS pixels per cell, as on the play map. */
export const FIT_MAX_ZOOM = 48;
/** The farthest zoom the map allows, in CSS pixels per cell, from the renderer's default limits. */
const FIT_MIN_ZOOM = DEFAULT_ZOOM_LIMITS.min;

/**
 * The camera that fits a level to a frame, as the level view places it on open.
 *
 * @param bounds - The level's bounds.
 * @param viewport - The frame's size in CSS pixels.
 */
export function fitLevel(bounds: Bounds, viewport: Viewport): Camera {
  return fitBounds(bounds, viewport, FIT_PADDING, { min: FIT_MIN_ZOOM, max: FIT_MAX_ZOOM });
}

/** Measures a name's width in CSS pixels at a size in CSS pixels. */
export type MeasureName = (text: string, px: number) => number;

/**
 * Whether a rectangle in world units (cells), centred on `centre`, lies wholly on cells of the set.
 *
 * @param cells - The area's cells, as `cellKey` strings.
 * @param centre - The rectangle's centre.
 * @param width - The rectangle's width in cells.
 * @param height - The rectangle's height in cells.
 */
export function rectInsideCells(
  cells: ReadonlySet<string>,
  centre: Point,
  width: number,
  height: number,
): boolean {
  const x0 = centre.x - width / 2;
  const y0 = centre.y - height / 2;
  const x1 = centre.x + width / 2;
  const y1 = centre.y + height / 2;
  // A rectangle that only touches a cell's edge doesn't need that cell.
  const eps = 1e-6;
  for (let y = Math.floor(y0 + eps); y < y1 - eps; y++) {
    for (let x = Math.floor(x0 + eps); x < x1 - eps; x++) {
      if (!cells.has(cellKey(x, y))) return false;
    }
  }
  return true;
}

/** The points an area's name may be centred on, best first: its label spots, then its anchor. */
export function nameCentres(scene: Scene, area: MapArea): Point[] {
  const spots = scene.labelSpots.get(area.id) ?? [];
  return [...spots.map((spot) => ({ x: spot.x, y: spot.y })), area.anchor];
}

const cellSets = new WeakMap<MapArea, Set<string>>();

/** An area's cells as a set of `cellKey` strings, built once per area. */
export function areaCellSet(area: MapArea): Set<string> {
  let set = cellSets.get(area);
  if (!set) {
    set = new Set(area.cells.map(([x, y]) => cellKey(x, y)));
    cellSets.set(area, set);
  }
  return set;
}

/**
 * Where an area's name fits inside the area at a zoom, or `null` when it doesn't fit whole on one line.
 *
 * @param area - The area.
 * @param centres - The points to try, best first, from `nameCentres`.
 * @param textWidth - The name's width in CSS pixels at the size it would be drawn.
 * @param px - That size in CSS pixels.
 * @param zoom - CSS pixels per cell.
 */
export function nameSpotInside(
  area: MapArea,
  centres: readonly Point[],
  textWidth: number,
  px: number,
  zoom: number,
): Point | null {
  const width = (textWidth + NAME_PADDING) / zoom;
  const height = (px * NAME_LINE) / zoom;
  const cells = areaCellSet(area);
  return centres.find((centre) => rectInsideCells(cells, centre, width, height)) ?? null;
}

/**
 * The smallest zoom at which every area's name fits inside its area at `px`, capped at the closest zoom the renderer
 * fits a level at. An area whose name doesn't fit even there doesn't raise the zoom past the cap.
 *
 * @param scene - The level's scene, for its label spots.
 * @param measure - Measures a name in CSS pixels.
 * @param px - The smallest size a name may be drawn at, in CSS pixels.
 */
export function zoomForNames(scene: Scene, measure: MeasureName, px: number): number {
  const areas = scene.map.areas.filter((area) => area.name !== '');
  const fitsAll = (zoom: number) =>
    areas.every(
      (area) => nameSpotInside(area, nameCentres(scene, area), measure(area.name, px), px, zoom) !== null,
    );
  if (fitsAll(1)) return 1;
  if (!fitsAll(FIT_MAX_ZOOM)) return FIT_MAX_ZOOM;
  let low = 1;
  let high = FIT_MAX_ZOOM;
  while (high - low > 0.05) {
    const mid = (low + high) / 2;
    if (fitsAll(mid)) high = mid;
    else low = mid;
  }
  return high;
}

/**
 * The height, in CSS pixels, a frame of `width` CSS pixels needs so that the view's fit of the level (`fitLevel`) reaches
 * `zoom`. When the frame's width limits the fit first, a taller frame can't help, and this is the height at which
 * the width starts to limit it.
 *
 * @param map - The level.
 * @param width - The frame's width in CSS pixels.
 * @param zoom - The zoom to reach, from `zoomForNames`.
 */
export function heightForZoom(map: Pick<LevelMap, 'bounds'>, width: number, zoom: number): number {
  const cellsWide = Math.max(1, map.bounds.maxX - map.bounds.minX);
  const cellsTall = Math.max(1, map.bounds.maxY - map.bounds.minY);
  const widthZoom = Math.max(1, width - FIT_PADDING * 2) / cellsWide;
  const reach = Math.min(zoom, widthZoom, FIT_MAX_ZOOM);
  const height = Math.ceil(cellsTall * reach + FIT_PADDING * 2);
  // The view's own fit decides the zoom: check the height against it.
  return fitLevel(map.bounds, { width, height }).zoom + 1e-6 >= reach ? height : height + 1;
}
