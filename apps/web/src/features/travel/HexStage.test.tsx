import type { MoveView } from '@bxvtt/shared/bxapi';
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useTableUi } from '@/app';
import { installCanvas, TRAVEL } from '@/hexmap/testSupport';
import { useDirectionChoice } from './direction';
import { answer, travel } from './testSupport';

let canvas: ReturnType<typeof installCanvas>;

beforeEach(() => {
  canvas = installCanvas();
  useDirectionChoice.setState({ key: null, direction: null });
});

afterEach(() => canvas.restore());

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
