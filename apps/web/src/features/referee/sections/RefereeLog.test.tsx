import type { FeedEntry } from '@bxvtt/shared/protocol';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { refereeApi } from '../testing/helpers';
import { RefereeLog } from './RefereeLog';

const snapshot = () => fixtureSnapshot('exploring', 'referee');
const member = snapshot().game?.view.party[0];
if (member === undefined) throw new Error('No party.');
const left = {
  event_type: 'member_removed',
  code: 'session.party.member_removed',
  visibility: 'player',
  character_id: member.id,
  name: member.name,
  reason: 'retired',
};
const cameBack = {
  event_type: 'member_added',
  code: 'session.party.member_added',
  visibility: 'player',
  character_id: member.id,
  name: member.name,
  kind: 'player_character',
  returned: true,
};

function entry(seq: number, events: unknown[], fields: Record<string, unknown>): FeedEntry {
  return {
    seq,
    kind: 'game',
    created_at: '2026-12-27T10:00:00.000Z',
    user_id: null,
    visibility: 'everyone',
    to: [],
    command_type: 'leave_behind',
    revision: seq,
    session_id: snapshot().game?.session_id ?? '',
    events,
    messages: events.map(() => ''),
    ...fields,
  } as unknown as FeedEntry;
}

/** The log of a character who left and came back, in a story that has `here` and, further back, `older`. */
async function log(here: FeedEntry[], older: FeedEntry[] = []) {
  const api = refereeApi();
  api.listEvents.mockResolvedValue({
    events: [left, cameBack],
    messages: ['', ''],
    next_after: 2,
    total: 2,
  } as never);
  api.getFeed.mockResolvedValue({ entries: older, has_more: false });
  const rendered = renderWithTable(<RefereeLog />, {
    snapshot: snapshot(),
    api,
    data: { feed: here, feedHasOlder: older.length > 0 },
  });
  await rendered.user.click(await screen.findByRole('radio', { name: 'All events' }));
  return { ...rendered, api, lines: () => screen.getAllByRole('listitem').map((line) => line.textContent) };
}

describe("the referee's log of a stay in town", () => {
  const stay = entry(8, [left], { waits_in_town: true });
  const back = entry(9, [cameBack], { returned_from_kind: 'retainer', command_type: 'rejoin' });

  it('says that the character waits, and that a retainer comes back as a player character', async () => {
    const { lines } = await log([stay, back]);
    expect(lines()[1]).toMatch(new RegExp(`${member.name} waits in `));
    expect(lines()[0]).toContain(`${member.name} returns to the party as a player character.`);
  });

  it("reads the story's older entries when the log goes back further", async () => {
    const { lines, api, store } = await log([back], [stay]);
    await waitFor(() => expect(lines()[1]).toMatch(new RegExp(`${member.name} waits in `)));
    expect(api.getFeed).toHaveBeenCalledTimes(1);
    // The story itself stays where the referee left it.
    expect(store.getState().feed).toHaveLength(1);
  });

  it('keeps the neutral words for a departure that no entry knows', async () => {
    const { lines } = await log([back]);
    expect(lines()[1]).toContain(`${member.name} leaves the party.`);
  });
});
