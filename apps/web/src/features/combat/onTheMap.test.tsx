/** An encounter on the map of the country: who is surprised, who follows, the day of the flight, and the ways to run. */
import type { GameState } from '@bxvtt/shared/protocol';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { ShortcutLayer } from '@/app';
import { ActionBar } from '@/ui';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { onHex } from '@/app/testing/views';
import { CombatActions } from './CombatActions';
import { withCompany } from './company.fixtures';
import { EncounterPanel } from './EncounterPanel';
import { resetCombatMemory } from './memory';
import { resetCombatUi } from './state';

type Encounter = NonNullable<GameState['view']['encounter']>;

const SURPRISED = { code: 'encounter.evade.surprised', params: {} };
const NO_COINS = { code: 'encounter.evade.nothing_to_drop', params: { drop: 'treasure' } };

beforeEach(() => {
  resetCombatMemory();
  resetCombatUi();
});

/** The goblins met on a hex, with what a test changes in the encounter and in the game. */
function meeting(change: Partial<Encounter> = {}, shot: Snapshot = fixtureSnapshot('encounter', 'player')) {
  const snapshot = onHex(shot, '0404');
  const { game } = snapshot;
  if (game === null || !game.view.encounter) throw new Error('No encounter in the fixture.');
  Object.assign(game.view.encounter, change);
  const api = createFakeApi();
  api.sendCommand.mockReturnValue(new Promise(() => undefined) as never);
  const table = renderWithTable(
    <>
      <EncounterPanel />
      <ActionBar aria-label="Party actions">
        <CombatActions />
      </ActionBar>
      <ShortcutLayer />
    </>,
    { snapshot, api },
  );
  const sent = () => api.sendCommand.mock.calls.map(([, command]) => command);
  const moveOn = () =>
    act(() => {
      const now = table.store.getState().game;
      if (now === null) throw new Error('No game.');
      table.store.getState().receive({ type: 'game', game: { ...now, revision: now.revision + 1 } });
    });
  return { ...table, sent, moveOn };
}

const cards = () => within(screen.getByRole('list', { name: 'Groups the party meets' }));
const pursued = (groups: Encounter['groups']) => groups.map((group) => ({ ...group, pursuing: true }));
const groups = () => {
  const encounter = fixtureSnapshot('encounter', 'player').game?.view.encounter;
  if (!encounter) throw new Error('No encounter in the fixture.');
  return encounter.groups;
};

async function openFlee(user: { click: (element: Element) => Promise<void> }) {
  await user.click(screen.getByRole('button', { name: 'Flee' }));
  return within(await screen.findByRole('dialog', { name: 'Flee' }));
}

describe('who is surprised', () => {
  it('has a badge by the party and one on each group, and no banner', () => {
    meeting({ party_surprised: true, monsters_surprised: true });
    expect(screen.getByText('The party')).toHaveTextContent('The party Surprised');
    expect(cards().getAllByText('Surprised')).toHaveLength(groups().length);
    expect(screen.queryByText(/sides are surprised|surprises? the party/)).toBeNull();
  });

  it('has none on the side that is not', () => {
    meeting({ party_surprised: false, monsters_surprised: true });
    expect(screen.queryByText('The party')).toBeNull();
    expect(cards().getAllByText('Surprised')).toHaveLength(groups().length);
  });

  it('uses the surprise badge to explain Flee without a tooltip', async () => {
    const { user } = meeting({
      party_surprised: true,
      evade_rejections: { none: [SURPRISED], treasure: [SURPRISED], food: [SURPRISED] },
    });
    const flee = screen.getByRole('button', { name: 'Flee' });
    expect(flee).toHaveAttribute('aria-disabled', 'true');
    expect(flee).toHaveAccessibleDescription('The party is surprised.');
    expect(flee).toHaveAttribute('aria-describedby', screen.getByText('The party').id);
    await user.click(flee);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

describe('encounter choices', () => {
  it('shows the count on a single unnamed creature', () => {
    meeting({
      groups: groups()
        .slice(0, 1)
        .map((group) => ({ ...group, count: 1 })),
    });
    expect(cards().getByText('×1')).toBeVisible();
  });

  it.each([
    ['Talk', 'Choose a speaker'],
    ['Flee', 'How to flee'],
  ])('opens %s from the palette', async (label, list) => {
    const { user } = meeting();
    await user.keyboard('{Control>}k{/Control}');
    const palette = within(await screen.findByRole('dialog', { name: 'Command palette' }));
    await user.type(palette.getByRole('combobox'), label);
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('listbox', { name: list })).toBeVisible();
  });
});

describe('a flight', () => {
  it('shows its day, who follows, and what stops the party, with no control of a chase', () => {
    meeting({ flight_days: 2, groups: pursued(groups()) });
    expect(screen.getByText('Day 2 of the flight')).toBeVisible();
    expect(cards().getAllByText('Pursuing')).toHaveLength(groups().length);
    expect(screen.getByText('If another order takes a round, the party stops running.')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'The party meets' })).toBeVisible();
    for (const name of ['Keep running', 'Turn and fight'])
      expect(screen.queryByRole('button', { name })).toBeNull();
    for (const name of ['Talk', 'Wait', 'Flee', 'Fight'])
      expect(screen.getByRole('button', { name })).toBeVisible();
  });

  it('keeps its day, and nothing of a pursuit, once the pursuers have caught up', () => {
    meeting({ flight_days: 1 });
    expect(screen.getByText('Day 1 of the flight')).toBeVisible();
    expect(screen.queryByText('Pursuing')).toBeNull();
    expect(screen.queryByText(/stops running/)).toBeNull();
  });

  it('has no day before the first', () => {
    meeting({ flight_days: null });
    expect(screen.queryByText(/of the flight/)).toBeNull();
  });
});

describe('the ways to run', () => {
  it('runs with one press, and says what a failure costs', async () => {
    const { user, sent } = meeting();
    const menu = await openFlee(user);
    expect(menu.getAllByRole('option').map((row) => row.textContent)).toEqual([
      'Run',
      'Scatter coins',
      'Drop food',
    ]);
    expect(menu.getByText('A failed attempt to escape can cost the party a day.')).toBeVisible();
    await user.click(menu.getByRole('option', { name: 'Run' }));
    expect(sent()).toEqual([{ command_type: 'evade', drop: 'none' }]);
  });

  it.each([
    ['Scatter coins', 'Scatter coins and run?', 'Each living member loses all their coins.', 'treasure'],
    ['Drop food', 'Drop food and run?', 'Each living member with rations loses one.', 'food'],
  ])('asks before it sends %s', async (row, title, sentence, drop) => {
    const { user, sent } = meeting();
    await user.click((await openFlee(user)).getByRole('option', { name: row }));
    const dialog = await screen.findByRole('alertdialog', { name: title });
    expect(dialog).toHaveTextContent(sentence);
    expect(sent()).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(sent()).toEqual([]);
    await user.click((await openFlee(user)).getByRole('option', { name: row }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: row }));
    expect(sent()).toEqual([{ command_type: 'evade', drop }]);
  });

  it('leaves out a companion whom the referee controls, by name', async () => {
    const { user } = meeting({}, withCompany('encounter', 'player'));
    await user.click((await openFlee(user)).getByRole('option', { name: 'Scatter coins' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'Every living member except Mirel loses all their coins.',
    );
  });

  it('opens Flee when all three ways have different refusals', async () => {
    const { user } = meeting({
      evade_rejections: {
        none: [{ code: 'encounter.evade.caught', params: {} }],
        treasure: [NO_COINS],
        food: [{ code: 'encounter.evade.nothing_to_drop', params: { drop: 'food' } }],
      },
    });
    await user.keyboard('{Shift>}F{/Shift}');
    const menu = within(await screen.findByRole('listbox', { name: 'How to flee' }));
    expect(menu.getByRole('option', { name: /^Run/ })).toHaveTextContent('The pursuers have caught up.');
    expect(menu.getByRole('option', { name: /^Scatter coins/ })).toHaveTextContent('No coins to scatter.');
    expect(menu.getByRole('option', { name: /^Drop food/ })).toHaveTextContent('No rations to drop.');
  });

  it('gives each row its own reason', async () => {
    const { user } = meeting({ evade_rejections: { none: [], treasure: [NO_COINS], food: [] } });
    const menu = await openFlee(user);
    const coins = menu.getByRole('option', { name: /^Scatter coins/ });
    expect(coins).toHaveAttribute('aria-disabled', 'true');
    expect(coins).toHaveTextContent('No coins to scatter.');
    expect(menu.getByRole('option', { name: 'Run' })).not.toHaveAttribute('aria-disabled');
  });

  it('closes the menu and the question when the game moves on', async () => {
    const { user, sent, moveOn } = meeting();
    await openFlee(user);
    moveOn();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Flee' })).toBeNull());
    await user.click((await openFlee(user)).getByRole('option', { name: 'Drop food' }));
    await screen.findByRole('alertdialog');
    moveOn();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    fireEvent.keyDown(window, { key: 't' });
    await screen.findByRole('listbox', { name: 'Choose a speaker' });
    moveOn();
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(sent()).toEqual([]);
  });
});
