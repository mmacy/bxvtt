import { describe, expect, it } from 'vitest';
import {
  contextFromPlayerView,
  describeEvent,
  describeGameEntry,
  emptyContext,
  type GameEntryLike,
  type LooseEvent,
  type TextContext,
} from './index';

const event = (fields: Record<string, unknown>) =>
  ({ visibility: 'referee', ...fields }) as unknown as LooseEvent;

const dusk = event({
  event_type: 'dawn_dusk',
  code: 'session.time.dusk',
  moment: 'dusk',
  rounds_total: 3600,
});
const effect = event({
  event_type: 'effect_attached',
  code: 'effects.effect.attached',
  kind: 'light',
  target_ref: 'character-0001',
  expires_round: 1240,
});

function withStart(startHour: number | null): TextContext {
  return { ...emptyContext(), startHour };
}

describe('clocks in the feed text', () => {
  it('reads dawn and dusk at the time of day (F-33, F-34)', () => {
    const line = describeEvent(dusk, withStart(8));
    expect(line.text).toBe('Dusk falls.');
    expect(line.detail).toBe('Day 1, 18:00.');
    const dawn = describeEvent(
      event({ event_type: 'dawn_dusk', code: 'session.time.dawn', moment: 'dawn', rounds_total: 8640 }),
      withStart(6),
    );
    expect(dawn.detail).toBe('Day 2, 06:00.');
  });

  it('reads an effect detail with the same clock as the top bar, and the elapsed time without an hour (W-14)', () => {
    expect(describeEvent(effect, withStart(8)).detail).toBe('Runs until round 1,240, at Day 1, 11:26.');
    expect(describeEvent(effect, withStart(null)).detail).toBe('Runs until round 1,240, at Day 1, 03:26.');
    expect(describeEvent(effect, emptyContext()).detail).toBe('Runs until round 1,240, at Day 1, 03:26.');
  });

  it('takes the start hour from the view', () => {
    expect(contextFromPlayerView({ hour: 9, clock_rounds: 400 }).startHour).toBe(8);
    expect(contextFromPlayerView({ hour: null, clock_rounds: 400 }).startHour).toBeNull();
  });

  it('reads an entry by its own start hour, and an entry stored before the server recorded one as elapsed time', () => {
    const live = withStart(8);
    const entry: GameEntryLike = { command_type: 'advance_time', events: [dusk] };
    const lineOf = (e: GameEntryLike) => describeGameEntry(e, live).find((l) => l.text === 'Dusk falls.');
    expect(lineOf({ ...entry, start_hour: 8 })?.detail).toBe('Day 1, 18:00.');
    expect(lineOf({ ...entry, start_hour: null })?.detail).toBe('Day 1, 10:00.');
    // Stored before this change: no field at all.
    expect(lineOf(entry)?.detail).toBe('Day 1, 10:00.');
  });
});
