/** The play screen on the map of the country, for the tests of its parts. */
import type { TravelView } from '@bxvtt/shared/bxapi';
import type { GameEvent, LegalCommand } from '@bxvtt/shared/protocol';
import { act, screen } from '@testing-library/react';
import { ShortcutLayer } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { renderWithTable, type RenderWithTableResult } from '@/app/testing/renderWithTable';
import { onHex } from '@/app/testing/views';
import { PlayShell } from '@/features/table/PlayShell';
import { useDirection } from './direction';

const party = (command_type: string): LegalCommand => ({
  command_type,
  kind: 'play',
  class: 'party',
  member_field: null,
});

/**
 * The play screen with the party on the map of one of bxapi's answers.
 *
 * @param change - Changes the snapshot before the screen shows it.
 */
export async function travel(
  view: TravelView,
  mode: 'traveling' | 'encounter' = 'traveling',
  change: (snapshot: Snapshot) => void = () => undefined,
) {
  const snapshot = onHex(fixtureSnapshot('town', 'player'), view.at, view);
  if (snapshot.game === null) throw new Error('The fixture has no game.');
  // The fixture's game is in town, so its commands are the town's.
  snapshot.game.commands = ['travel', 'enter_town', 'enter_dungeon', 'rest', 'take_treasure'].map(party);
  // The person may give the party's orders, as everyone may at a table with no referee.
  snapshot.table.settings.party_control = 'anyone';
  change(snapshot);
  if (mode === 'encounter') {
    snapshot.game.mode = mode;
    snapshot.game.view.mode = mode;
  }
  const table = renderWithTable(
    <>
      <PlayShell />
      <ShortcutLayer />
      <Chosen />
    </>,
    { snapshot },
  );
  await screen.findByRole('application', { name: /^Map of / });
  return table;
}

/** The answer to an order: its events in the story, and then the game after it. `by` is who gave it. */
export function answer(
  { store, snapshot }: RenderWithTableResult,
  next: TravelView,
  events: unknown[] = [],
  by = snapshot.user.id,
) {
  act(() => {
    const { game, feed } = store.getState();
    if (game === null) throw new Error('The table has no game.');
    const revision = game.revision + 1;
    store.getState().receive({
      type: 'feed',
      entry: {
        seq: (feed.at(-1)?.seq ?? 0) + 1,
        created_at: '2026-12-28T08:00:00Z',
        user_id: by,
        visibility: 'everyone',
        to: [],
        kind: 'game',
        command_type: 'travel',
        revision,
        session_id: game.session_id,
        messages: [],
        events: events as GameEvent[],
      },
    });
    store.getState().receive({
      type: 'game',
      game: { ...game, revision, view: { ...game.view, travel: next } },
    });
  });
}

/** The chosen direction, as the controls under the map read it. */
function Chosen() {
  return <output data-testid="chosen">{useDirection().chosen?.direction ?? 'none'}</output>;
}
