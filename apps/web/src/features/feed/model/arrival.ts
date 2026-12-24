/**
 * The texts the players read that the feed shows beside its lines: the arrival sheet under the line for a first
 * arrival, the room's text in the detail of a room's line, the author's line under a meeting, and the adventure's
 * description on the start divider.
 * Everything here is pure.
 */
import type { FeedEntry, GameEntry, PlayerView, SystemEntry } from '@bxvtt/shared/protocol';
import { levelLabel, roomName } from '@bxvtt/shared/text';

/** A place on an arrival sheet, with the text the players read there. */
export interface SheetPlace {
  name: string;
  text: string;
}

/** The room a room's line is about: the area entered, on its level of its dungeon. */
export interface RoomRef {
  dungeonId: string;
  level: number;
  areaId: string;
}

/**
 * The text the players read in a room, for the detail of the line of a feed entry with this `seq`, or `null` when
 * the room has none or the entry belongs to an earlier game.
 */
export type RoomTextOf = (room: RoomRef, seq: number) => string | null;

function hasText(text: string | null | undefined): text is string {
  return typeof text === 'string' && text.trim() !== '';
}

/**
 * The places on the arrival sheet under an entry's arrival line, outermost first: the dungeon, then the level, each
 * only when it has text. The sheet reads the entry's own `arrival`, so a line keeps the sheet it had when the server
 * wrote it, and a return, or a first arrival with no text, has none.
 *
 * @param entry - The game entry.
 */
export function arrivalPlaces(entry: GameEntry): SheetPlace[] {
  const arrival = entry.arrival;
  if (arrival === undefined) return [];
  const places: SheetPlace[] = [];
  const { dungeon, level } = arrival;
  if (dungeon !== null && hasText(dungeon.description)) {
    places.push({
      name: dungeon.name.trim() === '' ? 'The dungeon' : dungeon.name.trim(),
      text: dungeon.description,
    });
  }
  if (level !== null && hasText(level.description)) {
    places.push({ name: levelLabel(level.name, level.level_number), text: level.description });
  }
  return places;
}

/**
 * The text a reader sees on an entry's arrival sheet: each place's text, and each place's name when the sheet prints
 * headings, which it does with two places. A sheet with one place sits under a line that already names the place.
 */
export function arrivalSheetText(entry: GameEntry): string {
  const places = arrivalPlaces(entry);
  return places.map((place) => (places.length > 1 ? `${place.name} ${place.text}` : place.text)).join(' ');
}

/**
 * The adventure's description on a `game_started` notice, which the start divider shows under its line, or `null`
 * when the notice has none or only whitespace.
 *
 * @param entry - The notice.
 */
export function startDescription(entry: SystemEntry): string | null {
  if (entry.code !== 'game_started') return null;
  const value = entry.params.adventure_description;
  return typeof value === 'string' && hasText(value) ? value : null;
}

/**
 * The `seq` after which the loaded feed belongs to the current game: the newest `game_started`, `game_ended`, or
 * `save_restored` notice, or 0 when the loaded entries hold none, because the feed loads its newest entries without
 * gaps. A restore counts because the restored game's explored rooms may differ from those the earlier lines entered.
 *
 * @param feed - The loaded entries, oldest first.
 */
export function currentGameStart(feed: readonly FeedEntry[]): number {
  for (let index = feed.length - 1; index >= 0; index -= 1) {
    const entry = feed[index];
    if (
      entry?.kind === 'system' &&
      (entry.code === 'game_started' || entry.code === 'game_ended' || entry.code === 'save_restored')
    ) {
      return entry.seq;
    }
  }
  return 0;
}

/**
 * Looks up a room's text in the player view, the same view for a player and a referee. An adventure can change a
 * room's text as the game goes on, and no event says so, so every line reads the text of the latest view. The view
 * lists every room the party has entered. An entry from an earlier game reads no text, because the current view's
 * rooms belong to another adventure.
 *
 * @param view - The player view, or `null` outside a game.
 * @param gameStart - The `seq` from {@link currentGameStart}.
 */
export function roomTextLookup(view: PlayerView | null, gameStart: number): RoomTextOf {
  const texts = new Map<string, string>();
  for (const level of view?.explored ?? []) {
    for (const area of level.areas) {
      if (hasText(area.description)) {
        texts.set(`${level.dungeon_id}:${level.level_number}:${area.id}`, area.description);
      }
    }
  }
  return (room, seq) => (seq > gameStart ? (texts.get(roomKey(room)) ?? null) : null);
}

/** The key of a room, as `placeKey` in the app layer writes it. */
export function roomKey(room: RoomRef): string {
  return `${room.dungeonId}:${room.level}:${room.areaId}`;
}

/** Whether an entry is the party's first into a room, so the story sets the room's text out in full. */
export function isFirstEntry(entry: GameEntry, room: RoomRef): boolean {
  return entry.arrival?.area_id != null && entry.arrival.area_id === room.areaId;
}

/**
 * Looks up the name of a room the party has entered, without its key number.
 *
 * @param view - The player view, or `null` outside a game.
 */
export function roomNameLookup(view: PlayerView | null): (room: RoomRef) => string | null {
  const names = new Map<string, string>();
  for (const level of view?.explored ?? []) {
    for (const area of level.areas)
      names.set(`${level.dungeon_id}:${level.level_number}:${area.id}`, roomName(area.name));
  }
  return (room) => names.get(roomKey(room)) ?? null;
}

/**
 * The author's line about the creatures a game entry's party meets, or `null` when the meeting has none. An entry recorded
 * before osrlib 2.38 has none.
 */
export function meetingLine(entry: GameEntry): string | null {
  for (const event of entry.events) {
    if (event.event_type !== 'encounter_started') continue;
    const line: string | undefined = event.description;
    return hasText(line) ? line.trim() : null;
  }
  return null;
}

/**
 * The `seq` of each entry whose meeting the story tells with the author's line: the first in its game with that line.
 * A meeting that the party walks up to again, with **Approach**, tells none, because the room had the line.
 *
 * @param feed - The loaded entries, oldest first.
 */
export function meetingsTold(feed: readonly FeedEntry[]): number[] {
  const told: number[] = [];
  let lines = new Set<string>();
  for (const entry of feed) {
    if (entry.kind === 'system') {
      if (currentGameStart([entry]) > 0) lines = new Set();
      continue;
    }
    const line = entry.kind === 'game' ? meetingLine(entry) : null;
    if (entry.kind !== 'game' || line === null || lines.has(line)) continue;
    lines.add(line);
    if (entry.command_type !== 'approach') told.push(entry.seq);
  }
  return told;
}

/** Lines of about this many characters fit the feed's paper at the dock's default width. */
const CHARACTERS_PER_LINE = 40;
const LINE_HEIGHT = 22.4;
const PARAGRAPH_GAP = 12;

/**
 * A guess at the height of an author's text in the feed's `Prose`, in pixels, before the list measures it.
 *
 * @param text - The author's text.
 */
export function proseHeight(text: string): number {
  const paragraphs = text
    .trim()
    .split(/\n[ \t]*\n+/)
    .filter((paragraph) => paragraph.trim() !== '');
  const lines = paragraphs.reduce(
    (sum, paragraph) =>
      sum +
      paragraph
        .split('\n')
        .reduce((count, line) => count + Math.max(1, Math.ceil(line.length / CHARACTERS_PER_LINE)), 0),
    0,
  );
  return lines * LINE_HEIGHT + Math.max(0, paragraphs.length - 1) * PARAGRAPH_GAP;
}

/** The paper's padding and margins around a text. */
const PAPER_CHROME = 36;
const HEADING = 30;
const SECTION_RULE = 12;

/** A guess at the height of an entry's arrival sheet, or 0 for an entry with none. */
export function sheetHeight(entry: GameEntry): number {
  const places = arrivalPlaces(entry);
  if (places.length === 0) return 0;
  const headings = places.length > 1 ? places.length * HEADING : 0;
  const texts = places.reduce((sum, place) => sum + proseHeight(place.text), 0);
  return PAPER_CHROME + headings + texts + (places.length - 1) * (SECTION_RULE + 12);
}

/** A guess at the height of a room's text opened in its line's detail, with the line that names the level. */
export function roomDetailHeight(text: string): number {
  return 24 + PAPER_CHROME + proseHeight(text);
}
