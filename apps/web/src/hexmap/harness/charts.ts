/** Charts that no answer of bxapi's in the fixtures has: every terrain and mark at once, and a large country. */
import type { HexDirection, HexView, Terrain, TravelView } from '@bxvtt/shared/bxapi';
import { addressOf, addressesOf } from '../geometry';

const TERRAINS: readonly Terrain[] = [
  'clear',
  'grassland',
  'settled',
  'city',
  'forest',
  'hills',
  'barren',
  'desert',
  'jungle',
  'swamp',
  'mountains',
  'water',
];

function hex(at: string, terrain: Terrain, more: Partial<HexView> = {}): HexView {
  return { at, terrain, routes: [], shore: [], name: '', description: '', town_name: '', ...more };
}

function travelOn(width: number, height: number, at: string, hexes: HexView[]): TravelView {
  return {
    chart: { setting_id: `harness-${width}`, name: 'The Reach', width, height, hexes, sites: [], piles: [] },
    at,
    crossed_percent: 0,
    landmarks: [],
    entrances: [],
    set_out_rejections: [],
    enter_town_rejections: [],
    leave_dungeon_rejections: [],
    rest_rejections: [],
    day: {
      marched_rounds: 0,
      rounds_left: 2880,
      forced_rounds_left: 4320,
      can_force: true,
      days_since_rest: 0,
      rest_owed: false,
    },
    moves: [],
  };
}

/** One hex of each terrain, with a road, a trail, a river, a shore, a pile, and two entrances on one hex. */
export function allTerrains(): TravelView {
  const north: HexDirection[] = ['north', 'southeast'];
  const hexes = TERRAINS.map((terrain, i) => hex(addressOf((i % 6) + 1, Math.floor(i / 6) * 2 + 1), terrain));
  const travel = travelOn(6, 4, '0302', [
    ...hexes,
    hex('0302', 'clear', { routes: [{ kind: 'road', name: 'Old Road', directions: ['north', 'south'] }] }),
    hex('0402', 'grassland', {
      routes: [{ kind: 'river', name: 'Ash', directions: north }],
      shore: ['northeast'],
    }),
    hex('0502', 'forest', { routes: [{ kind: 'trail', name: '', directions: north }], name: 'Crow Tor' }),
    hex('0202', 'settled', { town_name: 'Millford' }),
  ]);
  travel.chart.piles = ['0502', '0104'];
  travel.chart.sites = [
    { adventure: 'a', dungeon_id: 'one', name: 'The Barrow', at: '0502' },
    { adventure: 'a', dungeon_id: 'two', name: 'The Well', at: '0502' },
    { adventure: 'a', dungeon_id: 'three', name: 'The Tomb', at: '0604' },
  ];
  return travel;
}

/** The Grey Marsh of the test adventure: a town whose hex has an entrance with a long name, and a swamp under it. */
export function marsh(): TravelView {
  const dike = (...directions: HexDirection[]) => [{ kind: 'road' as const, name: 'The Dike', directions }];
  const travel = travelOn(7, 7, '0405', [
    hex('0404', 'clear', { town_name: 'Alder', routes: dike('south') }),
    hex('0405', 'swamp', { routes: dike('north', 'south') }),
    hex('0101', 'swamp', { name: 'The Heron Stone' }),
  ]);
  travel.chart.name = 'The Grey Marsh';
  travel.chart.sites = [{ adventure: 'marsh', dungeon_id: 'hall', name: 'The Long Hall', at: '0404' }];
  return travel;
}

/** A map of 30 by 20 hexes, every one known. */
export function largeMap(): TravelView {
  const size = { width: 30, height: 20 };
  const hexes = addressesOf(size).map((at, i) => hex(at, TERRAINS[(i * 7) % TERRAINS.length] ?? 'clear'));
  return travelOn(size.width, size.height, '2212', hexes);
}
