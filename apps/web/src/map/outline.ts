/**
 * The outline of a set of cells, as an SVG path in world units (one unit a cell), for marking an area on the map.
 */
import { cellKey, type Cell } from './geometry';

/**
 * An SVG path that runs along every side of the cells that faces a cell outside the set: the area's outer edge and
 * the edge of any hole in it. Each side is its own segment, so draw it with a square line cap to close the corners.
 * An empty set gives an empty path.
 *
 * @param cells - The cells, as `[x, y]` pairs.
 */
export function outlinePath(cells: readonly Cell[]): string {
  const inside = new Set(cells.map(([x, y]) => cellKey(x, y)));
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const [x, y] of cells) {
    const key = cellKey(x, y);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!inside.has(cellKey(x, y - 1))) parts.push(`M${x} ${y}H${x + 1}`);
    if (!inside.has(cellKey(x + 1, y))) parts.push(`M${x + 1} ${y}V${y + 1}`);
    if (!inside.has(cellKey(x, y + 1))) parts.push(`M${x} ${y + 1}H${x + 1}`);
    if (!inside.has(cellKey(x - 1, y))) parts.push(`M${x} ${y}V${y + 1}`);
  }
  return parts.join('');
}
