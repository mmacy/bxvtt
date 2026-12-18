import type { FeedEntry, GameEntry } from '@bxvtt/shared/protocol';
import { describe, expect, it } from 'vitest';
import { journalEntriesAfter, unreadJournalIndexes } from './unread';

const RUTH = 'usr_ruthruthruthruthruthr';
const SAM = 'usr_samsamsamsamsamsamsam';

function entry(seq: number, text: string, extra: Partial<GameEntry> = {}): FeedEntry {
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
    events: [
      {
        event_type: 'journal_entry_added',
        code: 'session.journal.entry_added',
        visibility: 'player',
        rounds: seq * 10,
        text,
        speaker: null,
      },
    ] as GameEntry['events'],
    messages: [''],
    ...extra,
  } as FeedEntry;
}

describe('journalEntriesAfter', () => {
  const feed = [
    entry(1, 'Read already.'),
    entry(2, 'The bell tolls.'),
    entry(3, 'Ruth adds a lead.', { command_type: 'add_journal_entry', user_id: RUTH }),
  ];

  it('lists the entries after the last one read', () => {
    expect(journalEntriesAfter(feed, 1, SAM).map((e) => e.text)).toEqual([
      'The bell tolls.',
      'Ruth adds a lead.',
    ]);
  });

  it("leaves out the referee's own entry for that referee", () => {
    expect(journalEntriesAfter(feed, 1, RUTH).map((e) => e.text)).toEqual(['The bell tolls.']);
  });

  it('leaves out an entry from a session that a restored save left behind', () => {
    const restored = [...feed, entry(4, 'The restored game adds this.', { session_id: 'ses_two' })];
    expect(journalEntriesAfter(restored, 1, SAM, 'ses_two').map((e) => e.text)).toEqual([
      'The restored game adds this.',
    ]);
  });
});

describe('unreadJournalIndexes', () => {
  it('marks the newest matching journal entry for each unread one, once', () => {
    const journal = [
      { rounds: 20, text: 'The bell tolls.' },
      { rounds: 20, text: 'The bell tolls.' },
      { rounds: 30, text: 'Something else.' },
    ];
    const unread = journalEntriesAfter([entry(2, 'The bell tolls.')], 0, SAM);
    expect([...unreadJournalIndexes(journal, unread)]).toEqual([1]);
  });
});
