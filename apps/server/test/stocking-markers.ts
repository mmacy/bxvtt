/**
 * Markers of a rolled dungeon's stocking and of the referees' flags about it, and a scan for them. The server's
 * tests and the browser tests in `e2e/roll.spec.ts` both use this list, so it has no imports: importing a module
 * that pulls in the server would break the browser tests.
 */

/** Field names that only a stocking or a rolled document carries, which no browser receives while it's unread. */
export const STOCKING_MARKERS = [
  '"stocking"',
  '"trap_example"',
  '"hidden_room_ids"',
  '"lair_room_ids"',
  '"contents"',
  '"hidden"',
  '"payload"',
  '"cells"',
];

/** The referees' flags and notices about a rolled dungeon, which a referee receives and a player never does. */
export const REFEREE_FLAG_MARKERS = [
  '"unread"',
  '"setting_name"',
  '"started_unread"',
  'stocking_read',
  'reads the stocking',
];

/** A rolled area's name, such as `"1-4"`, as it appears in JSON. Timestamps don't match, because they go on. */
export const AREA_NAME = /"\d+-\d+"/;

/**
 * Finds what in a list of texts gives away a rolled dungeon: a marker, or an area name.
 *
 * @param texts - HTTP bodies and WebSocket frames, as text.
 * @param who - `player` to look for the referees' flags too, or `referee` to look for the stocking alone.
 * @returns The markers and area names found, each once.
 */
export function stockingLeaks(texts: string[], who: 'player' | 'referee'): string[] {
  const markers = who === 'player' ? [...STOCKING_MARKERS, ...REFEREE_FLAG_MARKERS] : STOCKING_MARKERS;
  const found = new Set<string>();
  for (const text of texts) {
    for (const marker of markers) if (text.includes(marker)) found.add(marker);
    const area = AREA_NAME.exec(text);
    if (area !== null) found.add(area[0]);
  }
  return [...found];
}
