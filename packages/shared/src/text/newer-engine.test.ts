import { describe, expect, it } from 'vitest';
import type { LooseEvent } from './types';
import { SILENT_EVENT_TYPES, describeEvents, emptyContext, isKnownEventType } from './index';
import { describeRoll } from './rolls';

/** Event types that the engine emits (osrlib 2.16.0) and that the feed leaves out on purpose. */
const SILENT = [
  { event_type: 'party_ranks_changed', code: 'battle.ranks.changed' },
  { event_type: 'party_line_moved', code: 'battle.line.moved' },
] as const;

const event = (fields: Record<string, unknown>): LooseEvent =>
  ({ visibility: 'player', ...fields }) as unknown as LooseEvent;

describe('event types from a newer engine', () => {
  const ctx = emptyContext();

  it.each(SILENT)('writes no line for $event_type, even when bxapi sent a message', (silent) => {
    expect(isKnownEventType(silent.event_type)).toBe(true);
    expect(SILENT_EVENT_TYPES.has(silent.event_type)).toBe(true);
    const events = [event(silent)];
    expect(describeEvents(events, ctx)).toEqual([]);
    expect(describeEvents(events, ctx, { messages: ['The party closes ranks.'] })).toEqual([]);
    expect(describeRoll(events[0] as LooseEvent, ctx)).toBeNull();
  });

  it('keeps the lines around the silent events, each message with its own event', () => {
    const lines = describeEvents(
      [
        event({ event_type: 'party_ranks_changed', code: 'battle.ranks.changed' }),
        event({ event_type: 'something_new', code: 'new.thing.happened' }),
        event({ event_type: 'party_line_moved', code: 'battle.line.moved' }),
        event({ event_type: 'another_new_type', code: 'another.new.type' }),
      ],
      ctx,
      { messages: ['ranks', 'Something new happened.', 'line', 'Another thing.'] },
    );
    expect(lines.map((line) => line.text)).toEqual(['Something new happened.', 'Another thing.']);
  });

  it('still falls back for any other unknown type', () => {
    const [line] = describeEvents([event({ event_type: 'something_new', code: 'new.thing.happened' })], ctx);
    expect(line?.text).toBe('New thing happened.');
    expect(line?.category).toBe('system');
  });
});
