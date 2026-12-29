/**
 * Markers of referee-only data, and a scan of everything a player's browser received for them. A player must
 * never receive referee data, so any marker in a player's HTTP bodies or WebSocket frames is a leak.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from './env';

/**
 * Structural markers of referee data in JSON: referee events and feed entries, secret rolls, the referee view's
 * fields, and referee-only event codes. Copied from `REFEREE_MARKERS` in `apps/server/test/helpers.ts`, which the
 * server's privacy tests use, because importing that file would start pulling in the server.
 */
export const STRUCTURAL_MARKERS = [
  '"visibility":"referee',
  '"secret":true',
  '"dungeon_state"',
  '"command_log"',
  '"event_log"',
  '"listener_state"',
  '"allocator"',
  '"ledger"',
  '"fired_triggers"',
  '"treasure_snapshot_cp"',
  '"defeated_monsters"',
  '"monster_ids"',
  '"feature_handles"',
  '"referee_notes"',
  'hoard_generated',
  'surprise_rolled',
  'reaction_rolled',
];

/**
 * A phrase from each kind of text for the referee that The Drowned Bell (`adventures/src/the-drowned-bell.mjs`)
 * writes: the notes on the town, the dungeon, a level, and a room, each section, and entries in the roster of NPCs
 * and factions. The referee receives all of it in the adventure document, so the privacy test also checks that the
 * referee's traffic has each one.
 */
export const BELL_TEXT_MARKERS = [
  // The town's referee notes.
  'will tell anyone who buys a drink at the Smoked Eel',
  // The dungeon's referee notes.
  "The bell is the adventure's clock",
  // The levels' referee notes.
  'Two small factions share the Undercroft',
  'The sluice drains the flooded stair to the Drowned Belfry',
  // Rooms' referee notes.
  'The looters never found the secret door from the chapter house',
  'While his goblins can see him, Gashnak offers no terms',
  // The referee sections: background, synopsis, running, approach, and aftermath.
  'Two generations ago a wet spring raised the mere',
  'What happens, in the order most parties meet it',
  'The kobolds are the key to the adventure',
  'the drowned causeway shows as a line of stones',
  'may start a quarrel over who owns it now',
  // The roster's NPCs and factions.
  'She believes the bell rings by itself, as a curse',
  'he has no idea what it opens',
  'The Drain Folk kobolds are hungry and afraid of the goblins',
  // Level guidance.
  'Never say what rings it',
  'he is a drowned miser who cannot let go',
];

/**
 * Text from referee-only fields of The Drowned Bell: the text for the referee above, the referee's side of trigger
 * narratives, the contents of caches, wandering monster tables, hidden objectives, and the disguised monster's true
 * name and the referee's description of it.
 */
export const BELL_MARKERS = [
  ...BELL_TEXT_MARKERS,
  // The referee's side of trigger narratives.
  'Describe the bell: one note, felt through the soles of the feet',
  'The kobolds will talk if the party lets them',
  'The surviving goblins check morale at a penalty',
  // The contents of caches the party hasn't taken. Cache descriptions reach players through the player view.
  "Abbot's gold ring",
  "Prior's chain of office",
  'Moonstone',
  // A trap's referee instructions.
  'drops chest-deep into the water below',
  // The names of wandering monster table rows.
  'Rival adventurers',
  'Wreck robbers',
  // Objectives that stay hidden until the party learns of them.
  'Learn where the brothers hid the Hand',
  'Lay the drowned prior to rest',
  // The disguised monster's true name, the referee's description of it, and what the roster says about it.
  'Drowned Prior',
  'He rings Mercy to call his brothers home',
  "in a prior's rotting robe",
];

/**
 * Text from The Toll at Crookback Bridge's referee sections. Every other piece of the Toll's text for the referee is a
 * `referee_notes` string in `SAMPLE_REFEREE_NOTES`.
 */
export const TOLL_MARKERS = ["For the miller's reward, the party must take the strongbox from Mag's chest"];

/** The sample adventure documents the server offers every table. */
const SAMPLE_ADVENTURES = ['the-drowned-bell.json', 'the-toll-bridge.json', 'the-second-ram.json'];

/**
 * Collects every non-empty `referee_notes` string in a JSON value.
 *
 * @param value - A parsed adventure document, or a part of one.
 * @param notes - The list to add to.
 */
function collectNotes(value: unknown, notes: string[]): void {
  if (Array.isArray(value)) {
    for (const entry of value) collectNotes(entry, notes);
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  for (const [key, entry] of Object.entries(value)) {
    if (key === 'referee_notes' && typeof entry === 'string') {
      if (entry.trim() !== '') notes.push(entry);
    } else {
      collectNotes(entry, notes);
    }
  }
}

/**
 * The text of every feature's referee notes in the sample adventures, read from the built documents in
 * `adventures/`. The referee reads these in the area key, and a player must never receive them.
 */
export const SAMPLE_REFEREE_NOTES: string[] = SAMPLE_ADVENTURES.flatMap((file) => {
  const notes: string[] = [];
  collectNotes(JSON.parse(readFileSync(join(REPO_ROOT, 'adventures', file), 'utf8')) as unknown, notes);
  return notes;
});

/** One marker found in what a player received. */
export interface Leak {
  marker: string;
  context: string;
}

/**
 * The player-visibility events that carry a `monster_ids` list of their own. Copied from `EVENTS_WITH_MONSTER_IDS` in
 * `apps/server/test/helpers.ts`: the creatures that split off (osrlib 2.17.0), the members of a group that joins a
 * battle (osrlib 2.18.0), and the encounter's creatures on its start, a parley's answer, a change of stance, and its
 * end (osrlib 2.29.0).
 */
const EVENTS_WITH_MONSTER_IDS = new Set([
  'monster_fled',
  'monsters_left_behind',
  'encounter_group_joined',
  'encounter_started',
  'parley_answered',
  'stance_changed',
  'encounter_ended',
]);

/**
 * Whether the text at an index sits inside one of the events that list `monster_ids`. The marker `"monster_ids"`
 * finds a referee view's encounter group, so a player's own event with the same key isn't a leak.
 */
function inEventWithMonsterIds(text: string, index: number): boolean {
  const before = text.slice(0, index);
  const at = before.lastIndexOf('"event_type":"');
  if (at < 0) return false;
  const type = /^"event_type":"([^"]*)"/.exec(before.slice(at))?.[1];
  return type !== undefined && EVENTS_WITH_MONSTER_IDS.has(type);
}

/**
 * Finds markers in a player's received HTTP bodies and WebSocket frames.
 *
 * @param received - The bodies and frames, as text.
 * @param markers - The markers to look for.
 * @returns One finding per marker, with the text around its first appearance.
 */
export function findLeaks(received: string[], markers: string[]): Leak[] {
  const leaks: Leak[] = [];
  for (const marker of markers) {
    for (const text of received) {
      let index = text.indexOf(marker);
      while (index >= 0 && marker === '"monster_ids"' && inEventWithMonsterIds(text, index)) {
        index = text.indexOf(marker, index + marker.length);
      }
      if (index < 0) continue;
      leaks.push({ marker, context: text.slice(Math.max(0, index - 120), index + marker.length + 120) });
      break;
    }
  }
  if (received.some((text) => /"referee":\{/.test(text))) {
    leaks.push({ marker: '"referee":{', context: 'a referee state in a game message' });
  }
  return leaks;
}
