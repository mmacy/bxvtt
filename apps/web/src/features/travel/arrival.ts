/** What the screen reads out when the party comes to a hex, and when the map is corrected. */
import type { PlayerView } from '@bxvtt/shared/bxapi';
import type { FeedEntry, GameEvent } from '@bxvtt/shared/protocol';
import { describeEvent, type TextContext } from '@bxvtt/shared/text';
import { directionList, hexOf, terrainLabel } from '@/hexmap';

/** Ends a name with a full stop, unless its author did. */
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/** The heading of the party's hex: its town, or else its place, or else its terrain. */
export function hexHeading(travel: NonNullable<PlayerView['travel']>): string {
  const hex = hexOf(travel.chart, travel.at);
  if (hex === undefined) return `Hex ${travel.at}`;
  return hex.town_name || hex.name || terrainLabel(hex.terrain);
}

/**
 * What the party finds on the hex it stands on: "Hills. The Barrow, an entrance. Crow Tor in sight, northeast." It reads
 * what the view says is here and never what the map has at the same address, because the two can differ.
 */
export function arrivalText(view: PlayerView): string | null {
  const travel = view.travel;
  if (travel == null) return null;
  const hex = hexOf(travel.chart, travel.at);
  const inTown = travel.town_id != null;
  const named = inTown && Boolean(hex?.town_name);
  const parts = [named ? `${hexHeading(travel)}, a town.` : sentence(hexHeading(travel))];
  if (inTown && !named) parts.push('A town.');
  for (const entrance of travel.entrances) parts.push(`${entrance.name}, an entrance.`);
  if (view.piles.pile !== undefined) parts.push('Dropped goods.');
  for (const landmark of travel.landmarks)
    if (landmark.directions.length > 0)
      parts.push(`${landmark.name} in sight, ${directionList(landmark.directions, 'or')}.`);
  return parts.join(' ');
}

/** The public events of the entry that brought the game to a revision, or none while it hasn't arrived. */
export function eventsAt(
  feed: readonly FeedEntry[],
  session: string | null,
  revision: number | null,
): readonly GameEvent[] {
  const entry = feed.findLast(
    (candidate) =>
      candidate.kind === 'game' && candidate.revision === revision && candidate.session_id === session,
  );
  return entry?.kind === 'game' ? (entry.events as GameEvent[]) : [];
}

/** The story's line for a correction of the map, with its detail, or `null` when the events have none. */
export function correctionText(events: readonly GameEvent[], ctx: TextContext): string | null {
  const event = events.find((candidate) => candidate.event_type === 'bearings_found');
  if (event === undefined) return null;
  const { text, detail } = describeEvent(event, ctx);
  return [text, detail].filter(Boolean).join(' ');
}

/** Whether the party went from hex to hex: a march or a flight, and no correction of the map with it. */
export function crossedCountry(events: readonly GameEvent[]): boolean {
  const has = (type: string) => events.some((event) => event.event_type === type);
  return (has('march_ended') || has('flight')) && !has('bearings_found');
}
