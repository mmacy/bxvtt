import type { Adventure, Journey } from '@bxvtt/shared/bxapi';
import { expect, it } from 'vitest';
import marsh from '../../../../../server/test/fixtures/marsh.adventure.json';
import { travelView } from '@/app/testing/views';
import { refereeChart } from './chart';

it('shows the whole country even when the party records a place on the wrong hex', () => {
  const adventure = marsh.payload as unknown as Adventure;
  const setting = adventure.setting;
  if (!setting) throw new Error('The marsh needs a map.');
  const { chart } = travelView('0403');
  chart.hexes.push({
    at: '0403',
    terrain: 'clear',
    name: 'The Heron Stone',
    description: '',
    routes: [],
    shore: [],
    town_id: null,
    town_name: '',
  });
  chart.sites.push({ at: '0404', adventure: adventure.name, dungeon_id: 'hall', name: 'Another hall' });
  const journey: Journey = {
    setting: setting.id,
    at: '0101',
    reckoned: '0403',
    notes: [{ at: '0101', reckoned: '0403', pile: false, sites: {} }],
    crossed: 0,
    days_marched: 1,
    forages: 0,
    overmarched: false,
  };
  const actual = refereeChart(setting, adventure, journey, chart);
  expect(actual.hexes).toHaveLength(49);
  expect(actual.hexes.filter((hex) => !hex.faint).map((hex) => hex.at)).toEqual(['0101']);
  expect(actual.hexes.filter((hex) => hex.name).map((hex) => hex.at)).toEqual(['0101']);
  expect(actual.hexes.find((hex) => hex.at === '0403')).toMatchObject({
    terrain: 'swamp',
    name: '',
    faint: true,
  });
  expect(actual.hexes.find((hex) => hex.at === '0405')?.routes).toEqual([
    { name: 'The Dike', kind: 'road', directions: ['north', 'south'] },
  ]);
  expect(actual.hexes.find((hex) => hex.at === '0407')?.town_name).toBe('Rushford');
  expect(actual.sites.map((site) => [site.name, site.hollow])).toEqual([
    ['The Long Hall', false],
    ['The Sunken Vault', true],
    ['The Crypt of Names', true],
  ]);
});
