import type { MoveView, TravelView } from '@bxvtt/shared/bxapi';
import type { GameEvent } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ShortcutLayer, useMapBus, useTableUi } from '@/app';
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
function answer(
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

  it("do nothing behind a hex's details or its menu", async () => {
    const { user } = await travel(TRAVEL.barrow);
    act(() => screen.getByRole('application').focus());
    await user.keyboard('{ArrowRight}{Shift>}{F10}{/Shift}');
    await screen.findByRole('menu');
    await user.keyboard('2');
    expect(chosen()).toBe('none');
    await user.click(screen.getByRole('menuitem', { name: 'Inspect' }));
    await screen.findByRole('dialog', { name: 'Hex 0302 · Hills' });
    await user.keyboard('2');
    expect(chosen()).toBe('none');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.keyboard('2');
    expect(chosen()).toBe('south');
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

describe('what others do', () => {
  it('is read out once: the map reads the hex and the correction, and the story leaves them to it', async () => {
    const table = await travel(TRAVEL.owed);
    const reached = {
      event_type: 'hex_entered',
      code: 'travel.hex.entered',
      at: '0503',
      terrain: 'forest',
      name: '',
      first: true,
    };
    answer(table, TRAVEL.found, [FIXED, reached], 'someone-else');
    await heard(
      'The party corrects its map to match the land. Hex 0503 replaces hex 0702 on the map. Forest.',
    );
    const regions = [...document.querySelectorAll('[aria-live], [role="status"], [role="alert"]')];
    const said = regions.map((region) => region.textContent ?? '').filter((text) => text !== '');
    expect(said.filter((text) => /corrects its map|forest/i.test(text))).toHaveLength(1);
  });
});

describe('the lists of keys and acts', () => {
  it('has the keys of the map, with what Enter does on the hex of the cursor', async () => {
    const { user } = await travel(TRAVEL.barrow);
    act(() => screen.getByRole('application').focus());
    await user.keyboard('{ArrowRight}?');
    const list = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    const keys = (label: string) =>
      within(list).getByText(label).closest('div')?.querySelector('dd')?.textContent;
    expect(keys('Choose this direction')).toMatch(/Enter/);
    expect(keys('Hex menu')).toMatch(/Shift.*F10/);
    expect(keys('Pan the map')).toMatch(/H.*Shift.*Arrow keys/);
    expect(keys('Northeast')).toBe('9');
  });

  it('has the map and the directions in the command palette, with why a direction is closed', async () => {
    const [north, ...rest] = TRAVEL.barrow.moves;
    if (north === undefined) throw new Error('The answer has no moves.');
    const shut = [{ code: 'travel.direction.off_map', params: {} }];
    const moves = [{ ...north, open: false, to: null, rejections: shut, forced_rejections: shut }, ...rest];
    const { user } = await travel({ ...TRAVEL.barrow, moves });
    const open = async () => {
      await user.keyboard('{Control>}k{/Control}');
      return screen.findByRole('dialog');
    };
    const palette = await open();
    for (const name of [
      'Select',
      'Pan the map',
      'Zoom in',
      'Zoom out',
      'Fit the map',
      'Centre on the party',
      'Hex menu',
    ])
      expect(within(palette).getByRole('option', { name: new RegExp(`^${name}`) })).toBeInTheDocument();
    const closed = within(palette).getByRole('option', { name: /^North(?!e|w)/ });
    expect(closed).toHaveAttribute('aria-disabled', 'true');
    expect(closed).toHaveAccessibleDescription(/\w/);
    await user.click(within(palette).getByRole('option', { name: /^Southwest/ }));
    expect(chosen()).toBe('southwest');
    await user.click(within(await open()).getByRole('option', { name: /^Inspect a hex/ }));
    expect(await screen.findByRole('dialog', { name: 'Hex 0202 · Hills' })).toBeInTheDocument();
  });

  it('says in the command palette that a blank hex has nothing to inspect', async () => {
    const { user } = await travel(TRAVEL.barrow);
    const option = async () => {
      await user.keyboard('{Control>}k{/Control}');
      return within(await screen.findByRole('dialog')).getByRole('option', { name: /^Inspect a hex/ });
    };
    expect(await option()).not.toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    act(() => screen.getByRole('application').focus());
    await user.keyboard('{ArrowDown>3/}');
    const blank = await option();
    expect(blank).toHaveAttribute('aria-disabled', 'true');
    expect(blank).toHaveAccessibleDescription('Unknown hex');
  });

  it.each([true, false])(
    "leaves its tools alone behind a hex's details, with a referee: %s",
    async (referee) => {
      const { user, store } = await travel(TRAVEL.barrow);
      if (!referee)
        act(() => {
          const { table } = store.getState();
          if (table !== null) store.setState({ table: { ...table, kind: 'no_referee' } });
        });
      act(() => screen.getByRole('application').focus());
      await user.keyboard('{Enter}');
      await screen.findByRole('dialog', { name: 'Hex 0202 · Hills' });
      await user.keyboard('h');
      expect(useMapBus.getState().tool).toBe('select');
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await user.keyboard('h');
      expect(useMapBus.getState().tool).toBe('pan');
    },
  );

  it.each([true, false])('takes H and V for its tools, with a referee: %s', async (referee) => {
    const { user, store } = await travel(TRAVEL.barrow);
    if (!referee)
      act(() => {
        const { table } = store.getState();
        if (table !== null) store.setState({ table: { ...table, kind: 'no_referee' } });
      });
    await user.keyboard('h');
    expect(useMapBus.getState().tool).toBe('pan');
    await user.keyboard('v');
    expect(useMapBus.getState().tool).toBe('select');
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
