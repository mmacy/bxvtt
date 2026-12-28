/**
 * How the party's marker goes from one hex to the next. It crosses from centre to centre after a march, and after a
 * correction of the map it's gone from the old hex and there on the new one, because a path would cross hexes that the
 * same answer has redrawn.
 */
import type { ChartHex, HexChart } from './types';

function sameHex(a: ChartHex, b: ChartHex): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Whether a chart differs from the one before it in a hex that both have, or is another map. */
export function chartCorrected(before: HexChart, after: HexChart): boolean {
  if (before === after) return false;
  if (before.setting_id !== after.setting_id) return true;
  const old = new Map(before.hexes.map((hex) => [hex.at, hex]));
  return after.hexes.some((hex) => {
    const was = old.get(hex.at);
    return was !== undefined && !sameHex(was, hex);
  });
}
