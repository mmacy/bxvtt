/** How the screens name a save and when it was made. */
import type { SaveEntry } from '@bxvtt/shared/protocol';
import { formatElapsedIn, formatGameClock } from '@bxvtt/shared/text';

/** A save's name for people: its label without the server's `Autosave:` prefix, or when it was made. */
export function saveTitle(save: SaveEntry): string {
  if (save.label) return save.autosave ? save.label.replace(/^Autosave:\s*/, '') || 'Autosave' : save.label;
  return `Saved ${new Date(save.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`;
}

/** When a save was made: how long ago, with the time of day for a recent save, or the date for an older one. */
export function whenText(iso: string): string {
  const then = new Date(iso);
  const seconds = Math.round((Date.now() - then.getTime()) / 1000);
  if (seconds < 60) return 'just now';
  const timeOfDay = then.toLocaleTimeString(undefined, { timeStyle: 'short' });
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes === 1 ? '1 minute' : `${minutes} minutes`} ago, ${timeOfDay}`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours === 1 ? '1 hour' : `${hours} hours`} ago, ${timeOfDay}`;
  return then.toLocaleDateString(undefined, { dateStyle: 'medium' });
}

/** Whether a save has a time of day. One from before the server recorded start hours has only the elapsed time. */
export function hasTimeOfDay(save: SaveEntry): boolean {
  return save.start_hour !== null && save.start_hour !== undefined;
}

/** A save's game time inside a sentence: `Day 2, 10:40`, or the elapsed time for a save with no start hour. */
export function clockInSentence(save: SaveEntry): string {
  const startHour = save.start_hour ?? null;
  return startHour === null
    ? formatElapsedIn(save.clock.rounds)
    : formatGameClock(save.clock.rounds, { startHour });
}
