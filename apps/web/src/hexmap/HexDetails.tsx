/** What the map has for one hex, in the popover that **Inspect** opens. Each part shows only when the chart has it. */
import type { ReactNode } from 'react';
import { Badge, Prose } from '@/ui';
import styles from './HexMap.module.css';
import { estimateText, hexDirectionLabel, hexOf, routeLine, shoreLine, type PartyPlace } from './text';
import type { HexChart, HexMove } from './types';

export interface HexDetailsProps {
  at: string;
  chart: HexChart;
  party: PartyPlace;
  moves: readonly HexMove[];
  /** The parts that the map's layers add. */
  extra: readonly ReactNode[];
}

export function HexDetails({ at, chart, party, moves, extra }: HexDetailsProps) {
  const hex = hexOf(chart, at);
  const here = party.at === at;
  const pile = chart.piles.includes(at);
  const sites = chart.sites.filter((site) => site.at === at);
  const routes = hex?.routes.filter((route) => route.directions.length > 0) ?? [];
  const move = moves.find((candidate) => candidate.open && candidate.to === at);
  const estimate = move === undefined ? null : estimateText(move);
  return (
    <div className={styles.details}>
      {(here || pile) && (
        <div className={styles.badges}>
          {here && <Badge>Party here</Badge>}
          {here && party.crossedPercent > 0 && <span>{party.crossedPercent}% across</span>}
          {pile && <Badge>Dropped goods</Badge>}
        </div>
      )}
      {hex?.name && <p className={styles.place}>{hex.name}</p>}
      {hex?.description && <Prose text={hex.description} />}
      {hex?.town_name && <p className={styles.place}>{hex.town_name}</p>}
      {sites.map((site) => (
        <p key={`${site.adventure}:${site.dungeon_id}`} className={styles.place}>
          {site.hollow ? site.name + ', uncharted entrance' : site.name}
        </p>
      ))}
      {routes.map((route, i) => (
        <p key={i}>{routeLine(route)}</p>
      ))}
      {hex !== undefined && hex.shore.length > 0 && <p>{shoreLine(hex.shore)}</p>}
      {move !== undefined && (
        <p>
          {hexDirectionLabel(move.direction)}
          {estimate !== null && ` · ${estimate}`}
        </p>
      )}
      {extra}
    </div>
  );
}
