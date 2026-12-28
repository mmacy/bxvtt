/**
 * A page to look at the hex map without a game. Pick a chart, a direction, day or night, and move the party. The address
 * takes `?chart=<name>` to open on one, and `&night`.
 */
import type { TravelView } from '@bxvtt/shared/bxapi';
import { useState } from 'react';
import { Button, Select } from '@/ui';
import { HexMap, type HexDirection } from '..';
import barrow from '../fixtures/travel-041.json';
import crossing from '../fixtures/travel-039.json';
import lost from '../fixtures/travel-098.json';
import found from '../fixtures/travel-103.json';
import kingsway from '../fixtures/travel-236.json';
import { allTerrains, largeMap, marsh } from './charts';

const CHARTS: Record<string, TravelView> = {
  barrow: barrow as TravelView,
  crossing: crossing as TravelView,
  lost: lost as TravelView,
  found: found as TravelView,
  kingsway: kingsway as TravelView,
  marsh: marsh(),
  terrains: allTerrains(),
  large: largeMap(),
};

/** A map's name in the list, such as `Kingsway`. */
function labelOf(key: string): string {
  return key === 'large' ? 'Large map' : `${key.charAt(0).toUpperCase()}${key.slice(1)}`;
}

export function Harness() {
  const query = new URLSearchParams(window.location.search);
  const [name, setName] = useState(query.get('chart') ?? 'barrow');
  const [night, setNight] = useState(query.has('night'));
  const [chosen, setChosen] = useState<HexDirection | null>(null);
  const [crossed, setCrossed] = useState<number | null>(null);
  const travel = CHARTS[name] ?? CHARTS.barrow;
  if (travel === undefined) return null;
  return (
    <div style={{ display: 'grid', gridTemplateRows: 'auto minmax(0, 1fr)', height: '100vh' }}>
      <div style={{ display: 'flex', gap: 8, padding: 8 }}>
        <Select
          aria-label="Map"
          value={name}
          onValueChange={(value) => {
            setName(value);
            setChosen(null);
          }}
          options={Object.keys(CHARTS).map((key) => ({ value: key, label: labelOf(key) }))}
        />
        <Button size="sm" onClick={() => setNight(!night)}>
          {night ? 'Night' : 'Day'}
        </Button>
        <Button size="sm" onClick={() => setCrossed(((crossed ?? travel.crossed_percent) + 25) % 125)}>
          Change progress
        </Button>
      </div>
      <HexMap
        chart={travel.chart}
        at={travel.at}
        crossedPercent={crossed ?? travel.crossed_percent}
        moves={travel.moves}
        chosen={chosen}
        onChoose={setChosen}
        daytime={!night}
        glides
      />
    </div>
  );
}
