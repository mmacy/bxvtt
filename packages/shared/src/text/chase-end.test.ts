/** The end of an encounter after a chase, which reads once. */
import { describe, expect, it } from 'vitest';
import { describeEvents, describeGameEntry, emptyContext, type LooseEvent } from './index';

const pursuit = (code: string) =>
  ({ event_type: 'pursuit', code, visibility: 'player', round: 4, gap_feet: 90 }) as unknown as LooseEvent;
const ended = (outcome: string) =>
  ({
    event_type: 'encounter_ended',
    code: 'encounter.ended',
    visibility: 'player',
    outcome,
  }) as unknown as LooseEvent;
const read = (events: LooseEvent[]) =>
  describeGameEntry({ command_type: 'wait', events }, emptyContext()).map((line) => line.text);

describe('the end of an encounter after a chase', () => {
  it('has no line of its own once the chase says that the party got away', () => {
    expect(read([pursuit('encounter.pursuit.escaped'), ended('escaped')])).toEqual([
      'The party gets away from the monsters.',
    ]);
    expect(read([pursuit('encounter.pursuit.blocked'), ended('escaped')])).toEqual([
      'The door holds, and the party gets away.',
    ]);
  });

  it('has none in the playback either, which reads the entry a few events at a time', () => {
    const entry = [pursuit('encounter.pursuit.escaped'), ended('escaped')];
    expect(describeEvents(entry.slice(1), emptyContext(), { entry })).toEqual([]);
  });

  it('keeps its line when nothing else says that the encounter is over', () => {
    expect(read([ended('escaped')])).toEqual(['The encounter ends.']);
    expect(read([pursuit('encounter.pursuit.round'), ended('escaped')]).at(-1)).toBe('The encounter ends.');
    expect(read([pursuit('encounter.pursuit.escaped'), ended('victory')]).at(-1)).toBe('The encounter ends.');
  });
});
