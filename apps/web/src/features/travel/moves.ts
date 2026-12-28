/** The words for the six moves of the player view, for the map, the keys, and the controls under it. */
import type { ChartView, MoveView, TravelView } from '@bxvtt/shared/bxapi';
import { describeRejection, nameInSentence, type TextContext } from '@bxvtt/shared/text';
import { toParamMap } from '@/app';
import { estimateText, hexDirectionLabel, hexOf } from '@/hexmap';

/** The name of the route a move follows, or `null` when it has none, or when two of its kind leave by the same side. */
function routeName(chart: ChartView, at: string, move: MoveView): string | null {
  const names = new Set(
    (hexOf(chart, at)?.routes ?? [])
      .filter((route) => route.kind === move.follows && route.directions.includes(move.direction))
      .map((route) => route.name.trim()),
  );
  const [name] = names;
  return names.size === 1 && name ? name : null;
}

/**
 * What a march in a direction aims at: "along the Mill Road" for a move on a route, and otherwise "toward Crow Tor" for a
 * hex with a town, a place, or an entrance that the map has. `null` when the map has nothing there. A march can end
 * elsewhere, so this never says that it leads there.
 */
export function aimText(travel: Pick<TravelView, 'chart' | 'at'>, move: MoveView): string | null {
  const { chart, at } = travel;
  if (move.follows != null) {
    const name = routeName(chart, at, move);
    return `along ${name === null ? `the ${move.follows}` : nameInSentence(name)}`;
  }
  if (move.to == null) return null;
  const hex = hexOf(chart, move.to);
  const name = hex?.town_name || hex?.name || chart.sites.find((site) => site.at === move.to)?.name;
  return name ? `toward ${nameInSentence(name)}` : null;
}

/** Why a direction is closed, or `null` for an open one. */
export function closedText(move: MoveView, ctx: TextContext): string | null {
  const [reason] = move.rejections;
  if (move.open || reason === undefined) return null;
  return describeRejection({ code: reason.code, params: toParamMap(reason.params) }, ctx);
}

/** The sentence for a chosen direction: "Northeast, 6 hours, toward Crow Tor." */
export function choiceText(travel: Pick<TravelView, 'chart' | 'at'>, move: MoveView): string {
  const estimate = estimateText(move);
  return `${[
    hexDirectionLabel(move.direction),
    estimate === null ? null : estimate.charAt(0).toLowerCase() + estimate.slice(1),
    aimText(travel, move),
  ]
    .filter((part) => part !== null)
    .join(', ')}.`;
}
