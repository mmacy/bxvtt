import type { Journey, Setting, WildernessRules } from '@bxvtt/shared/bxapi';
import { useEffect, useMemo, useState } from 'react';
import {
  useAdventureDocument,
  useIsReferee,
  useMapBus,
  useRefereeLens,
  useRulesEntry,
  useSendRefereeCommand,
  useShownGame,
} from '@/app';
import { LayerBadge } from '@/features/explore/MapChrome';
import { HexMap, hexOf, type HexBrush, type HexChart, type HexLayer, type HexMapProps } from '@/hexmap';
import { markerRadius } from '@/hexmap/paint';
import { Badge, Prose } from '@/ui';
import { asAdventure } from '../model/adventure';
import { refereeChart } from './chart';

function useCountry() {
  const { view, referee } = useShownGame();
  const adventure = asAdventure(useAdventureDocument().data);
  const journey = referee?.journey;
  const chart = view?.travel?.chart;
  return useMemo(() => {
    const setting = adventure?.setting;
    if (!setting || !journey || !chart) return null;
    return { setting, journey, chart: refereeChart(setting, adventure, journey, chart) };
  }, [adventure, journey, chart]);
}

/** Substitute the true hex for the heading and description. Orders still come from the party's view. */
export function useHexDescription() {
  const { view } = useShownGame();
  const country = useCountry();
  if (!view?.travel || !country) return view;
  return { ...view, travel: { ...view.travel, at: country.journey.at, chart: country.chart } };
}

function marks(
  { ctx, colours, centre, corners, hexWidth }: HexBrush,
  journey: Journey,
  zones: Setting['region']['zones'],
) {
  ctx.strokeStyle = colours.rubric;
  ctx.lineWidth = 2;
  for (const zone of zones) {
    for (const at of zone.hexes) {
      ctx.beginPath();
      for (const { x, y } of corners(at, 3)) ctx.lineTo(x, y);
      ctx.closePath();
      ctx.stroke();
    }
  }
  if (!journey.reckoned || journey.reckoned === journey.at) return [];
  const { x, y } = centre(journey.reckoned);
  const party = centre(journey.at);
  const r = markerRadius(hexWidth);
  ctx.setLineDash([2, 4]);
  ctx.beginPath();
  ctx.moveTo(party.x, party.y);
  ctx.lineTo(x, y);
  ctx.stroke();
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = colours.paper;
  ctx.fill();
  ctx.stroke();
  return [[x - r - 3, y - r - 3, x + r + 3, y + r + 3] as const];
}

function privateLayer(
  setting: Setting,
  chart: HexChart,
  journey: Journey,
  zones: boolean,
  rules: WildernessRules | null,
): HexLayer {
  const { region } = setting;
  const corrections = journey.notes ?? [];
  const believed = journey.reckoned !== journey.at ? journey.reckoned : null;
  const lines = (at: string) => {
    const zone = region.zones?.find((z) => z.hexes.includes(at));
    const words = corrections.filter((n) => n.at === at).map((n) => 'Charted as hex ' + n.reckoned);
    if (at === believed) words.push("The party thinks it's here.");
    if (zone) {
      words.push(zone.table?.label ? 'Encounter table · ' + zone.table.label : 'Encounter zone');
      const terrain = hexOf(chart, at)?.terrain;
      const chance = terrain && rules?.terrains[terrain]?.encounter_in_six;
      if (zone.chance_in_six != null) words.push('Encounter · ' + zone.chance_in_six + ' in 6');
      else if (chance != null) words.push('Terrain chance · ' + chance + ' in 6');
    }
    return words;
  };
  const notes = (at: string) => region.places?.find((place) => place.at === at)?.referee_notes;
  return {
    id: 'journey',
    draw: (brush) => marks(brush, journey, zones ? (region.zones ?? []) : []),
    labels: [
      ...corrections.map((n) => ({ at: n.at, text: 'As ' + n.reckoned, rank: 4, tag: true, rubric: true })),
      ...(believed ? [{ at: believed, text: 'Believed', rank: 5, tag: true, rubric: true }] : []),
    ],
    sentence: (at) => [...lines(at), notes(at)].filter(Boolean).join(' ') || null,
    popover: (at) => {
      const note = notes(at);
      return (
        <>
          {lines(at).map((line) => (
            <p key={line}>{line}</p>
          ))}
          {note && (
            <>
              <Badge tone="referee">Referee notes</Badge>
              <Prose text={note} />
            </>
          )}
        </>
      );
    },
  };
}

export function CountryMap(props: HexMapProps & { stage?: boolean }) {
  const { stage, ...map } = props;
  const country = useCountry();
  const referee = useIsReferee();
  const lens = useRefereeLens();
  const { send } = useSendRefereeCommand();
  const [zones, setZones] = useState(false);
  const { data: rules } = useRulesEntry<WildernessRules>(country ? 'wilderness' : null);
  const picking = useMapBus((s) => s.pick?.kind === 'hex');
  const layers = useMemo<HexLayer[]>(() => {
    if (!country) return [];
    const { setting, chart, journey } = country;
    const layer = privateLayer(setting, chart, journey, zones, rules);
    if (stage && !picking)
      layer.menu = (at) => [
        {
          label: 'Place party here',
          icon: 'map',
          onSelect: () =>
            void send({ command_type: 'place_party', location: { kind: 'wilderness' }, hex: at }),
        },
      ];
    return [layer];
  }, [country, zones, rules, stage, picking, send]);
  useEffect(() => {
    if (!picking) return;
    if (!lens) useMapBus.getState().cancelPick();
    else if (country && !stage)
      document.querySelector<HTMLElement>('[role="dialog"] [data-hex-map]')?.focus({ preventScroll: true });
  }, [lens, country, stage, picking]);
  const badge = referee && <LayerBadge layer={country ? 'referee' : 'player'} />;
  return (
    <HexMap
      {...map}
      key={country ? 'country' : 'chart'}
      badge={badge}
      chart={country?.chart ?? map.chart}
      at={country?.journey.at ?? map.at}
      label={country ? 'Map of ' + country.setting.name + ', referee map' : undefined}
      movesFrom={map.at}
      layers={layers}
      mapItems={
        country?.setting.region.zones?.length
          ? [{ type: 'checkbox', label: 'Encounter zones', checked: zones, onCheckedChange: setZones }]
          : []
      }
      onPick={country && picking ? (at) => useMapBus.getState().fulfilPick({ kind: 'hex', at }) : undefined}
      panning={!picking && map.panning}
    />
  );
}
