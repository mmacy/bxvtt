/**
 * The words of the hex map, in the sentences of the keyboard cursor, the popover, and the travel screen beside it.
 * Everything here reads the players' chart and the moves of the player view, and adds nothing to them.
 */
import type { HexDirection } from '@bxvtt/shared/bxapi';
import {
  capitalizeFirst,
  joinList,
  SECONDS_PER_ROUND,
  stripArticle,
  terrainPhrase,
} from '@bxvtt/shared/text';
import type { ChartHex, ChartRoute, HexChart, HexMove } from './types';

/** A terrain as a label: "Open country" for `clear`. */
export function terrainLabel(terrain: string): string {
  return capitalizeFirst(stripArticle(terrainPhrase(terrain)));
}

/** A direction as a label: "Northeast". */
export function hexDirectionLabel(direction: HexDirection): string {
  return capitalizeFirst(direction);
}

/** The key of each direction, as they lie around the 5 of a number pad. */
export const DIRECTION_KEYS: Record<HexDirection, string> = {
  north: '8',
  northeast: '9',
  southeast: '3',
  south: '2',
  southwest: '1',
  northwest: '7',
};

/** Directions in the middle of a sentence: "north and southwest". */
export function directionList(
  directions: readonly HexDirection[],
  conjunction: 'and' | 'or' = 'and',
): string {
  return joinList(directions, conjunction);
}

const amount = (n: number, unit: string) => `${n} ${n === 1 ? unit : `${unit}s`}`;

/** A stretch of a march in the clock's units: "2 hours 40 minutes", and "0 hours" for none. */
export function marchTime(rounds: number): string {
  const seconds = Math.max(0, Math.round(rounds)) * SECONDS_PER_ROUND;
  const parts = [
    { n: Math.floor(seconds / 3600), unit: 'hour' },
    { n: Math.floor((seconds % 3600) / 60), unit: 'minute' },
    { n: seconds % 60, unit: 'second' },
  ].filter(({ n }) => n > 0);
  return parts.length === 0 ? amount(0, 'hour') : parts.map(({ n, unit }) => amount(n, unit)).join(' ');
}

/** What a move costs: "6 hours", "No time" for a hex the party has crossed, and `null` when the view gives no time. */
export function estimateText(move: Pick<HexMove, 'rounds'>): string | null {
  if (move.rounds == null) return null;
  return move.rounds === 0 ? 'No time' : marchTime(move.rounds);
}

/** The chart's entry for an address, or `undefined` for a hex the party doesn't know. */
export function hexOf(chart: HexChart, at: string): ChartHex | undefined {
  return chart.hexes.find((hex) => hex.at === at);
}

/** Whether the map has something to read at an address: a known hex, an entrance, or a pile. */
export function canInspect(chart: HexChart, at: string): boolean {
  return (
    hexOf(chart, at) !== undefined || chart.sites.some((site) => site.at === at) || chart.piles.includes(at)
  );
}

/** The heading of a hex's popover: "Hex 0302 · Hills". */
export function hexTitle(chart: HexChart, at: string): string {
  const hex = hexOf(chart, at);
  return `Hex ${at} · ${hex === undefined ? 'Unknown' : terrainLabel(hex.terrain)}`;
}

/** A route in the popover: "The Mill Road · North and southwest", with the kind for a route that has no name. */
export function routeLine(route: ChartRoute): string {
  const name = route.name.trim() || capitalizeFirst(route.kind);
  return `${name} · ${capitalizeFirst(directionList(route.directions))}`;
}

/** A shore in the popover: "Water to the north and east". */
export function shoreLine(shore: readonly HexDirection[]): string {
  return `Water to the ${directionList(shore)}`;
}

/** What Enter does on the cursor's hex now, or `null` for nothing. */
export type CursorAct =
  { kind: 'pick' } | { kind: 'ping' } | { kind: 'choose'; move: HexMove } | { kind: 'inspect' };

/** What a click or Enter does on a hex: a referee's pick comes before the ping, and the ping before a choice. */
export function actOn(
  at: string,
  {
    chart,
    moves,
    picking = false,
    pinging = false,
  }: { chart: HexChart; moves: readonly HexMove[]; picking?: boolean; pinging?: boolean },
): CursorAct | null {
  if (picking) return { kind: 'pick' };
  if (pinging) return { kind: 'ping' };
  const move = moves.find((candidate) => candidate.open && candidate.to === at);
  if (move !== undefined) return { kind: 'choose', move };
  return canInspect(chart, at) ? { kind: 'inspect' } : null;
}

function actSentences(act: CursorAct | null): string[] {
  switch (act?.kind) {
    case 'pick':
      return ['Press Enter to choose this hex or Escape to cancel.'];
    case 'ping':
      return ['Press Enter to ping here.'];
    case 'choose': {
      const estimate = estimateText(act.move);
      return estimate === null
        ? [`Press Enter to choose ${act.move.direction}.`]
        : [
            `${hexDirectionLabel(act.move.direction)}, ${lower(estimate)}. Press Enter to choose this direction.`,
          ];
    }
    case 'inspect':
      return ['Press Enter to inspect this hex.'];
    default:
      return [];
  }
}

/** "No time" in the middle of a sentence. */
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** The party's place on the map, which the sentences and the popover name. */
export interface PartyPlace {
  at: string;
  crossedPercent: number;
}

/** What the chart has at an address, a sentence for each part, after the address and the terrain. */
function hexParts(chart: HexChart, at: string): string[] {
  const hex = hexOf(chart, at);
  const parts: string[] = [];
  if (hex?.name) parts.push(sentence(hex.name));
  if (hex?.town_name) parts.push(`${hex.town_name}, a town.`);
  for (const site of chart.sites)
    if (site.at === at) parts.push(`${site.name}, ${site.hollow ? 'uncharted entrance' : 'an entrance'}.`);
  if (chart.piles.includes(at)) parts.push('Dropped goods.');
  for (const route of hex?.routes ?? []) {
    if (route.directions.length === 0) continue;
    parts.push(`${route.name.trim() || `A ${route.kind}`} runs ${directionList(route.directions)}.`);
  }
  if (hex !== undefined && hex.shore.length > 0) parts.push(`${shoreLine(hex.shore)}.`);
  return parts;
}

/** Ends a name with a full stop, unless its author did. */
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/**
 * What a screen reader hears for the cursor's hex: what the chart has there, and what Enter does.
 *
 * @param at - The cursor's hex.
 * @param chart - The players' chart.
 * @param party - The party's place.
 * @param act - What Enter does there, from {@link actOn}.
 * @param extra - Sentences of the map's extra layers, such as a referee's, before what Enter does.
 */
export function cursorSentence(
  at: string,
  chart: HexChart,
  party: PartyPlace,
  act: CursorAct | null,
  extra: readonly string[] = [],
): string {
  const hex = hexOf(chart, at);
  const parts = [`Hex ${at}. ${hex === undefined ? 'Unknown' : terrainLabel(hex.terrain)}.`];
  if (party.at === at)
    parts.push(
      party.crossedPercent > 0 ? `The party is here, ${party.crossedPercent}% across.` : 'The party is here.',
    );
  return [...parts, ...hexParts(chart, at), ...extra, ...actSentences(act)].join(' ');
}
