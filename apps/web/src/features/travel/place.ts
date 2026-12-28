/** The hex where the party stands, as the block beside the map, the bar over it on a phone, and the keys read it. */
import type { PileView, PlayerView, TravelView } from '@bxvtt/shared/bxapi';
import { capitalizeFirst } from '@bxvtt/shared/text';
import { pileHere } from '@/app';
import { directionList, hexOf, terrainLabel } from '@/hexmap';
import { hexHeading } from './arrival';

/** What is on the party's hex, and what can be seen from it. */
export interface HexPlace {
  /** The hex's address on the party's map. */
  at: string;
  /** The town's name, or else the place's, or else the terrain's. */
  heading: string;
  /** The terrain's key in bxapi's rules, and its name, or `null` for a hex that the map lacks. */
  terrain: { id: string; label: string } | null;
  /** Whether the heading is the name of a town or a place, so the terrain's name stands beside the address. */
  named: boolean;
  /** The author's text about the hex. */
  text: string;
  /** Whether a town is here. It comes from the view and never from the map, because a lost party can stand elsewhere. */
  town: boolean;
  entrances: TravelView['entrances'];
  pile: PileView | null;
  /** The landmarks in sight, each with the directions that bring the party nearer. */
  landmarks: Array<{ name: string; directions: string }>;
  /** How many things here have an act: each entrance, the goods on the ground, and the town. */
  count: number;
}

/** Reads the party's hex, or `null` while the party isn't on one. */
export function hexPlace(view: PlayerView | null): HexPlace | null {
  const travel = view?.travel;
  if (view === null || travel == null || view.location.kind !== 'wilderness') return null;
  const hex = hexOf(travel.chart, travel.at);
  const heading = hexHeading(travel);
  const label = hex === undefined ? null : terrainLabel(hex.terrain);
  const pile = pileHere(view);
  const town = travel.town_id != null;
  return {
    at: travel.at,
    heading,
    terrain: hex === undefined || label === null ? null : { id: hex.terrain, label },
    named: Boolean(hex?.town_name || hex?.name),
    text: hex?.description ?? '',
    town,
    entrances: travel.entrances,
    pile,
    landmarks: travel.landmarks
      .filter((landmark) => landmark.directions.length > 0)
      .map((landmark) => ({
        name: landmark.name,
        directions: capitalizeFirst(directionList(landmark.directions, 'or')),
      })),
    count: travel.entrances.length + (pile === null ? 0 : 1) + (town ? 1 : 0),
  };
}

/**
 * What stands with the heading: "Hex 0302", or "Hills · Hex 0302" where the heading is a name. It's `null` for a hex that the
 * map lacks, whose heading is the address.
 */
export function hexEyebrow(place: HexPlace): string | null {
  if (!place.named && place.terrain === null) return null;
  const address = `Hex ${place.at}`;
  return place.named && place.terrain !== null ? `${place.terrain.label} · ${address}` : address;
}

/** The hex in a few words, for a screen reader: "Alder, Open country, hex 0404", with the terrain once. */
export function hexName(place: HexPlace): string {
  if (!place.named && place.terrain === null) return place.heading;
  const terrain = place.named && place.terrain !== null ? [place.terrain.label] : [];
  return [place.heading, ...terrain, `hex ${place.at}`].join(', ');
}
