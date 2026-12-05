import type { RolledDungeon, StockingLevel } from '@bxvtt/shared/protocol';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixture, fixtureLevel } from '@/map/fixtures/fixtures';
import { KitProvider } from '@/ui/components/KitProvider';
import { StockingView } from './RollDungeon';
import { fromLevelSpec } from '@/map';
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

const outlined = () =>
  document.querySelector('svg[aria-hidden="true"]')?.getAttribute('data-outlined-area') ?? null;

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
