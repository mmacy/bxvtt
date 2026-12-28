import type { MoveView, TravelView } from '@bxvtt/shared/bxapi';
import type { GameEvent } from '@bxvtt/shared/protocol';
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ShortcutLayer, useTableUi } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable, type RenderWithTableResult } from '@/app/testing/renderWithTable';
import { onHex } from '@/app/testing/views';
import { PlayShell } from '@/features/table/PlayShell';
import { installCanvas, TRAVEL } from '@/hexmap/testSupport';
import { useDirection, useDirectionChoice } from './direction';

let canvas: ReturnType<typeof installCanvas>;

beforeEach(() => {
  canvas = installCanvas();
  useDirectionChoice.setState({ key: null, direction: null });
});

afterEach(() => canvas.restore());

/** The play screen with the party on the map of one of bxapi's answers. */
async function travel(view: TravelView, mode: 'traveling' | 'encounter' = 'traveling') {
  const snapshot = onHex(fixtureSnapshot('town', 'player'), view.at, view);
  if (snapshot.game === null) throw new Error('The fixture has no game.');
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

/** The answer to an order: its events in the story, and then the game after it. */
function answer({ store, snapshot }: RenderWithTableResult, next: TravelView, events: unknown[] = []) {
  act(() => {
    const { game, feed } = store.getState();
    if (game === null) throw new Error('The table has no game.');
    const revision = game.revision + 1;
    store.getState().receive({
      type: 'feed',
      entry: {
        seq: (feed.at(-1)?.seq ?? 0) + 1,
        created_at: '2026-12-28T08:00:00Z',
        user_id: snapshot.user.id,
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
const chosen = () => screen.getByTestId('chosen').textContent;
const heard = (text: string) => waitFor(() => expect(screen.getByText(text)).toBeInTheDocument());
const silent = (text: RegExp) => expect(screen.queryByText(text)).toBeNull();

const MARCHED = { event_type: 'march_ended', code: 'travel.march.arrived', direction: 'north', rounds: 2160 };
const FIXED = {
  event_type: 'bearings_found',
  code: 'travel.bearings.found',
  reason: 'chart',
  at: '0503',
  reckoned: '0702',
};

describe('the direction keys', () => {
  it('choose a direction from anywhere, and say its time and aim', async () => {
    const { user } = await travel(TRAVEL.barrow);
    await user.keyboard('9');
    expect(chosen()).toBe('northeast');
    await heard('Northeast, 6 hours, toward Crow Tor.');
    await user.keyboard('2');
    await heard('South, 6 hours.');
  });

  it('name the route that a march follows', async () => {
    const [north] = TRAVEL.barrow.moves;
    if (north === undefined) throw new Error('The answer has no moves.');
    const moves: MoveView[] = [
      { ...north, direction: 'northeast', to: '0504', follows: 'road', rounds: 960 },
    ];
    const { user } = await travel({ ...TRAVEL.barrow, at: '0404', moves });
    await user.keyboard('9');
    await heard('Northeast, 2 hours 40 minutes, along the Mill Road.');
  });

  it('say why a closed direction is closed, and clear the choice', async () => {
    const [north, ...rest] = TRAVEL.barrow.moves;
    if (north === undefined) throw new Error('The answer has no moves.');
    const shut = [{ code: 'travel.direction.off_map', params: {} }];
    const moves = [{ ...north, open: false, to: null, rejections: shut, forced_rejections: shut }, ...rest];
    const { user } = await travel({ ...TRAVEL.barrow, moves });
    await user.keyboard('2');
    expect(chosen()).toBe('south');
    await user.keyboard('8');
    expect(chosen()).toBe('none');
    await waitFor(() => silent(/^South, 6 hours/));
  });

  it('do nothing under a dialog, or in an encounter', async () => {
    const { user, unmount } = await travel(TRAVEL.barrow);
    act(() => useTableUi.getState().setShortcutsOpen(true));
    await screen.findByRole('dialog');
    await user.keyboard('9');
    expect(chosen()).toBe('none');
    unmount();
    const { user: other } = await travel({ ...TRAVEL.barrow, moves: [] }, 'encounter');
    await other.keyboard('9');
    expect(chosen()).toBe('none');
  });

  it('lose the choice when the game goes on', async () => {
    const table = await travel(TRAVEL.barrow);
    await table.user.keyboard('9');
    expect(chosen()).toBe('northeast');
    answer(table, { ...TRAVEL.barrow, crossed_percent: 33 });
    expect(chosen()).toBe('none');
  });
});

describe('what the stage reads out', () => {
  it('reads a hex that the party comes to, and stays quiet when the page opens', async () => {
    const table = await travel({ ...TRAVEL.barrow, at: '0302' });
    silent(/in sight/);
    answer(table, TRAVEL.barrow, [MARCHED]);
    await heard('Hills. The Barrow, an entrance. Crow Tor in sight, northeast.');
  });

  it('names a town in place of the terrain', async () => {
    const table = await travel(TRAVEL.barrow);
    answer(table, { ...TRAVEL.barrow, at: '0404', town_id: 'mill', entrances: [], landmarks: [] }, [MARCHED]);
    await heard('Millford, a town.');
  });

  it('reads a correction of the map once, with the hex the party is on', async () => {
    const table = await travel(TRAVEL.owed);
    answer(table, TRAVEL.found, [MARCHED, FIXED]);
    const text =
      'The party corrects its map to match the land. Hex 0503 replaces hex 0702 on the map. Forest.';
    await heard(text);
    // The next order says nothing of it. The story has its own line, without the hex the party is on.
    answer(table, { ...TRAVEL.found, crossed_percent: 33 });
    await table.user.keyboard('8');
    await heard('North, 6 hours.');
    silent(/on the map\. Forest\.$/);
  });
});

describe('the map on the stage', () => {
  it('has no moves in an encounter', async () => {
    const { user } = await travel(TRAVEL.barrow, 'encounter');
    const map = screen.getByRole('application');
    act(() => map.focus());
    await user.keyboard('{ArrowRight}');
    await waitFor(() => expect(screen.getByText(/^Hex 0302\./)).toHaveTextContent(/inspect this hex\.$/));
  });
});
