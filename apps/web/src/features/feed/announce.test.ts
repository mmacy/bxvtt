import type { SystemEntry } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { announcementFor } from './announce';

function started(params: SystemEntry['params']): SystemEntry {
  return {
    seq: 1,
    created_at: '2026-11-21T20:00:00Z',
    user_id: 'usr_ruthruthruthruthruthr',
    visibility: 'everyone',
    to: [],
    kind: 'system',
    code: 'game_started',
    params: { session_id: 'ses_one', ...params },
  };
}

const options = {
  ctx: emptyContext(),
  lens: false,
  selfId: 'usr_samsamsamsamsamsamsam',
  nameOf: () => 'Ruth',
};

describe('announcing the start divider', () => {
  it('reads the title, then the line, as a reader sees them (F-01, F-02)', () => {
    expect(announcementFor(started({ adventure_name: 'The Drowned Bell' }), options)).toBe(
      'The Drowned Bell. Ruth started the game.',
    );
  });

  it('reads the line alone when the game names no adventure', () => {
    expect(announcementFor(started({}), options)).toBe('Ruth started the game.');
  });
});
