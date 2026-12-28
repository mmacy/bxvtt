import { BxvttProblemError } from '@bxvtt/shared/client';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompendiumEntry } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable, type FakeApi } from '@/app/testing/renderWithTable';
import { onHex, travelView } from '@/app/testing/views';
import { resetBookStore } from './bookStore';
import { resetFullCatalogs } from './catalogs';
import { Compendium } from './Compendium';
import rules from './fixtures/rules.json';
import { useIndexState } from './indexState';

type Lists = Record<string, unknown[]>;
type Entries = Record<string, Record<string, unknown>>;

const lists: Lists = {
  classes: rules.classes,
  spells: rules.spells,
  monsters: rules.monsters,
  equipment: rules.equipment,
  'magic-items': rules.magicItems,
  languages: rules.languages,
  tables: rules.tableNames,
  commands: [
    { command_type: 'search', kind: 'play', allowed_modes: ['exploring'], summary: 'Search.' },
    { command_type: 'enter_dungeon', kind: 'play', allowed_modes: ['town', 'traveling'], summary: 'Enter.' },
    { command_type: 'enter_town', kind: 'play', allowed_modes: ['traveling'], summary: 'Enter.' },
    { command_type: 'move_party', kind: 'play', allowed_modes: ['exploring'], summary: 'Move.' },
    { command_type: 'grant_coins', kind: 'referee', allowed_modes: ['town', 'exploring'], summary: 'Grant.' },
  ],
};
const fullCatalogs: Record<string, unknown[]> = {
  classes: Object.values(rules.classDetails),
  spells: Object.values(rules.spellDetails),
  monsters: Object.values(rules.monsterDetails),
  equipment: Object.values(rules.equipmentDetails),
  'magic-items': Object.values(rules.magicItemDetails),
};
const entries: Entries = {
  classes: rules.classDetails,
  spells: rules.spellDetails,
  monsters: rules.monsterDetails,
  equipment: rules.equipmentDetails,
  'magic-items': rules.magicItemDetails,
  tables: rules.tables,
};

/** Answers the rules routes from the captured catalogs, like the server does. */
function stubRules(api: FakeApi, overrides: Record<string, () => unknown> = {}) {
  api.fullCatalog.mockImplementation(((name: string) => {
    const items = fullCatalogs[name] ?? [];
    return Promise.resolve({ catalog: name, total: items.length, items });
  }) as never);
  api.rules.mockImplementation((path: string, query?: Record<string, string | number | undefined>) => {
    const override = overrides[path];
    if (override) return Promise.resolve(override()) as never;
    if (path === 'license') return Promise.resolve(rules.license) as never;
    const [section, id] = path.split('/');
    if (section === undefined) return Promise.reject(new Error('No path.'));
    if (id === undefined) {
      const items = lists[section];
      if (!items) return Promise.reject(new Error(`No list ${section}.`));
      const offset = Number(query?.['offset'] ?? 0);
      const limit = Number(query?.['limit'] ?? 50);
      return Promise.resolve({
        items: items.slice(offset, offset + limit),
        total: items.length,
        limit,
        offset,
      }) as never;
    }
    const entry = entries[section]?.[id];
    return entry
      ? (Promise.resolve(entry) as never)
      : (Promise.reject(new Error(`No entry ${path}.`)) as never);
  });
}

function setup(
  options: {
    role?: 'player' | 'referee';
    entry?: CompendiumEntry | null;
    api?: FakeApi;
    /** Whether a referee's lens is on. */
    refereeLens?: boolean;
  } = {},
) {
  const api = options.api ?? createFakeApi();
  if (!options.api) stubRules(api);
  const onOpenChange = vi.fn();
  const snapshot = fixtureSnapshot('exploring', options.role ?? 'referee');
  const view = renderWithTable(
    <Compendium open onOpenChange={onOpenChange} entry={options.entry ?? null} />,
    { snapshot, api, preferences: { refereeLens: options.refereeLens ?? true } },
  );
  return { ...view, onOpenChange };
}

const search = () => screen.getByRole('combobox', { name: 'Search the rules' });

beforeEach(() => {
  localStorage.clear();
  resetBookStore();
  resetFullCatalogs();
  useIndexState.getState().reset();
});

describe('Compendium search', () => {
  it('focuses the search box, finds an entry by name, and opens it with Enter', async () => {
    const { user } = setup();
    await waitFor(() => expect(search()).toHaveFocus());
    await user.type(search(), 'goblin');
    const option = await screen.findByRole('option', { name: /^Goblin\s*Hit dice/ });
    expect(option).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: 'Goblin' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Goblin stat block' })).toHaveTextContent('6 [13]');
    expect(search()).toHaveValue('');
  });

  it('moves through the results with the arrow keys', async () => {
    const { user } = setup();
    await user.type(search(), 'level 3');
    const first = await screen.findAllByRole('option');
    expect(first[0]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowDown}');
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowUp}{ArrowUp}');
    const options = screen.getAllByRole('option');
    expect(options[options.length - 1]).toHaveAttribute('aria-selected', 'true');
  });

  it('clears the search on Escape before it closes the book', async () => {
    const { user, onOpenChange } = setup();
    await user.type(search(), 'sleep');
    await user.keyboard('{Escape}');
    expect(search()).toHaveValue('');
    expect(onOpenChange).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('shows recent entries when the box is empty', async () => {
    const { user } = setup({ entry: { kind: 'spells', id: 'sleep' } });
    await screen.findByRole('heading', { name: 'Sleep' });
    await user.click(screen.getByRole('tab', { name: 'Contents' }));
    const recent = await screen.findByRole('listbox', { name: 'Recent entries' });
    expect(within(recent).getByRole('option', { name: /Sleep/ })).toBeInTheDocument();
  });

  it('says which catalogs failed and recovers when they load', async () => {
    const api = createFakeApi();
    let fail = true;
    stubRules(api);
    const base = api.rules.getMockImplementation();
    api.rules.mockImplementation((path: string, query?: Record<string, string | number | undefined>) =>
      path === 'monsters' && fail
        ? (Promise.reject(
            new BxvttProblemError({
              type: 'about:blank',
              title: 'Down',
              status: 503,
              code: 'bxapi_unavailable',
              detail: 'down',
            }),
          ) as never)
        : (base?.(path, query) as never),
    );
    const { user } = setup({ api });
    await user.type(search(), 'goblin');
    expect(await screen.findByText(/Couldn’t load monsters/)).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('option', { name: /^Goblin\s*Hit dice/ })).toBeInTheDocument();
  });
});

describe('Compendium pages', () => {
  it('opens at the entry it is given, and turns to a new entry when the prop changes', async () => {
    const { rerender } = setup({ entry: { kind: 'spells', id: 'sleep' } });
    expect(await screen.findByRole('heading', { name: 'Sleep' })).toBeInTheDocument();
    rerender(<Compendium open onOpenChange={() => {}} entry={{ kind: 'classes', id: 'cleric' }} />);
    expect(await screen.findByRole('heading', { name: 'Cleric' })).toBeInTheDocument();
  });

  it('links a monster to its treasure type and goes back', async () => {
    const { user } = setup({ entry: { kind: 'monsters', id: 'goblin' } });
    await screen.findByRole('heading', { name: 'Goblin' });
    await user.click(screen.getAllByRole('button', { name: 'R' })[0]!);
    expect(await screen.findByRole('heading', { name: 'Treasure' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('heading', { name: 'Goblin' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Forward' }));
    expect(await screen.findByRole('heading', { name: 'Treasure' })).toBeInTheDocument();
  });

  it('keeps Back and Forward focusable at the ends of the history and explains why they are unavailable', async () => {
    const { user } = setup({ entry: { kind: 'monsters', id: 'goblin' } });
    await screen.findByRole('heading', { name: 'Goblin' });
    const back = screen.getByRole('button', { name: 'Back' });
    const forward = screen.getByRole('button', { name: 'Forward' });
    expect(back).toHaveAttribute('aria-disabled', 'true');
    expect(back).toHaveAccessibleDescription(/first page you opened/);
    expect(forward).toHaveAttribute('aria-disabled', 'true');
    expect(forward).toHaveAccessibleDescription(/haven't gone back/);

    await user.click(screen.getAllByRole('button', { name: 'R' })[0]!);
    await screen.findByRole('heading', { name: 'Treasure' });
    expect(screen.getByRole('button', { name: 'Back' })).not.toHaveAttribute('aria-disabled');
    expect(screen.getByRole('button', { name: 'Forward' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('opens the treasure tables from a treasure type letter, whose link has no tooltip', async () => {
    const { user } = setup({ entry: { kind: 'monsters', id: 'goblin' } });
    await screen.findByRole('heading', { name: 'Goblin' });
    const [letter] = screen.getAllByRole('button', { name: 'R' });
    if (letter === undefined) throw new Error('No treasure type letter.');
    expect(letter).not.toHaveAccessibleDescription();
    await user.click(letter);
    expect(await screen.findByRole('heading', { name: 'Treasure', level: 2 })).toBeInTheDocument();
  });

  it('typesets a class with its progression table and the turning table for a cleric', async () => {
    setup({ entry: { kind: 'classes', id: 'cleric' } });
    const table = await screen.findByRole('table', { name: 'Cleric level progression' });
    expect(within(table).getAllByRole('row').length).toBeGreaterThan(14);
    const turning = await screen.findByRole('table', { name: /Turning undead/ });
    const headers = within(turning)
      .getAllByRole('columnheader')
      .map((cell) => cell.textContent);
    expect(headers.slice(-8)).toEqual(['1', '2', '2*', '3', '4', '5', '6', '7-9']);
  });

  it('never shows an ID or a raw token', async () => {
    setup({ entry: { kind: 'monsters', id: 'goblin' } });
    await screen.findByRole('heading', { name: 'Goblin' });
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/[a-z]+_[a-z]+/);
    expect(text).not.toMatch(/\]\(/);
  });

  it('lists spells by spell list and level and filters them', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('tab', { name: 'Spells' }));
    await screen.findByRole('heading', { name: /Cleric spells, 1st level/ });
    await user.click(screen.getByRole('radio', { name: 'Magic-User' }));
    expect(screen.queryByRole('heading', { name: /Cleric spells/ })).not.toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: 'Filter spells by name' }), 'sleep');
    expect(screen.getByRole('button', { name: 'Sleep' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Fly' })).not.toBeInTheDocument();
  });

  it('shows the license exactly as served', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Open Game License' }));
    expect(await screen.findByRole('heading', { name: rules.license.name })).toBeInTheDocument();
    const text = screen.getByLabelText('License text');
    expect(text.textContent).toBe(rules.license.text);
  });
});

describe('Compendium actions', () => {
  it('marks only the places the party can enter on its hex', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = onHex(fixtureSnapshot('town', 'player'), '0202');
    const { game } = snapshot;
    if (!game) throw new Error('No game.');
    game.commands.push({ command_type: 'enter_town', kind: 'play', class: 'party', member_field: null });
    const { user, store } = renderWithTable(<Compendium open entry={null} onOpenChange={vi.fn()} />, {
      snapshot,
      api,
    });
    await user.click(screen.getByRole('tab', { name: 'Actions' }));
    await user.click(await screen.findByRole('radio', { name: 'Wilderness' }));
    const town = await screen.findByRole('row', { name: /Enter the town/ });
    const dungeon = screen.getByRole('row', { name: /Enter the dungeon/ });
    expect(town).not.toHaveTextContent('Available now');
    expect(dungeon).not.toHaveTextContent('Available now');

    const visit = (travel: ReturnType<typeof travelView>) =>
      act(() => store.setState({ game: { ...game, view: { ...game.view, travel } } }));
    const entrance = { name: 'Barrow', dungeon_id: 'barrow', rejections: [] };
    const blocked = [{ code: 'travel.party.immobile', params: {} }];
    visit(
      travelView('0303', {
        town_id: 'mill',
        enter_town_rejections: blocked,
        entrances: [{ ...entrance, rejections: blocked }],
      }),
    );
    expect(town).not.toHaveTextContent('Available now');
    expect(dungeon).not.toHaveTextContent('Available now');
    visit(travelView('0303', { town_id: 'mill' }));
    expect(town).toHaveTextContent('Available now');
    visit(travelView('0403', { entrances: [entrance] }));
    expect(town).not.toHaveTextContent('Available now');
    expect(dungeon).toHaveTextContent('Available now');
    await user.click(screen.getByRole('radio', { name: 'Available now' }));
    expect(screen.queryByRole('button', { name: 'Enter the town' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enter the dungeon' })).toBeInTheDocument();
  });

  it('lists the party actions and hides the referee actions from a player', async () => {
    const { user } = setup({ role: 'player' });
    await user.click(screen.getByRole('tab', { name: 'Actions' }));
    expect(await screen.findByRole('button', { name: 'Search' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enter the dungeon' })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Referee actions' })).not.toBeInTheDocument();
    expect(screen.queryByText('Grant coins')).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'In town' }));
    expect(screen.queryByRole('button', { name: 'Search' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enter the dungeon' })).toBeInTheDocument();
  });

  it('lets a referee switch to the referee actions', async () => {
    const { user } = setup({ role: 'referee' });
    await user.click(screen.getByRole('tab', { name: 'Actions' }));
    await user.click(await screen.findByRole('radio', { name: 'Referee actions' }));
    expect(await screen.findByRole('button', { name: 'Grant coins' })).toBeInTheDocument();
  });

  it('lists only the party actions for a referee with the lens off', async () => {
    const { user } = setup({ role: 'referee', refereeLens: false });
    await user.click(screen.getByRole('tab', { name: 'Actions' }));
    expect(await screen.findByRole('button', { name: 'Search' })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Referee actions' })).not.toBeInTheDocument();
    expect(screen.queryByText('Grant coins')).not.toBeInTheDocument();
  });

  it('opens an action by deep link', async () => {
    setup({ entry: { kind: 'commands', id: 'search' } });
    expect(await screen.findByRole('heading', { name: 'Search' })).toBeInTheDocument();
  });
});

describe('Compendium rules', () => {
  it('opens Battles on a grid from the Rules tab, and lists no footnote marker', async () => {
    const { user } = setup();
    await user.click(await screen.findByRole('tab', { name: 'Rules' }));
    await user.click(await screen.findByRole('button', { name: 'Battles on a grid' }));
    const heading = await screen.findByRole('heading', { level: 2, name: 'Battles on a grid' });
    const page = heading.closest('[data-entry-page]');
    if (page === null) throw new Error('No entry page.');
    expect(within(page as HTMLElement).getByText('Rules')).toBeInTheDocument();
    expect(within(page as HTMLElement).getByRole('heading', { name: 'Acting last' })).toBeInTheDocument();
    expect(page).toHaveTextContent(
      'The default rules use a grid of 5-foot squares and individual initiative.',
    );
    expect(page.textContent).not.toMatch(/\[\d+\]/);
  });

  it('opens the page by deep link, and finds it by search', async () => {
    const { user } = setup({ entry: { kind: 'rules', id: 'battles-on-a-grid' } });
    expect(await screen.findByRole('heading', { level: 2, name: 'Battles on a grid' })).toBeInTheDocument();
    await user.type(search(), 'battles on');
    const option = await screen.findByRole('option', { name: /^Battles on a grid/ });
    expect(option).toHaveAttribute('aria-selected', 'true');
  });

  const WILDERNESS = {
    hex_parts: 518400,
    terrains: {
      hills: { cost: 90, lost_in_six: 2, encounter_in_six: 2, column: 'Hills', dense_woodland: false },
      water: { cost: 0, lost_in_six: 0, encounter_in_six: 0, column: null, dense_woodland: false },
    },
  };

  it("has a page for each terrain with the game's figures", async () => {
    const api = createFakeApi();
    stubRules(api, { wilderness: () => WILDERNESS });
    setup({ entry: { kind: 'rules', id: 'hills' }, api });
    const heading = await screen.findByRole('heading', { level: 2, name: 'Hills' });
    const page = heading.closest<HTMLElement>('[data-entry-page]');
    expect(page).toHaveTextContent('Base rate for a four-hour crossing off road90 feet');
    expect(page).toHaveTextContent('Losing direction2 in 6');
    expect(page).toHaveTextContent('Wandering monsters2 in 6');
  });

  it('lists the wilderness pages under their own heading', async () => {
    const api = createFakeApi();
    stubRules(api, { wilderness: () => WILDERNESS });
    const { user } = setup({ api });
    await user.click(screen.getByRole('tab', { name: 'Rules' }));
    const group = await screen.findByRole('region', { name: 'Wilderness' });
    const names = within(group)
      .getAllByRole('button')
      .map((link) => link.textContent);
    expect(names).toEqual(["Day's march", 'Forced march', 'Rest owed', 'Hills', 'Water']);
    await user.click(within(group).getByRole('button', { name: 'Water' }));
    expect(await screen.findByText("The party can't cross water on foot.")).toBeInTheDocument();
    expect(screen.queryByText(/in 6/)).toBeNull();
  });

  it('shows the section with its page when the deep link names no page', async () => {
    setup({ entry: { kind: 'rules', id: 'no-such-page' } });
    expect(await screen.findByRole('button', { name: 'Battles on a grid' })).toBeInTheDocument();
  });
});

describe('magic item notice', () => {
  it('asks a player once before showing magic items', async () => {
    const { user, unmount } = setup({ role: 'player' });
    await user.click(screen.getByRole('tab', { name: 'Magic items' }));
    expect(await screen.findByText('Magic item spoilers')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Potion of Healing' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show magic items' }));
    expect(await screen.findByRole('button', { name: 'Potion of Healing' })).toBeInTheDocument();
    unmount();
    setup({ role: 'player', entry: { kind: 'magic-items', id: 'potion_of_healing' } });
    expect(await screen.findByRole('heading', { name: 'Potion of Healing' })).toBeInTheDocument();
  });

  it('keeps magic items out of a player’s search until they accept the notice', async () => {
    const { user } = setup({ role: 'player' });
    await user.type(search(), 'potion of heal');
    const row = await screen.findByRole('option', { name: /hidden to avoid spoilers/ });
    expect(screen.queryByText('Potion of Healing')).not.toBeInTheDocument();
    await user.click(row);
    expect(await screen.findByRole('option', { name: /Potion of Healing/ })).toBeInTheDocument();
  });

  it('shows a referee the magic items with no notice', async () => {
    const { user } = setup({ role: 'referee' });
    await user.click(screen.getByRole('tab', { name: 'Magic items' }));
    expect(await screen.findByRole('button', { name: 'Potion of Healing' })).toBeInTheDocument();
    expect(screen.queryByText('Magic item spoilers')).not.toBeInTheDocument();
  });

  it('asks a referee with the lens off, as it asks a player', async () => {
    const { user } = setup({ role: 'referee', refereeLens: false });
    await user.click(screen.getByRole('tab', { name: 'Magic items' }));
    expect(await screen.findByText('Magic item spoilers')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Potion of Healing' })).not.toBeInTheDocument();
  });
});

describe('the wandering monster tables', () => {
  const monster = (id: string, name: string) => ({
    kind: 'monster' as const,
    monster_ids: [id],
    variant_dice: null,
    name,
  });
  const row = (roll: number, rollMax: number | null, name: string, count: string) => ({
    roll,
    roll_max: rollMax,
    name,
    entry: monster('goblin', name),
    count_dice: count,
    count_fixed: null,
  });
  const table = (id: string, label: string, min: number, max: number | null, dice: string) => ({
    id,
    label,
    min_level: min,
    max_level: max,
    dice,
    rows: [row(2, null, 'Acolyte', '1d8'), row(3, 5, 'Bandit', '2d4'), row(6, 12, 'Dwarf', '1d6')],
    overrides_applied: [],
  });
  const encounters = {
    tables: [
      table('level_1', 'Level 1', 1, 1, '2d6'),
      table('level_2_3', 'Level 2–3', 2, 3, '1d20'),
      table('level_8_plus', 'Level 8+', 8, null, '1d20'),
    ],
    npc_class_levels: [],
    npc_alignment: [{ roll_min: 1, roll_max: 2, alignment: 'lawful' }],
    npc_compositions: [],
  };

  function setupTables(entry: CompendiumEntry) {
    const api = createFakeApi();
    stubRules(api, { 'tables/encounters': () => encounters });
    return setup({ api, entry });
  }

  it('heads the first column with the table’s dice and prints each row as a range', async () => {
    setupTables({ kind: 'tables', id: 'encounters' });
    const grid = await screen.findByRole('table', { name: 'Wandering monsters on dungeon level 1' });
    expect(within(grid).getByRole('columnheader', { name: '2d6' })).toBeInTheDocument();
    expect(within(grid).getByRole('rowheader', { name: '2' })).toBeInTheDocument();
    expect(within(grid).getByRole('rowheader', { name: '3 to 5' })).toBeInTheDocument();
    expect(within(grid).getByRole('rowheader', { name: '6 to 12' })).toBeInTheDocument();
    expect(screen.getByText(/^Roll on the table for the dungeon level\./)).toBeInTheDocument();
  });

  it('words the level control and the caption for a single level, a range, and the deepest levels', async () => {
    const { user } = setupTables({ kind: 'tables', id: 'encounters' });
    await user.click(await screen.findByRole('radio', { name: 'Levels 2 to 3' }));
    expect(
      screen.getByRole('table', { name: 'Wandering monsters on dungeon levels 2 to 3' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Levels 8+' }));
    expect(
      screen.getByRole('table', { name: 'Wandering monsters on dungeon levels 8 and deeper' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Level 1' })).toBeInTheDocument();
  });

  it('opens at the table that a link from the referee’s screens names', async () => {
    setupTables({ kind: 'tables', id: 'encounters/wandering-level_2_3' });
    expect(
      await screen.findByRole('table', { name: 'Wandering monsters on dungeon levels 2 to 3' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Levels 2 to 3' })).toBeChecked();
  });

  it('turns an open book to the table that a later link names', async () => {
    const api = createFakeApi();
    stubRules(api, { 'tables/encounters': () => encounters });
    const view = setup({ api, entry: { kind: 'tables', id: 'encounters' } });
    await screen.findByRole('table', { name: 'Wandering monsters on dungeon level 1' });
    view.rerender(
      <Compendium
        open
        onOpenChange={() => {}}
        entry={{ kind: 'tables', id: 'encounters/wandering-level_8_plus' }}
      />,
    );
    expect(
      await screen.findByRole('table', { name: 'Wandering monsters on dungeon levels 8 and deeper' }),
    ).toBeInTheDocument();
  });

  it('opens at the first table for a link that names none, such as one that waited on a failed read', async () => {
    setupTables({ kind: 'tables', id: 'encounters/wandering' });
    expect(
      await screen.findByRole('table', { name: 'Wandering monsters on dungeon level 1' }),
    ).toBeInTheDocument();
  });

  it('prints the alignment ranges with "to"', async () => {
    setupTables({ kind: 'tables', id: 'encounters' });
    const grid = await screen.findByRole('table', { name: 'Alignment of a non-player party' });
    expect(within(grid).getByRole('rowheader', { name: '1 to 2' })).toBeInTheDocument();
  });
});
