import type { TravelView } from '@bxvtt/shared/bxapi';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useCombatStage, useTableUi } from '@/app';
import type { FakeApi } from '@/app/testing/renderWithTable';
import { pileView } from '@/app/testing/views';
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
    await user.click(block().getByRole('button', { name: 'Enter the Barrow' }));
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

  it('enters a town by its button', async () => {
    const { user, api } = await travel(TOWN);
    hold(api);
    await user.click(block().getByRole('button', { name: 'Enter town' }));
    expect(sent(api)).toEqual([{ command_type: 'enter_town' }]);
  });

  it('enters a town on Shift R', async () => {
    const { user, api } = await travel(TOWN);
    hold(api);
    await user.keyboard('{Shift>}R{/Shift}');
    expect(sent(api)).toEqual([{ command_type: 'enter_town' }]);
  });

  it('leaves dropped goods to the summary of a fight while that is open', async () => {
    const { user } = await travel(TRAVEL.barrow, 'traveling', (snapshot) => {
      if (snapshot.game === null) throw new Error('The fixture has no game.');
      snapshot.game.view.piles = { pile: pileView({ coins_gp_value: 5 }) };
    });
    const pickUp = () => block().queryByRole('button', { name: /^Pick up/ });
    const listed = async () => {
      await user.keyboard('{Control>}k{/Control}');
      const palette = await screen.findByRole('dialog', { name: 'Command palette' });
      const found = within(palette).queryByRole('option', { name: /^Pick up dropped goods/ }) !== null;
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      return found;
    };
    expect(pickUp()).toBeInTheDocument();
    expect(await listed()).toBe(true);
    act(() => useCombatStage.setState({ aftermath: <p>The fight is over.</p> }));
    expect(pickUp()).toBeNull();
    expect(await listed()).toBe(false);
    act(() => useCombatStage.setState({ aftermath: null }));
    expect(pickUp()).toBeInTheDocument();
  });

  it('lists an act that is off, with its reason, in the palette and in the list of keys', async () => {
    const shut = [{ code: 'travel.party.immobile', params: {} }];
    const { user, api } = await travel({ ...TOWN, enter_town_rejections: shut });
    hold(api);
    await user.keyboard('{Control>}k{/Control}');
    const palette = await screen.findByRole('dialog', { name: 'Command palette' });
    const option = within(palette).getByRole('option', { name: /^Enter town/ });
    expect(option).toHaveAttribute('aria-disabled', 'true');
    const reason = document.getElementById(option.getAttribute('aria-describedby') ?? '')?.textContent ?? '';
    expect(reason).not.toBe('');
    for (const name of ['Light', 'More', 'Direction', 'Force march'])
      expect(within(palette).getByRole('option', { name: new RegExp(`^${name}`) })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.keyboard('?');
    const list = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(list).getByText('Enter town')).toHaveTextContent(reason);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.keyboard('{Shift>}R{/Shift}');
    expect(sent(api)).toEqual([]);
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

  it('keeps its acts off during an encounter, and says why', async () => {
    await travel({ ...TRAVEL.barrow, moves: [] }, 'encounter');
    const enter = block().getByRole('button', { name: 'Enter the Barrow' });
    expect(enter).toHaveAttribute('aria-disabled', 'true');
    expect(enter).toHaveAccessibleDescription('The party is in an encounter.');
  });

  it('gives the address of a hex that the map lacks once', async () => {
    const hexes = TRAVEL.barrow.chart.hexes.filter(({ at }) => at !== TRAVEL.barrow.at);
    await travel({ ...TRAVEL.barrow, chart: { ...TRAVEL.barrow.chart, hexes } });
    expect(block().getAllByText(/0202/)).toHaveLength(1);
  });

  it('stands in a column named for the place, and not for a room', async () => {
    await travel(TRAVEL.barrow);
    expect(screen.getByRole('complementary', { name: 'Place and story' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Collapse the place and story' })).toBeInTheDocument();
  });
});

describe('the bar over the map on a phone', () => {
  it('counts what is here and opens it', async () => {
    onPhone();
    const { user, api } = await travel(TRAVEL.barrow);
    hold(api);
    const bar = screen.getByRole('button', { name: 'Hills, hex 0202, 1 thing here' });
    expect(bar).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Enter the Barrow' })).toBeNull();
    await user.click(bar);
    expect(bar).toHaveAttribute('aria-expanded', 'true');
    expect(bar).toHaveAccessibleName('Hex 0202, 1 thing here');
    expect(bar).not.toHaveTextContent('Hills');
    await user.click(screen.getByRole('button', { name: 'Enter the Barrow' }));
    await waitFor(() => expect(sent(api)).toHaveLength(1));
  });

  it('shows the terrain once and opens its rules from the expanded bar', async () => {
    onPhone();
    const { user } = await travel(TOWN);
    const bar = screen.getByRole('button', { name: 'Millford, Settled land, hex 0404, 1 thing here' });
    await user.click(bar);
    expect(bar).toHaveAccessibleName('Millford, hex 0404, 1 thing here');
    expect(bar).toHaveTextContent('Millford · Hex 0404');
    await user.click(screen.getByRole('button', { name: 'Settled land, rules' }));
    expect(useTableUi.getState()).toMatchObject({
      compendiumOpen: true,
      compendiumEntry: { kind: 'rules', id: 'settled' },
    });
  });

  it('closes on Escape, and makes way for the card about resting', async () => {
    onPhone();
    const { user } = await travel(TRAVEL.barrow);
    const bar = screen.getByRole('button', { name: /^Hills, hex 0202/ });
    await user.click(bar);
    await user.keyboard('{Escape}');
    expect(bar).toHaveAttribute('aria-expanded', 'false');
    await user.click(bar);
    await user.keyboard('z');
    expect(await screen.findByRole('region', { name: 'Rest' })).toBeInTheDocument();
    expect(bar).toHaveAttribute('aria-expanded', 'false');
    await user.click(bar);
    expect(bar).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Rest' })).toBeNull());
  });
});
