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
    expect(describeEvent(effect, withStart(null)).detail).toBe(
      'Runs until round 1,240, 3 hours 26 minutes in.',
    );
    expect(describeEvent(effect, emptyContext()).detail).toBe(
      'Runs until round 1,240, 3 hours 26 minutes in.',
    );
  });

  it('says when a rest ends, and how long it was where the game has no time of day', () => {
    const rest = event({ event_type: 'rested', code: 'exploration.rest.completed', kind: 'night' });
    expect(describeEvent(rest, { ...withStart(8), entryRounds: 2880 }).text).toBe(
      'The party rests until Day 1, 16:00.',
    );
    expect(describeEvent(rest, withStart(null)).text).toBe('The party rests for a night.');
  });

  it('words a journal entry and a clock moved forward by the time elapsed without an hour (162)', () => {
    const journal = event({ event_type: 'journal_entry_added', text: 'We rest.', rounds: 2880 });
    expect(describeEvent(journal, withStart(8)).detail).toBe('Written at Day 1, 16:00.');
    expect(describeEvent(journal, withStart(null)).detail).toBe('Written 8 hours in.');
    expect(describeEvent({ ...journal, rounds: 0 } as LooseEvent, withStart(null)).detail).toBe(
      'Written at the start.',
    );
    const advanced = event({ event_type: 'time_advanced', n: 1, unit: 'day', rounds_total: 9720 });
    expect(describeEvent(advanced, withStart(null)).detail).toBe(
      '1 day 3 hours since the start, round 9,720.',
    );
    // A few rounds forward from the start is under a minute, which still isn't the start itself.
    expect(
      describeEvent({ ...advanced, n: 3, unit: 'round', rounds_total: 3 } as LooseEvent, withStart(null))
        .detail,
    ).toBe('Under a minute since the start, round 3.');
    expect(describeEvent(advanced, withStart(6)).detail).toBe(
      'The clock now reads Day 2, 09:00, round 9,720.',
    );
  });

  it('takes the start hour from the view', () => {
    expect(contextFromPlayerView({ start_hour: 8, clock_rounds: 400 }).startHour).toBe(8);
    expect(contextFromPlayerView({ start_hour: null, clock_rounds: 400 }).startHour).toBeNull();
  });

  it('reads an entry by its own start hour, and an entry stored before the server recorded one as elapsed time', () => {
    const live = withStart(8);
    const entry: GameEntryLike = { command_type: 'advance_time', events: [dusk] };
    const lineOf = (e: GameEntryLike) => describeGameEntry(e, live).find((l) => l.text === 'Dusk falls.');
    expect(lineOf({ ...entry, start_hour: 8 })?.detail).toBe('Day 1, 18:00.');
    expect(lineOf({ ...entry, start_hour: null })?.detail).toBe('10 hours in.');
    // Stored before this change: no field at all.
    expect(lineOf(entry)?.detail).toBe('10 hours in.');
  });
});
