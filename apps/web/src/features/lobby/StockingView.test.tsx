import type { RolledDungeon, StockingLevel } from '@bxvtt/shared/protocol';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixture, fixtureLevel } from '@/map/fixtures/fixtures';
import { KitProvider } from '@/ui/components/KitProvider';
import { StockingView } from './RollDungeon';
import { fromLevelSpec } from '@/map';
import { setApi } from '@/app';
import { useTableUi } from '@/app';
import { resetCatalogCache } from '@/app/rules';
import { createFakeApi } from '@/app/testing/renderWithTable';
import { hasStockingMap, levelSpecOf } from './stocking';

const level1 = fixtureLevel(fixture('showcase-explored'), 'vault', 1);
const level2 = fixtureLevel(fixture('showcase-level2'), 'vault', 2);

/** A level's stocking: one empty room per area, named as the area. */
function stockingLevel(number: number, areas: { id: string; name: string }[]): StockingLevel {
  return {
    number,
    rooms: areas.map((area) => ({
      area_id: area.id,
      name: area.name,
      contents: 'empty',
      monsters: [],
      npc_party: false,
      treasure: false,
      trap_example: null,
      hidden: false,
    })),
  };
}

const rolled: RolledDungeon = {
  document: {
    kind: 'adventure',
    payload: { name: 'The Vault', dungeons: [{ id: 'vault', name: 'The Vault', levels: [level1, level2] }] },
  },
  stocking: {
    setting: { id: 'crypt', name: 'Crypt' },
    dungeon_id: 'vault',
    levels: [stockingLevel(1, level1.areas), stockingLevel(2, level2.areas)],
  },
};

function Harness({ dungeon }: { dungeon: RolledDungeon }) {
  const [levelIndex, setLevelIndex] = useState(0);
  return (
    <KitProvider reducedMotion>
      <StockingView rolled={dungeon} levelIndex={levelIndex} onLevelChange={setLevelIndex} />
    </KitProvider>
  );
}

/** Makes every `max-width` media query match, as on a phone. */
function asPhone() {
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string): MediaQueryList => ({
    matches: query.includes('max-width'),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

/** The room the map outlines, which its outline svg names. Other icons on the page are svgs too. */
const outlined = () =>
  document.querySelector('svg[class*="outline"]')?.getAttribute('data-outlined-area') ?? null;

describe('levelSpecOf', () => {
  it('finds a level of the stocking’s dungeon in the document, and nothing for an unknown level', () => {
    expect(levelSpecOf(rolled, 2)?.areas.map((area) => area.id)).toEqual(level2.areas.map((area) => area.id));
    expect(levelSpecOf(rolled, 7)).toBeNull();
    expect(levelSpecOf({ ...rolled, document: { kind: 'adventure' } }, 1)).toBeNull();
  });
});

describe('the stocking with its map', () => {
  it('makes each row a button that outlines its room, one room at a time', async () => {
    const user = userEvent.setup();
    render(<Harness dungeon={rolled} />);
    expect(screen.getByRole('application', { name: 'Map of level 1' })).toBeInTheDocument();
    const [first, second] = level1.areas;
    if (!first || !second) throw new Error('No areas.');
    const table = screen.getByRole('table');
    const firstButton = within(table).getByRole('button', { name: first.name });
    const secondButton = within(table).getByRole('button', { name: second.name });
    expect(firstButton).toHaveAttribute('aria-pressed', 'false');
    expect(outlined()).toBeNull();

    await user.click(firstButton);
    expect(firstButton).toHaveAttribute('aria-pressed', 'true');
    expect(firstButton.closest('tr')).toHaveAttribute('aria-selected', 'true');
    expect(outlined()).toBe(first.id);

    await user.click(secondButton);
    expect(firstButton).toHaveAttribute('aria-pressed', 'false');
    expect(secondButton).toHaveAttribute('aria-pressed', 'true');
    expect(outlined()).toBe(second.id);
  });

  it('draws the other level, with no room chosen, when the level changes', async () => {
    const user = userEvent.setup();
    render(<Harness dungeon={rolled} />);
    const first = level1.areas[0];
    if (!first) throw new Error('No area.');
    await user.click(within(screen.getByRole('table')).getByRole('button', { name: first.name }));
    await user.click(screen.getByRole('radio', { name: 'Level 2' }));
    expect(screen.getByRole('application', { name: 'Map of level 2' })).toBeInTheDocument();
    expect(outlined()).toBeNull();
    const buttons = within(screen.getByRole('table')).getAllByRole('button', { pressed: false });
    expect(buttons).toHaveLength(level2.areas.length);
  });

  it('shows the plain table without the map when the document lacks the level', () => {
    render(<Harness dungeon={{ ...rolled, document: { kind: 'adventure' } }} />);
    expect(screen.queryByRole('application')).toBeNull();
    expect(within(screen.getByRole('table')).queryAllByRole('button')).toHaveLength(0);
  });

  it("shows the plain table, and no broken step, when the map can't draw a level of the document", () => {
    // A level without its wandering check, which the map's builder reads.
    const { wandering: _wandering, ...broken } = level1;
    const dungeon: RolledDungeon = {
      ...rolled,
      document: {
        kind: 'adventure',
        payload: {
          name: 'The Vault',
          dungeons: [{ id: 'vault', name: 'The Vault', levels: [broken, level2] }],
        },
      },
    };
    expect(() => fromLevelSpec(broken as typeof level1, { dungeonId: 'vault' })).toThrow();
    expect(hasStockingMap(dungeon)).toBe(false);
    render(<Harness dungeon={dungeon} />);
    expect(screen.queryByRole('application')).toBeNull();
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(level1.areas.length + 1);
    expect(within(screen.getByRole('table')).queryAllByRole('button')).toHaveLength(0);
  });

  it('opens on the rooms tab on a phone, and choosing a room shows it on the map', async () => {
    asPhone();
    const user = userEvent.setup();
    render(<Harness dungeon={rolled} />);
    expect(screen.getByRole('tab', { name: 'Rooms' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('application')).toBeNull();
    const second = level1.areas[1];
    if (!second) throw new Error('No area.');
    await user.click(
      within(screen.getByRole('list', { name: 'Level 1' })).getByRole('button', { name: second.name }),
    );
    expect(screen.getByRole('tab', { name: 'Map' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('application', { name: 'Map of level 1' })).toBeInTheDocument();
    expect(outlined()).toBe(second.id);
  });
});

describe('the setting line', () => {
  it('names the setting of a dungeon with its own name, and is left out when the name is the setting', () => {
    const { unmount } = render(<Harness dungeon={rolled} />);
    expect(screen.getByText('Crypt', { exact: true })).toBeVisible();
    unmount();
    const named = {
      ...rolled,
      document: { ...rolled.document, payload: { ...(rolled.document.payload as object), name: 'Crypt' } },
    } as RolledDungeon;
    render(<Harness dungeon={named} />);
    expect(screen.queryByText('Crypt', { exact: true })).toBeNull();
  });
});

describe('the wandering line', () => {
  beforeEach(() => {
    resetCatalogCache();
    useTableUi.getState().reset();
  });

  /** The rolled dungeon with its two levels' wandering checks replaced. */
  function withWandering(
    first: object,
    second: object = { chance_in_six: 1, interval_turns: 2, table: null },
  ) {
    return {
      ...rolled,
      document: {
        kind: 'adventure',
        payload: {
          name: 'The Vault',
          dungeons: [
            {
              id: 'vault',
              name: 'The Vault',
              levels: [
                { ...level1, wandering: first },
                { ...level2, wandering: second },
              ],
            },
          ],
        },
      },
    } as RolledDungeon;
  }

  function stubStandardTable(failure = false) {
    const api = createFakeApi();
    api.rules.mockImplementation((path: string) =>
      failure
        ? Promise.reject(new Error('bxapi is down.'))
        : Promise.resolve({ id: `table-for-${path.slice(-1)}`, label: 'Level', rows: [] }),
    );
    setApi(api);
    return api;
  }

  it('says how often the level checks, and links the standard table that bxapi names for it', async () => {
    const api = stubStandardTable();
    const user = userEvent.setup();
    useTableUi.getState().reset();
    render(<Harness dungeon={withWandering({ chance_in_six: 1, interval_turns: 2, table: null })} />);
    const link = await screen.findByRole('button', { name: 'standard table for dungeon level 1' });
    expect(link.closest('p')).toHaveTextContent(
      'Wandering monsters: 1 in 6 every 2 turns, from the standard table for dungeon level 1.',
    );
    expect(api.rules).toHaveBeenCalledWith('encounter-table?level_number=1');
    await waitFor(() => expect(api.rules).toHaveBeenCalledTimes(1));
    await user.click(link);
    await waitFor(() =>
      expect(useTableUi.getState().compendiumEntry).toEqual({
        kind: 'tables',
        id: 'encounters/wandering-table-for-1',
      }),
    );
  });

  it('follows the level that is shown, and says every turn at an interval of 1', async () => {
    stubStandardTable();
    const user = userEvent.setup();
    render(
      <Harness
        dungeon={withWandering(
          { chance_in_six: 1, interval_turns: 2, table: null },
          { chance_in_six: 2, interval_turns: 1, table: null },
        )}
      />,
    );
    await user.click(screen.getByRole('radio', { name: 'Level 2' }));
    const link = await screen.findByRole('button', { name: 'standard table for dungeon level 2' });
    expect(link.closest('p')).toHaveTextContent(
      'Wandering monsters: 2 in 6 every turn, from the standard table for dungeon level 2.',
    );
  });

  it('opens the wandering tables when bxapi’s answer for the level failed', async () => {
    stubStandardTable(true);
    const user = userEvent.setup();
    useTableUi.getState().reset();
    render(<Harness dungeon={withWandering({ chance_in_six: 1, interval_turns: 2, table: null })} />);
    await user.click(await screen.findByRole('button', { name: 'standard table for dungeon level 1' }));
    expect(useTableUi.getState().compendiumEntry).toEqual({ kind: 'tables', id: 'encounters/wandering' });
  });

  it('says there are no wandering monsters with checks off, and links and asks for no table', async () => {
    const api = stubStandardTable();
    render(
      <Harness
        dungeon={withWandering({ chance_in_six: 1, interval_turns: 2, enabled: false, table: null })}
      />,
    );
    expect(await screen.findByText('No wandering monsters on this level.')).toBeVisible();
    expect(screen.queryByRole('button', { name: /standard table/ })).toBeNull();
    expect(api.rules).not.toHaveBeenCalled();
  });

  it('still prints the check line for a chance of 0', async () => {
    stubStandardTable();
    render(<Harness dungeon={withWandering({ chance_in_six: 0, interval_turns: 2, table: null })} />);
    const link = await screen.findByRole('button', { name: 'standard table for dungeon level 1' });
    expect(link.closest('p')).toHaveTextContent(
      'Wandering monsters: 0 in 6 every 2 turns, from the standard table for dungeon level 1.',
    );
    expect(screen.queryByText('No wandering monsters on this level.')).toBeNull();
  });

  it('says nothing about a standard table for a level with a table of its own, and asks for none', async () => {
    const api = stubStandardTable();
    render(
      <Harness
        dungeon={withWandering({
          chance_in_six: 1,
          interval_turns: 2,
          table: { id: 'own', label: 'The cellars', rows: [] },
        })}
      />,
    );
    await screen.findByRole('radio', { name: 'Level 2' });
    expect(screen.queryByText(/Wandering monsters/)).toBeNull();
    expect(screen.queryByText('No wandering monsters on this level.')).toBeNull();
    expect(api.rules).not.toHaveBeenCalled();
  });

  it('says nothing for a level whose document lacks the wandering settings', async () => {
    const api = stubStandardTable();
    const dungeon = withWandering({ chance_in_six: 1, interval_turns: 2, table: null });
    const payload = dungeon.document['payload'] as { dungeons: { levels: Record<string, unknown>[] }[] };
    for (const level of payload.dungeons[0]?.levels ?? []) delete level['wandering'];
    render(<Harness dungeon={dungeon} />);
    await screen.findByRole('radio', { name: 'Level 2' });
    expect(screen.queryByText(/wandering monsters/i)).toBeNull();
    expect(api.rules).not.toHaveBeenCalled();
  });
});
