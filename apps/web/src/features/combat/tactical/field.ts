/**
 * Describes the battlefield for the board, from the party's view of it or from the referee's. Ported from
 * bxarena's `boardField`.
 */
import type { TacticalBattle, TacticalView, Terrain, TravelView } from '@bxvtt/shared/bxapi';
import { chromeColors, coinColors, eventColors, playerColorHex } from '@/ui/tokens';
import type { BoardDoor, BoardField, Square } from './board';

const groundColours: Record<Terrain, string> = {
  clear: chromeColors.accent,
  grassland: playerColorHex('weld'),
  settled: coinColors.ep,
  city: chromeColors.textMuted,
  forest: playerColorHex('malachite'),
  hills: coinColors.cp,
  barren: chromeColors.textMuted,
  desert: eventColors.gold,
  jungle: eventColors.heal,
  swamp: playerColorHex('verdigris'),
  mountains: playerColorHex('slate'),
  water: playerColorHex('cerulean'),
};

export function fieldGround(travel: TravelView | null | undefined): BoardField['ground'] {
  const terrain = travel?.chart.hexes.find((hex) => hex.at === travel.at)?.terrain ?? 'clear';
  return { base: groundColours[terrain], reeds: terrain === 'swamp' ? playerColorHex('weld') : undefined };
}

/**
 * The key of the edge on one side of a square, written as the board and bxapi write it: always the north or west
 * side of a square, so the east side of a square is the west side of the next one.
 */
export function edgeKey(x: number, y: number, side: string): string {
  if (side === 'east') return `${x + 1},${y}:west`;
  if (side === 'south') return `${x},${y + 1}:north`;
  return `${x},${y}:${side}`;
}

/**
 * The battlefield for the board.
 *
 * A battlefield that the session built from the dungeon map has no size in the party's view, so the board shows the
 * rectangle around the squares the party has seen. The referee's view has the whole of it, and shows it all with
 * `seen: null`. A referee with the lens off gets what the players get.
 *
 * @param view - `encounter.tactical` from the player view.
 * @param grid - The referee's `battle.grid`, for a referee with the lens on.
 */
export function boardField(view: TacticalView, grid?: TacticalBattle | null): BoardField {
  if (grid) {
    const record =
      (open: boolean) =>
      (door: { square_edges: readonly string[] }): BoardDoor => ({ edges: door.square_edges, open });
    const field = grid.field;
    const doors: BoardDoor[] = field
      ? [
          ...field.closed_doors.map(record(false)),
          ...field.door_exits.map(record(false)),
          ...field.open_doors.map(record(true)),
          ...field.exits.filter((exit) => exit.door_ref).map(record(true)),
        ]
      : [];
    const { width, height, origin, blocked, walls, exits } = grid.battlefield;
    // A referee with the lens on sees the whole battlefield. The squares the party hasn't seen are drawn darker.
    const seenKeys = view.seen ? new Set(view.seen.map(([x, y]) => `${x},${y}`)) : null;
    const shut = new Set(blocked.map(([x, y]) => `${x},${y}`));
    const unseen: Square[] = [];
    if (seenKeys) {
      for (let y = origin[1]; y < origin[1] + height; y++)
        for (let x = origin[0]; x < origin[0] + width; x++)
          if (!seenKeys.has(`${x},${y}`) && !shut.has(`${x},${y}`)) unseen.push([x, y]);
    }
    return {
      width,
      height,
      origin,
      blocked,
      walls,
      exits,
      seen: null,
      unseen,
      doors,
      derived: Boolean(field),
    };
  }
  const { blocked, walls, exits } = view;
  if (view.width != null && view.height != null) {
    return {
      width: view.width,
      height: view.height,
      origin: view.origin ?? [0, 0],
      blocked,
      walls,
      exits,
      seen: view.seen ?? null,
    };
  }
  // The party always sees the squares its members stand on, so the rectangle is never empty. A view with nothing
  // seen at all, which bxapi doesn't send, falls back to the combatants.
  const seen: Square[] = view.seen?.length ? view.seen : view.combatants.map((c) => c.square);
  const xs = seen.map(([x]) => x);
  const ys = seen.map(([, y]) => y);
  const origin: Square = seen.length === 0 ? [0, 0] : [Math.min(...xs), Math.min(...ys)];
  const doors: BoardDoor[] = view.doors.map((door) => ({
    edges: [...new Set(door.squares.map(([x, y], index) => edgeKey(x, y, door.sides[index] ?? 'north')))],
    open: door.open,
  }));
  return {
    width: seen.length === 0 ? 1 : Math.max(...xs) - origin[0] + 1,
    height: seen.length === 0 ? 1 : Math.max(...ys) - origin[1] + 1,
    origin,
    blocked,
    walls,
    exits,
    seen,
    doors,
    derived: true,
  };
}
