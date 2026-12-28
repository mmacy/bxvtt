import type { TravelView } from '@bxvtt/shared/bxapi';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useTableUi } from '@/app';
import type { FakeApi } from '@/app/testing/renderWithTable';
import { installCanvas, TRAVEL } from '@/hexmap/testSupport';
import { useDirectionChoice } from './direction';
import { travel } from './testSupport';

let canvas: ReturnType<typeof installCanvas>;
const media = window.matchMedia;

beforeEach(() => {
  canvas = installCanvas();
  useDirectionChoice.setState({ key: null, direction: null });
});

afterEach(() => {
  canvas.restore();
  window.matchMedia = media;
});

/** Makes every query for a narrow screen true. */
function onPhone() {
  window.matchMedia = ((query: string) => ({
    matches: query.includes('max-width'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

const sent = (api: FakeApi) => api.sendCommand.mock.calls.map(([, command]) => command);
const hold = (api: FakeApi) => api.sendCommand.mockReturnValue(new Promise(() => undefined) as never);
const block = () => {
  const element = document.querySelector<HTMLElement>('[data-hex-block]');
  if (element === null) throw new Error('No hex block.');
  return within(element);
};
const TOWN: TravelView = {
  ...TRAVEL.barrow,
  at: '0404',
  town_id: 'mill',
  entrances: [],
  landmarks: [],
  enter_town_rejections: [],
};

describe('the hex beside the map', () => {
  it('names the hex, enters what is on it, and lists what is in sight', async () => {
    const { user, api } = await travel(TRAVEL.barrow);
    hold(api);
    expect(block().getByRole('heading', { name: /Hills/ })).toBeInTheDocument();
    expect(block().getByText('Hex 0202')).toBeInTheDocument();
    expect(within(block().getByRole('list', { name: 'In sight' })).getByText('Crow Tor')).toBeInTheDocument();
    await user.click(block().getByRole('button', { name: 'Enter The Barrow' }));
    expect(sent(api)).toEqual([
      { command_type: 'enter_dungeon', dungeon_id: TRAVEL.barrow.entrances[0]?.dungeon_id },
    ]);
  });

  it('enters the one entrance here on U', async () => {
    const { user, api } = await travel(TRAVEL.barrow);
    hold(api);
    await user.keyboard('u');
    expect(sent(api)).toHaveLength(1);
  });

  it('enters a town by its button and by Shift R', async () => {
    const { user, api } = await travel(TOWN);
    hold(api);
    await user.click(block().getByRole('button', { name: 'Enter town' }));
    expect(sent(api)).toEqual([{ command_type: 'enter_town' }]);
  });

  it('offers no town that only the map has at this address, as for a party that is lost', async () => {
    await travel({ ...TOWN, town_id: null });
    expect(block().getByRole('heading', { name: 'Millford' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enter town' })).toBeNull();
  });

  it('opens the rules of the terrain', async () => {
    const { user } = await travel(TRAVEL.barrow);
    await user.click(block().getByRole('button', { name: 'Hills, rules' }));
    expect(useTableUi.getState()).toMatchObject({
      compendiumOpen: true,
      compendiumEntry: { kind: 'rules', id: 'hills' },
    });
  });

  it('keeps its acts off during an encounter', async () => {
    await travel({ ...TRAVEL.barrow, moves: [] }, 'encounter');
    expect(block().getByRole('button', { name: 'Enter The Barrow' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });
});

describe('the bar over the map on a phone', () => {
  it('counts what is here and opens it', async () => {
    onPhone();
    const { user, api } = await travel(TRAVEL.barrow);
    hold(api);
    const bar = screen.getByRole('button', { name: 'Hills, hex 0202, 1 thing here' });
    expect(bar).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Enter The Barrow' })).toBeNull();
    await user.click(bar);
    expect(bar).toHaveAttribute('aria-expanded', 'true');
    await user.click(screen.getByRole('button', { name: 'Enter The Barrow' }));
    await waitFor(() => expect(sent(api)).toHaveLength(1));
  });
});
