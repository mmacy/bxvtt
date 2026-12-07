import type { FeedEntry, SystemEntry } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { buildRows } from './model/rows';
import { searchText } from './search';

const RUTH = 'usr_ruthruthruthruthruthr';

function started(params: SystemEntry['params']): SystemEntry {
  return {
    seq: 1,
    created_at: '2026-11-21T20:00:00Z',
    user_id: RUTH,
    visibility: 'everyone',
    to: [],
    kind: 'system',
    code: 'game_started',
    params: { session_id: 'ses_one', ...params },
  };
}

function found(entries: FeedEntry[], query: string) {
  const options = { ctx: emptyContext(), lens: false, nameOf: () => 'Ruth' };
  return buildRows(entries, {
    selfId: RUTH,
    lens: false,
    filter: 'all',
    query,
    textOf: (entry) => searchText(entry, options),
    unreadAfter: null,
    now: new Date('2026-11-21T21:00:00Z'),
  }).filter((row) => row.type === 'session');
}

describe('finding the start divider', () => {
  it("keeps the divider when the find matches the adventure's name in its title (F-01)", () => {
    const entry = started({ adventure_name: 'The Drowned Bell' });
    expect(found([entry], 'Drowned')).toHaveLength(1);
    expect(found([entry], 'started the game')).toHaveLength(1);
    expect(found([entry], 'Toll')).toHaveLength(0);
  });

  it("keeps the divider when the find matches the adventure's description under it (F-03)", () => {
    const entry = started({
      adventure_name: 'The Drowned Bell',
      adventure_description: 'On still nights...',
    });
    expect(found([entry], 'still nights')).toHaveLength(1);
  });
});
