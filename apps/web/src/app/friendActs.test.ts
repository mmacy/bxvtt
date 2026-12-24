import type { GameEntry, TableDetail } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { expect, it } from 'vitest';
import { actedFirstText } from './friendActs';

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
