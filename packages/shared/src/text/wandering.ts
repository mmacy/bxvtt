/**
 * The words for a level's wandering monster check, written once for every screen that shows it: the referee's Now
 * and Key tabs, the stocking view, the rules reference, and the map's chip.
 */

/**
 * W-01: how often a level checks for wandering monsters, such as "Wandering monsters: 1 in 6 every 2 turns". The
 * stocking view continues the line after a comma, as in "Wandering monsters: 1 in 6 every turn, from the standard
 * table for dungeon level 2." (W-14).
 *
 * @param chanceInSix - The level's chance in six, which can be 0.
 * @param intervalTurns - The turns between checks.
 */
export function wanderingCheckLine(chanceInSix: number, intervalTurns: number): string {
  const every = intervalTurns === 1 ? 'every turn' : `every ${intervalTurns} turns`;
  return `Wandering monsters: ${chanceInSix} in 6 ${every}`;
}

/**
 * W-07 and C-05: the rolls a table row covers, such as "31 to 55", or "2" for a row of one roll.
 *
 * @param from - The first roll the row covers.
 * @param to - The last roll the row covers.
 */
export function wanderingRangeText(from: number, to: number): string {
  return from === to ? String(from) : `${from} to ${to}`;
}
