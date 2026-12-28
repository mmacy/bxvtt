import type { GameEntry, TableDetail } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { expect, it } from 'vitest';
import { actedFirstText, friendActText } from './friendActs';

it('says that a friend acted first where "first" could belong to what they chose', () => {
  const table = { members: [{ user_id: 'usr_dee', name: 'Dee' }] } as unknown as TableDetail;
  const said = (command_type: string, actor_id?: string) =>
    actedFirstText(
      table,
      [{ kind: 'game', seq: 4, command_type, actor_id, events: [] } as unknown as GameEntry],
      { user_id: 'usr_dee', seq: 4 },
      emptyContext(),
    );
  expect(said('parley', 'character-0001')).toBe('Dee acted first.');
  expect(said('search', 'character-0001')).toBe('Dee acted first.');
  expect(said('engage_battle')).toBe('Dee acted first.');
  expect(said('move_party')).toBe('Dee moved the party first.');
});

it('says what a friend did on the map of the country', () => {
  const said = (command_type: string, event?: object) =>
    friendActText(
      {
        kind: 'game',
        seq: 4,
        command_type,
        events: event === undefined ? [] : [event],
      } as unknown as GameEntry,
      'Dee',
      emptyContext(),
      true,
    );
  const arrival = { event_type: 'location_entered', location_kind: 'dungeon', display_name: 'The Barrow' };
  expect(said('set_out')).toBe('Dee led the party out of town.');
  expect(said('leave_dungeon')).toBe('Dee led the party out of the dungeon.');
  expect(said('travel', { event_type: 'march_ended', direction: 'southeast' })).toBe(
    'Dee marched the party southeast.',
  );
  expect(said('enter_dungeon', arrival)).toBe('Dee led the party into the Barrow.');
  expect(said('enter_town', { ...arrival, location_kind: 'town', display_name: 'Rushford' })).toBe(
    'Dee led the party into Rushford.',
  );
});
