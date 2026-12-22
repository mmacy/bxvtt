import type { FeedEntry, GameEntry } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { trackEntries, type Tracker } from './momentsStore';

const RUTH = 'usr_ruthruthruthruthruthr';
const SAM = 'usr_samsamsamsamsamsamsam';

let seq = 10;

function game(events: Array<Record<string, unknown>>, extra: Partial<GameEntry> = {}): GameEntry {
  seq += 1;
  return {
    seq,
    created_at: '2026-12-18T20:00:00Z',
    user_id: SAM,
    visibility: 'everyone',
    to: [],
    kind: 'game',
    command_type: 'move_party',
    revision: seq,
    session_id: 'ses_one',
    events: events as GameEntry['events'],
    messages: events.map(() => ''),
    names: {
      members: { 'character-0001': 'Wren' },
      groups: {},
      monsters: {},
      items: {},
      levels: {},
    },
    ...extra,
  };
}

const journal = (text: string) => ({
  event_type: 'journal_entry_added',
  code: 'session.journal.entry_added',
  visibility: 'player',
  rounds: 120,
  text,
  speaker: null,
});
const level = {
  event_type: 'leveled_up',
  code: 'session.level.gained',
  visibility: 'player',
  character_id: 'character-0001',
  level_before: 1,
  level_after: 2,
  hp_gained: 5,
  hp_roll: 5,
  con_applied: false,
  title: 'Warrior',
};
const started = { event_type: 'encounter_started', code: 'encounter.started', visibility: 'player' };
const round = { event_type: 'battle_round', code: 'battle.round', visibility: 'player', round: 1 };
const ended = (outcome: string) => ({
  event_type: 'encounter_ended',
  code: 'encounter.ended',
  visibility: 'player',
  outcome,
});

function start(feed: FeedEntry[]): Tracker {
  return {
    processed: feed.at(-1)?.seq ?? 0,
    held: { levels: [], people: [], journals: [] },
    queue: { levels: [], people: [], journals: [] },
  };
}

describe('trackEntries', () => {
  it('queues a journal entry and a level gained outside a fight, and nothing from before it started', () => {
    const before = [game([journal('The old entry, read before the page loaded.')])];
    const tracker = start(before);
    const feed = [
      ...before,
      game([journal('The gate creaks open.')]),
      game([level], { command_type: 'award_xp' }),
    ];
    const next = trackEntries(tracker, feed, emptyContext(), SAM);
    expect(next.queue.journals.map((j) => j.text)).toEqual(['The gate creaks open.']);
    expect(next.queue.levels).toMatchObject([{ memberId: 'character-0001', levelAfter: 2, hpGained: 5 }]);
    expect(next.queue.levels[0]?.sentence).toBe(
      "Wren reaches level 2 and gains 5 hit points. Wren's title is now Warrior.",
    );
  });

  it('leaves a fight with a summary to the summary', () => {
    const feed: FeedEntry[] = [game([])];
    const tracker = start(feed);
    feed.push(
      game([started]),
      game([round, journal('The beast gets up again.')]),
      game([round, ended('victory'), level]),
    );
    const next = trackEntries(tracker, feed, emptyContext(), SAM);
    expect(next.queue.journals).toEqual([]);
    expect(next.queue.levels).toEqual([]);
    expect(next.held.journals).toEqual([]);
  });

  it('holds what a fight brings until it ends, and shows it when the fight closes with no summary', () => {
    const feed: FeedEntry[] = [game([])];
    let tracker = start(feed);
    feed.push(game([started, journal('The ferryman calls a warning.')]));
    tracker = trackEntries(tracker, feed, emptyContext(), SAM);
    expect(tracker.queue.journals).toEqual([]);
    expect(tracker.held.journals).toHaveLength(1);
    feed.push(game([ended('evaded')], { command_type: 'evade' }));
    tracker = trackEntries(tracker, feed, emptyContext(), SAM);
    expect(tracker.queue.journals.map((j) => j.text)).toEqual(['The ferryman calls a warning.']);
    expect(tracker.held.journals).toEqual([]);
  });

  it('shows what comes after a save restored during a fight, and drops what the undone fight brought', () => {
    const feed: FeedEntry[] = [game([])];
    let tracker = start(feed);
    feed.push(game([started]), game([round, journal('The undone fight adds this.')]));
    tracker = trackEntries(tracker, feed, emptyContext(), SAM);
    expect(tracker.held.journals).toHaveLength(1);
    feed.push(
      game([journal('The restored game adds this.')], { session_id: 'ses_two' }),
      game([level], { command_type: 'award_xp', session_id: 'ses_two' }),
    );
    tracker = trackEntries(tracker, feed, emptyContext(), SAM);
    expect(tracker.queue.journals.map((j) => j.text)).toEqual(['The restored game adds this.']);
    expect(tracker.queue.levels).toHaveLength(1);
    expect(tracker.held.journals).toEqual([]);
  });

  it("leaves out the reader's own entry, but not one a trigger adds for the same reader", () => {
    const feed: FeedEntry[] = [game([])];
    const tracker = start(feed);
    feed.push(
      game([journal('A note the referee wrote.')], { command_type: 'add_journal_entry', user_id: RUTH }),
      game([journal('A trigger fires as the referee places the party.')], {
        command_type: 'place_party',
        user_id: RUTH,
      }),
    );
    expect(trackEntries(tracker, feed, emptyContext(), RUTH).queue.journals.map((j) => j.text)).toEqual([
      'A trigger fires as the referee places the party.',
    ]);
    expect(trackEntries(tracker, feed, emptyContext(), SAM).queue.journals).toHaveLength(2);
  });
});
