import type { PlayerView } from '@bxvtt/shared/protocol';
import { clockHour, clockTurns, formatClockReading, formatInteger } from '@bxvtt/shared/text';
import { useEffect } from 'react';
import { useCombatStage, useGame, useShownGame } from '@/app';

/**
 * Whether each hour of a game was day, as the views of that game stated it, by session ID and then hour. The client
 * never receives the adventure's dawn and dusk hours, so a moment of a battle's playback reads its day or night from
 * a view that stated it for the same hour.
 */
const hoursSeen = new Map<string, Map<number, boolean>>();

/** Records what a view states about its hour. */
export function recordDaytime(sessionId: string, view: Pick<PlayerView, 'hour' | 'daytime'>): void {
  const { hour, daytime } = view;
  if (hour === null || hour === undefined || daytime === null || daytime === undefined) return;
  let hours = hoursSeen.get(sessionId);
  if (hours === undefined) {
    hours = new Map();
    hoursSeen.set(sessionId, hours);
  }
  hours.set(hour, daytime);
}

/**
 * Whether it is day at a moment of a game, from what the views stated: the current view's `daytime` at its own
 * clock, and otherwise what a view of the same game stated for the moment's hour. `null` when no view stated it, or
 * for a game from before osrlib 2.19.0.
 */
export function daytimeAt(
  sessionId: string,
  view: Pick<PlayerView, 'hour' | 'daytime' | 'clock_rounds'>,
  startHour: number | null,
  clockRounds: number,
): boolean | null {
  if (clockRounds === view.clock_rounds) return view.daytime ?? null;
  if (startHour === null) return null;
  const hour = clockHour(startHour, clockRounds);
  if (hour === view.hour) return view.daytime ?? null;
  return hoursSeen.get(sessionId)?.get(hour) ?? null;
}

/** Forgets every hour. Tests call it between cases. */
export function resetDaytimes(): void {
  hoursSeen.clear();
}

/** The game clock as the top bar and the referee's strip show it. */
export interface ShownClock {
  /** The time, such as `Day 2, 14:20`, or the elapsed time for a game from before osrlib 2.19.0. */
  time: string;
  /** Whether it is day at the moment shown, or `null` when no view states it. */
  daytime: boolean | null;
  /** The clock's tooltip. */
  tooltip: string;
}

/** The tooltip of a clock with no time of day, which reads the elapsed time. */
const ELAPSED_TOOLTIP = 'Game time since the adventure began';

/**
 * The game clock to show: while a battle round plays back, the playback's moment, so neither the time nor the day
 * and night icon runs ahead of the board; otherwise the view's clock. `null` with no game.
 */
export function useShownClock(): ShownClock | null {
  const game = useGame();
  const { view: shown } = useShownGame();
  const playing = useCombatStage((s) => s.playing);
  const moment = useCombatStage((s) => s.moment);
  const sessionId = game?.session_id ?? null;
  const view = game?.view ?? null;
  useEffect(() => {
    if (sessionId !== null && view !== null) recordDaytime(sessionId, view);
  }, [sessionId, view]);
  if (game === null || view === null) return null;
  const startHour = game.start_hour ?? null;
  const rounds = playing && moment !== null ? moment.clockRounds : (shown?.clock_rounds ?? view.clock_rounds);
  return {
    time: formatClockReading(rounds, { startHour }),
    daytime: startHour === null ? null : daytimeAt(game.session_id, view, startHour, rounds),
    tooltip:
      startHour === null
        ? ELAPSED_TOOLTIP
        : `Turn ${formatInteger(clockTurns(rounds) + 1)} of the adventure.`,
  };
}
