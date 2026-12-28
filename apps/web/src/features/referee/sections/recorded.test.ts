import type { FeedEntry } from '@bxvtt/shared/protocol';
import type { LooseEvent } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { needsOlderEntries, recordedEvents } from './recorded';

const GAME = 'ses_now';
const left = (id = 'character-0002'): LooseEvent => ({
  event_type: 'member_removed',
  code: 'session.party.member_removed',
  visibility: 'player',
  character_id: id,
});
const day = (n: number): LooseEvent => ({
  event_type: 'time_advanced',
  code: 'session.time.advanced',
  visibility: 'player',
  rounds: n,
});
const entry = (seq: number, events: LooseEvent[], fields: Record<string, unknown> = {}): FeedEntry =>
  ({ kind: 'game', seq, session_id: GAME, events, ...fields }) as unknown as FeedEntry;

describe('recordedEvents', () => {
  it('gives each of two departures its own record, whatever the order of the fields', () => {
    const { event_type, ...rest } = left();
    const found = recordedEvents(
      [left(), day(1), { ...rest, event_type }],
      [
        entry(1, [left()], { waits_in_town: true }),
        entry(2, [day(1)]),
        entry(3, [left()], { waits_in_town: false }),
      ],
      GAME,
    );
    expect(found).toEqual([
      { command: 1, waitsInTown: true },
      { command: 2 },
      { command: 3, waitsInTown: false },
    ]);
  });

  it('has the town that the entry was written about', () => {
    const names = (town: string) => ({ waits_in_town: true, names: { town } });
    const found = recordedEvents(
      [left(), day(1), left()],
      [entry(1, [left()], names('Alder')), entry(2, [day(1)]), entry(3, [left()], names('Rushford'))],
      GAME,
    );
    expect(found.map((record) => record?.townName)).toEqual(['Alder', undefined, 'Rushford']);
  });

  it('leaves an event with no entry alone', () => {
    const found = recordedEvents(
      [left(), day(1), left()],
      [entry(3, [left()], { waits_in_town: true })],
      GAME,
    );
    expect(found).toEqual([undefined, undefined, { command: 3, waitsInTown: true }]);
  });

  it('takes the entries from before a restored save, without what happened after it', () => {
    const before = { session_id: 'ses_before' };
    const found = recordedEvents(
      [left(), day(1), day(3)],
      [
        entry(1, [left()], { ...before, waits_in_town: true }),
        entry(2, [day(1)], before),
        // The save was made here, and these are gone.
        entry(3, [day(2)], before),
        entry(4, [left()], { ...before, waits_in_town: false }),
        entry(5, [day(3)]),
      ],
      GAME,
    );
    expect(found[0]).toEqual({ command: 1, waitsInTown: true });
  });

  it('wants older entries only while they can still help', () => {
    const events = [left(), day(1), left()];
    expect(needsOlderEntries(events, [undefined, undefined, { command: 3 }])).toBe(true);
    expect(needsOlderEntries(events, [{ command: 1 }, undefined, undefined])).toBe(false);
    expect(needsOlderEntries([day(1)], [undefined])).toBe(false);
  });
});
