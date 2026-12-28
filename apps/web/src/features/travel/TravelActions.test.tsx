import type { TravelView } from '@bxvtt/shared/bxapi';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useTableUi } from '@/app';
import type { FakeApi } from '@/app/testing/renderWithTable';
import { installCanvas, TRAVEL } from '@/hexmap/testSupport';
import { useDirectionChoice } from './direction';
import { answer, travel } from './testSupport';

let canvas: ReturnType<typeof installCanvas>;

beforeEach(() => {
  canvas = installCanvas();
  useDirectionChoice.setState({ key: null, direction: null });
});

afterEach(() => canvas.restore());

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const line = () => {
  const element = document.querySelector<HTMLElement>('[data-march-line]');
  if (element === null) throw new Error('No march line.');
  return element;
};
const sent = (api: FakeApi) => api.sendCommand.mock.calls.map(([, command]) => command);
/** Never answers, so the order stays on its way. */
const hold = (api: FakeApi) => api.sendCommand.mockReturnValue(new Promise(() => undefined) as never);

describe('the march', () => {
  it('goes in the chosen direction, with its time and aim over the actions', async () => {
    const { user, api } = await travel(TRAVEL.barrow);
    hold(api);
    expect(button('March')).toHaveAttribute('aria-disabled', 'true');
    expect(within(line()).getAllByText('No direction chosen.')).toHaveLength(1);
    await user.keyboard('9');
    expect(line()).toHaveTextContent('6 hours · toward Crow Tor');
    expect(button('Direction, Northeast')).toBeInTheDocument();
    expect(
      within(line()).getByRole('img', {
        name: "Day's march. 4 hours marched, 4 hours left. 4 hours more by forced march. 6 hours at this pace.",
      }),
    ).toBeInTheDocument();
    // A screen reader hears what each order comes to. The line over the actions has it for the eye.
    expect(button('March')).toHaveAccessibleDescription(
      /^6 hours at this pace\. The crossing won't fit in today/,
    );
    expect(button('Force march')).toHaveAccessibleDescription(/fits in a forced march\.$/);
    await user.keyboard('g');
    expect(sent(api)).toEqual([{ command_type: 'travel', direction: 'northeast', forced: false }]);
  });

  it('forces a march by its own button, and says what that can cost', async () => {
    const { user, api } = await travel(TRAVEL.barrow);
    hold(api);
    const cost = 'The party owes a full day of rest if it goes beyond the day’s march.';
    expect(line()).not.toHaveTextContent(cost);
    await user.keyboard('2');
    expect(line()).toHaveTextContent(cost);
    await user.click(button('Force march'));
    expect(sent(api)).toEqual([{ command_type: 'travel', direction: 'south', forced: true }]);
  });

  it('is off with its reason once the day is spent, while a forced march can go', async () => {
    const { user, api } = await travel(TRAVEL.crossing);
    hold(api);
    await user.keyboard('2');
    const march = button('March');
    expect(march).toHaveAttribute('aria-disabled', 'true');
    const ids = march.getAttribute('aria-describedby')?.split(' ') ?? [];
    const reason = ids.map((id) => document.getElementById(id)).find((part) => line().contains(part)) ?? null;
    expect(reason?.textContent).toBeTruthy();
    expect(march).not.toHaveAccessibleDescription(/at this pace/);
    expect(button('Force march')).not.toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('g');
    expect(sent(api)).toEqual([]);
  });

  it('is off once for both orders where the reason is the same', async () => {
    const heavy = [{ code: 'travel.party.immobile', params: {} }];
    const view: TravelView = {
      ...TRAVEL.barrow,
      moves: TRAVEL.barrow.moves.map((move) => ({
        ...move,
        rounds: null,
        rejections: heavy,
        forced_rejections: heavy,
      })),
    };
    const { user } = await travel(view);
    await user.keyboard('2');
    expect(line().querySelectorAll('[id^="march-"]')).toHaveLength(1);
    expect(button('March').getAttribute('aria-describedby')).toBe(
      button('Force march').getAttribute('aria-describedby'),
    );
    expect(line()).not.toHaveTextContent('at this pace');
  });

  it('opens the directions on G with none chosen, and sends nothing for a closed one', async () => {
    const shut = [{ code: 'travel.direction.off_map', params: {} }];
    const [north, ...rest] = TRAVEL.barrow.moves;
    if (north === undefined) throw new Error('The answer has no moves.');
    const view = {
      ...TRAVEL.barrow,
      moves: [
        { ...north, open: false, to: null, rounds: null, rejections: shut, forced_rejections: shut },
        ...rest,
      ],
    };
    const { user, api } = await travel(view);
    hold(api);
    await user.keyboard('8');
    await user.keyboard('g');
    expect(sent(api)).toEqual([]);
    const menu = await screen.findByRole('menu');
    const items = within(menu).getAllByRole('menuitem');
    expect(items).toHaveLength(6);
    expect(items[0]).toHaveAttribute('aria-disabled', 'true');
    expect(items[1]).toHaveTextContent('6 hours · toward Crow Tor');
    await user.click(within(menu).getByRole('menuitem', { name: /^South(?!east|west)/ }));
    expect(button('Direction, South')).toBeInTheDocument();
  });

  it('lists G by what it does next', async () => {
    const { user } = await travel(TRAVEL.barrow);
    const labelled = async (label: string) => {
      await user.keyboard('?');
      const list = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
      const keys = within(list)
        .getAllByText(label)
        .map((term) => term.closest('div')?.querySelector('dd')?.textContent);
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      return keys;
    };
    expect(await labelled('Direction')).toEqual(['G']);
    await user.keyboard('9');
    expect(await labelled('March')).toEqual(['G']);
  });

  it("starts the menu on the last march's direction", async () => {
    const table = await travel(TRAVEL.barrow);
    answer(table, { ...TRAVEL.barrow, crossed_percent: 33 }, [
      { event_type: 'march_ended', code: 'travel.march.underway', direction: 'southwest', rounds: 1440 },
    ]);
    await table.user.keyboard('g');
    await waitFor(() => expect(screen.getByRole('menuitem', { name: /^Southwest/ })).toHaveFocus());
  });

  it('closes the directions when a friend moves the game on', async () => {
    const table = await travel(TRAVEL.barrow);
    await table.user.keyboard('g');
    expect(await screen.findByRole('menu')).toBeInTheDocument();
    answer(table, { ...TRAVEL.barrow, crossed_percent: 33 });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it("tells a person who isn't the caller why they can't march, and still lets them choose", async () => {
    const { user, api } = await travel(TRAVEL.barrow, 'traveling', (snapshot) => {
      snapshot.table.settings.party_control = 'caller';
      snapshot.table.settings.caller_user_id = null;
    });
    hold(api);
    await user.keyboard('9');
    expect(line()).toHaveTextContent('6 hours · toward Crow Tor');
    expect(button('March')).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('g');
    expect(sent(api)).toEqual([]);
  });

  it("names the caller once at a table with a referee, and gives the buttons the caller's name as their reason", async () => {
    const { user } = await travel(TRAVEL.barrow, 'traveling', (snapshot) => {
      snapshot.table.settings.party_control = 'caller';
      const other = snapshot.table.members.find(({ user_id }) => user_id !== snapshot.user.id);
      if (other === undefined) throw new Error('The fixture has one person.');
      snapshot.table.settings.caller_user_id = other.user_id;
    });
    await user.keyboard('9');
    const said = screen
      .getAllByText(/ is the caller\.$/)
      .filter((part) => part.closest('.visually-hidden, [hidden]') === null);
    expect(said).toHaveLength(1);
    for (const name of ['March', 'Force march'])
      expect(button(name)).toHaveAccessibleDescription(/^\S+ is the caller\.$/);
  });

  it('gives no time for a march whose time the game leaves out', async () => {
    const moves = TRAVEL.barrow.moves.map((move) => ({ ...move, rounds: null }));
    const { user } = await travel({ ...TRAVEL.barrow, moves });
    await user.keyboard('9');
    expect(button('Direction, Northeast')).toBeInTheDocument();
    expect(line()).toHaveTextContent('toward Crow Tor');
    expect(line()).not.toHaveTextContent('No time');
  });

  it('takes no time for a crossing that is done', async () => {
    const moves = TRAVEL.barrow.moves.map((move) => ({ ...move, rounds: 0 }));
    const { user } = await travel({ ...TRAVEL.barrow, moves });
    await user.keyboard('2');
    expect(line()).toHaveTextContent('No time');
  });

  it('does nothing by key under a dialog', async () => {
    const { user, api } = await travel(TRAVEL.barrow);
    hold(api);
    await user.keyboard('9');
    act(() => useTableUi.getState().setShortcutsOpen(true));
    await screen.findByRole('dialog');
    await user.keyboard('g');
    expect(sent(api)).toEqual([]);
  });
});

describe('the camp', () => {
  it('opens the rest card, with the days that the party has marched', async () => {
    const { user } = await travel(TRAVEL.lost);
    await user.click(button('Rest'));
    const card = await screen.findByRole('region', { name: 'Rest' });
    expect(within(card).getByText('Marching days since rest').parentElement).toHaveTextContent(/5$/);
  });

  it('shows a rest that the party owes in the top bar, in every mode', async () => {
    const { unmount } = await travel(TRAVEL.barrow);
    expect(screen.queryByText('Rest owed')).toBeNull();
    unmount();
    const owed = await travel(TRAVEL.owed);
    expect(screen.getByText('Rest owed').closest('header')).toBeInTheDocument();
    owed.unmount();
    await travel({ ...TRAVEL.owed, moves: [] }, 'encounter');
    expect(screen.getByText('Rest owed').closest('header')).toBeInTheDocument();
  });

  it('opens Light in the menu on T, with what the party can light', async () => {
    const { user } = await travel(TRAVEL.barrow, 'traveling', (snapshot) => {
      if (snapshot.game === null) throw new Error('The fixture has no game.');
      snapshot.game.commands.push({
        command_type: 'light_source',
        kind: 'play',
        class: 'member',
        member_field: 'character_id',
      });
    });
    await user.keyboard('t');
    await waitFor(() => expect(screen.getAllByRole('menu')).toHaveLength(2));
    await waitFor(() => expect(document.activeElement).toHaveTextContent(/torch/i));
  });
});
