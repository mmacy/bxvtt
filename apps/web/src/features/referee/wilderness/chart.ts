import type { Adventure, ChartView, Journey, Setting } from '@bxvtt/shared/bxapi';
import { HEX_DIRECTIONS, type HexChart, type ChartHex } from '@/hexmap';
import { addressOf, hexAt, towardSide } from '@/hexmap/geometry';

/** The setting supplies the geography. The party's chart supplies only what the party knows. */
export function refereeChart(
  setting: Setting,
  adventure: Adventure,
  journey: Journey,
  chart: ChartView,
): HexChart {
  const { region, towns } = setting;
  const size = { width: region.rows[0]?.length ?? 0, height: region.rows.length };
  const notes = journey.notes ?? [];
  const known = new Set(chart.hexes.map((hex) => hex.at));
  for (const note of notes) known.delete(note.reckoned);
  for (const note of notes) known.add(note.at);
  const places = new Map((region.places ?? []).map((place) => [place.at, place]));
  const settlements = new Map(towns.map((town) => [town.at, town]));
  const cells = new Map<string, ChartHex>();
  region.rows.forEach((row, y) => {
    Array.from(row).forEach((sign, x) => {
      const terrain = region.legend[sign];
      if (!terrain) return;
      const at = addressOf(x + 1, y + 1);
      const place = places.get(at);
      const town = settlements.get(at);
      cells.set(at, {
        at,
        terrain,
        faint: !known.has(at),
        routes: [],
        shore: [],
        name: place?.name ?? '',
        description: place?.description ?? '',
        town_name: town?.town.name ?? '',
        town_id: town?.id ?? null,
      });
    });
  });
  // A route joins adjacent centres. Each hex draws the half up to their shared side.
  for (const hex of cells.values()) {
    if (hex.terrain !== 'water')
      hex.shore = HEX_DIRECTIONS.filter((direction) => {
        const neighbour = hexAt(towardSide(hex.at, direction, 2), size);
        return neighbour !== null && cells.get(neighbour)?.terrain === 'water';
      });
  }
  for (const { kind, name, path } of region.routes ?? []) {
    path.forEach((at, i) => {
      const directions = HEX_DIRECTIONS.filter((direction) => {
        const next = hexAt(towardSide(at, direction, 2), size);
        return next === path[i - 1] || next === path[i + 1];
      });
      cells.get(at)?.routes.push({ kind, name, directions });
    });
  }
  const sites = adventure.dungeons.flatMap(({ id, name }) => {
    const site = adventure.placement?.dungeons[id];
    return site
      ? [
          {
            at: site.at,
            adventure: adventure.name,
            dungeon_id: id,
            name,
            hollow: !chart.sites?.some((knownSite) => knownSite.dungeon_id === id),
          },
        ]
      : [];
  });
  return {
    ...size,
    setting_id: setting.id,
    name: setting.name,
    hexes: [...cells.values()],
    sites,
    piles: (chart.piles ?? []).map((at) => notes.find((note) => note.pile && note.reckoned === at)?.at ?? at),
  };
}
