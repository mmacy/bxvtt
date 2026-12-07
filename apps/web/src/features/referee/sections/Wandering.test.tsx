import type { EncounterTable } from '@bxvtt/shared/bxapi';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import bell from '../../../../../../adventures/the-drowned-bell.json';
import { useTableUi } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable, type FakeApi } from '@/app/testing/renderWithTable';
import type { Adventure, LevelSpec } from '../model/adventure';
import { RefereePanel } from '../RefereePanel';
import { refereeApi } from '../testing/helpers';
import { groupRows } from './Wandering';

type Row = EncounterTable['rows'][number];

/** A monster row, written as an adventure writes it. */
function row(roll: number, name: string, count: string, rollMax: number | null = null): Row {
  return {
    roll,
    roll_max: rollMax,
    name,
    entry: { kind: 'monster', monster_ids: ['giant_rat'], variant_dice: null },
    count_dice: count,
    count_fixed: null,
  };
}

/** The Drowned Bell with its first level's wandering check replaced. */
function adventureWith(
  wandering: Partial<LevelSpec['wandering']>,
  level: Partial<LevelSpec> = {},
): Adventure {
  const document = structuredClone(bell.payload) as unknown as Adventure;
  const first = document.dungeons[0]?.levels[0];
  if (!first) throw new Error('The sample has no level.');
  Object.assign(first, level);
  first.wandering = { ...first.wandering, ...wandering };
  return document;
}

/** A level with no text for the referee: no notes and no guidance. */
const NO_TEXT: Partial<LevelSpec> = { referee_notes: '', guidance: '' };

/** A level with no name, which the panel calls by its number, such as "Level 1". */
const UNNAMED: Partial<LevelSpec> = { name: '' };

function table(fields: Partial<EncounterTable> & Pick<EncounterTable, 'rows'>): EncounterTable {
  return {
    id: 'own',
    label: 'The wrecked wing',
    min_level: 1,
    max_level: 1,
    dice: '1d20',
    overrides_applied: [],
    ...fields,
  };
}

/** The standard table bxapi returns for level 1, cut to three rows. */
const STANDARD: EncounterTable = {
  id: 'level_1',
  label: 'Level 1',
  min_level: 1,
  max_level: 1,
  dice: '1d20',
  overrides_applied: [],
  rows: [row(1, 'Acolyte', '1d8'), row(2, 'Bandit', '1d6'), row(3, 'Dwarf', '1d4')],
};

interface Options {
  /** What `GET /api/rules/encounter-table` answers, or `null` for a failure. */
  standard?: EncounterTable | null | ((path: string) => EncounterTable);
  /** How many reads of the standard table fail before the next one answers. */
  failFirst?: number;
  section?: 'Now' | 'Key';
}

/** The panel loads an adventure once per game, so each render plays a game of its own. */
let games = 0;

async function renderRefereePanel(adventure: Adventure, options: Options = {}) {
  const api: FakeApi = refereeApi();
  api.getAdventureDocument.mockResolvedValue(adventure as unknown as Record<string, unknown>);
  const rules = api.rules.getMockImplementation();
  let failures = options.failFirst ?? 0;
  api.rules.mockImplementation((path: string, query?: Record<string, string | number | undefined>) => {
    if (path.startsWith('encounter-table')) {
      if (failures > 0) {
        failures -= 1;
        return Promise.reject(new Error('bxapi is down.'));
      }
      if (typeof options.standard === 'function') return Promise.resolve(options.standard(path));
      return options.standard
        ? Promise.resolve(structuredClone(options.standard))
        : Promise.reject(new Error('bxapi is down.'));
    }
    return rules ? rules(path, query) : Promise.reject(new Error(`no stub for ${path}`));
  });
  const snapshot = fixtureSnapshot('exploring', 'referee');
  if (snapshot.game) snapshot.game.session_id = `wandering-${(games += 1)}`;
  const rendered = renderWithTable(<RefereePanel />, { snapshot, api });
  if (options.section === 'Key')
    await rendered.user.click(screen.getByRole('tab', { name: 'Adventure key' }));
  // The Key tab stays mounted behind Now, so a query scoped to the tab on screen finds one copy.
  return { ...rendered, api, store: rendered.store, view: within(await screen.findByRole('tabpanel')) };
}

beforeEach(() => useTableUi.getState().reset());

describe('how a table is printed', () => {
  it('names the dice in the header and prints each row as a range', async () => {
    const dice2d6 = table({
      dice: '2d6',
      rows: [
        row(2, 'The warden, walking', '1'),
        row(3, 'Giant crabs from the cistern', '1d2', 4),
        row(5, 'Saltlicker kobolds', '2d4', 9),
        row(10, 'Giant rats', '2d6', 11),
        row(12, 'Wreckers looking for salvage', '1d4'),
      ],
    });
    const { view } = await renderRefereePanel(adventureWith({ table: dice2d6 }));
    const grid = await view.findByRole('table', { name: 'Wandering monsters: The wrecked wing' });
    expect(within(grid).getByRole('columnheader', { name: '2d6' })).toBeVisible();
    expect(within(grid).getByRole('columnheader', { name: 'Encounter' })).toBeVisible();
    expect(within(grid).getByRole('columnheader', { name: 'Number appearing' })).toBeVisible();
    expect(within(grid).getByRole('row', { name: '2 The warden, walking 1' })).toBeVisible();
    expect(within(grid).getByRole('row', { name: '3 to 4 Giant crabs from the cistern 1d2' })).toBeVisible();
    expect(within(grid).getByRole('row', { name: '10 to 11 Giant rats 2d6' })).toBeVisible();
    expect(within(grid).getByRole('row', { name: '12 Wreckers looking for salvage 1d4' })).toBeVisible();
    expect(within(grid).getAllByRole('row')).toHaveLength(6);
  });

  it('prints a range on a d100 table and leaves ranged rows that share an entry apart', async () => {
    const percentile = table({
      dice: '1d100',
      rows: [
        row(1, 'Giant rats', '2d6', 30),
        row(31, 'Giant rats', '2d6', 55),
        row(56, 'Skeletons', '1d4', 95),
        row(96, 'Rival adventurers', '1d4', 100),
      ],
    });
    const { view } = await renderRefereePanel(adventureWith({ table: percentile }));
    const grid = await view.findByRole('table', { name: /^Wandering monsters/ });
    expect(within(grid).getByRole('columnheader', { name: '1d100' })).toBeVisible();
    expect(within(grid).getByRole('row', { name: '1 to 30 Giant rats 2d6' })).toBeVisible();
    expect(within(grid).getByRole('row', { name: '31 to 55 Giant rats 2d6' })).toBeVisible();
    expect(within(grid).getByRole('row', { name: '96 to 100 Rival adventurers 1d4' })).toBeVisible();
  });

  it('reads a table written before dice existed as a d20, and joins its neighbouring single rows', async () => {
    // Before bxapi 0.13, a table had no dice and one row for each face of the d20.
    const { dice: _dice, ...legacy } = table({
      rows: [
        row(1, 'Giant rats', '1d6'),
        row(2, 'Giant rats', '1d6'),
        row(3, 'Giant rats', '1d6'),
        row(4, 'Red Thumb goblins', '1d4'),
      ],
    });
    const { view } = await renderRefereePanel(adventureWith({ table: legacy as EncounterTable }));
    const grid = await view.findByRole('table', { name: /^Wandering monsters/ });
    expect(within(grid).getByRole('columnheader', { name: '1d20' })).toBeVisible();
    expect(within(grid).getByRole('row', { name: '1 to 3 Giant rats 1d6' })).toBeVisible();
    expect(within(grid).getAllByText('Giant rats')).toHaveLength(1);
  });

  it('shows the check line and the counter once, with the noise badge only after noise', async () => {
    const snapshot = fixtureSnapshot('exploring', 'referee');
    if (snapshot.game) snapshot.game.session_id = `wandering-${(games += 1)}`;
    const exploration = snapshot.game?.referee?.exploration;
    if (!exploration) throw new Error('The snapshot has no referee state.');
    exploration.wandering_counter = 1;
    exploration.noise_since_check = true;
    renderWithTable(<RefereePanel />, { snapshot, api: refereeApi() });
    const now = within(await screen.findByRole('tabpanel'));
    expect(await now.findByText('Wandering monsters: 1 in 6 every 2 turns')).toBeVisible();
    expect(now.getByText('1 of 2 turns since the last check.')).toBeVisible();
    expect(now.getByText('Made noise')).toBeVisible();
  });
});

describe('the table label', () => {
  it('shows a label that names something new, and uses it in the caption', async () => {
    const adventure = adventureWith({
      table: table({ label: 'The wrecked wing', rows: [row(1, 'Rats', '1d6')] }),
    });
    const { view } = await renderRefereePanel(adventure);
    expect(await view.findByRole('table', { name: 'Wandering monsters: The wrecked wing' })).toBeVisible();
    expect(view.getByText('The wrecked wing')).toBeVisible();
  });

  it('hides a label that repeats the level or the dungeon, and names the level in the caption', async () => {
    const adventure = adventureWith(
      { table: table({ label: "The priory on Corvane's Holm", rows: [row(1, 'Rats', '1d6')] }) },
      UNNAMED,
    );
    const { view } = await renderRefereePanel(adventure);
    expect(await view.findByRole('table', { name: 'Wandering monsters: Level 1' })).toBeVisible();
    expect(view.queryByText("The priory on Corvane's Holm")).toBeNull();
  });
});

describe('a level with no table of its own', () => {
  it('links to the standard table for its number and prints the rows bxapi returns', async () => {
    const { api, user, view } = await renderRefereePanel(adventureWith({ table: null }, UNNAMED), {
      standard: STANDARD,
    });
    const link = await view.findByRole('button', { name: 'Standard table for dungeon level 1' });
    const grid = await view.findByRole('table', { name: 'Wandering monsters: Level 1' });
    expect(within(grid).getByRole('columnheader', { name: '1d20' })).toBeVisible();
    expect(within(grid).getByRole('row', { name: '2 Bandit 1d6' })).toBeVisible();
    expect(api.rules).toHaveBeenCalledWith('encounter-table?level_number=1');
    await user.click(link);
    expect(useTableUi.getState().compendiumEntry).toEqual({
      kind: 'tables',
      id: 'encounters/wandering-level_1',
    });
  });

  it('keeps the check line and opens the wandering tables while the rows load, and when they fail', async () => {
    const { user, view } = await renderRefereePanel(adventureWith({ table: null }), { standard: null });
    expect(await view.findByText('Wandering monsters: 1 in 6 every 2 turns')).toBeVisible();
    const link = await view.findByRole('button', { name: 'Standard table for dungeon level 1' });
    await waitFor(() => expect(view.queryByRole('table', { name: /^Wandering monsters/ })).toBeNull());
    await user.click(link);
    expect(useTableUi.getState().compendiumEntry).toEqual({ kind: 'tables', id: 'encounters/wandering' });
  });
});

describe('a level with checks off', () => {
  it('shows one line and no table, even when the level has rows', async () => {
    const own = table({ rows: [row(1, 'Rats', '1d6')] });
    const { view } = await renderRefereePanel(adventureWith({ enabled: false, table: own }));
    expect(await view.findByText('No wandering monsters on this level.')).toBeVisible();
    expect(view.queryByRole('table', { name: /^Wandering monsters/ })).toBeNull();
    expect(view.queryByText(/in 6 every/)).toBeNull();
    expect(view.queryByText(/since the last check/)).toBeNull();
  });

  it('asks bxapi for no standard table', async () => {
    const { api, view } = await renderRefereePanel(adventureWith({ enabled: false, table: null }), {
      standard: STANDARD,
    });
    expect(await view.findByText('No wandering monsters on this level.')).toBeVisible();
    expect(api.rules).not.toHaveBeenCalledWith(expect.stringContaining('encounter-table'));
  });
});

describe('a level with a chance of 0', () => {
  it('still prints the check line, the counter, the noise badge, and the table', async () => {
    const snapshot = fixtureSnapshot('exploring', 'referee');
    if (snapshot.game) snapshot.game.session_id = `wandering-${(games += 1)}`;
    const exploration = snapshot.game?.referee?.exploration;
    if (!exploration) throw new Error('The snapshot has no referee state.');
    exploration.noise_since_check = true;
    const api = refereeApi();
    const adventure = adventureWith({ chance_in_six: 0, table: table({ rows: [row(1, 'Rats', '1d6')] }) });
    api.getAdventureDocument.mockResolvedValue(adventure as unknown as Record<string, unknown>);
    renderWithTable(<RefereePanel />, { snapshot, api });
    const now = within(await screen.findByRole('tabpanel'));
    expect(await now.findByText('Wandering monsters: 0 in 6 every 2 turns')).toBeVisible();
    expect(now.getByText(/since the last check\./)).toBeVisible();
    expect(now.getByText('Made noise')).toBeVisible();
    expect(now.getByRole('table', { name: /^Wandering monsters/ })).toBeVisible();
    expect(now.queryByText('No wandering monsters on this level.')).toBeNull();
  });
});

describe('the Key tab', () => {
  it("shows a level's wandering table whether or not the level has notes", async () => {
    const adventure = structuredClone(bell.payload) as unknown as Adventure;
    for (const level of adventure.dungeons.flatMap((dungeon) => dungeon.levels))
      Object.assign(level, NO_TEXT);
    const { user, view } = await renderRefereePanel(adventure, { section: 'Key' });
    const summaries = await view.findAllByText('Wandering monsters', { selector: 'summary' });
    expect(summaries).toHaveLength(3);
    const first = summaries[0] as HTMLElement;
    await user.click(first);
    const grid = await within(first.closest('details') as HTMLElement).findByRole('table');
    expect(within(grid).getByRole('row', { name: '1 to 3 Giant rats 1d6' })).toBeVisible();
  });

  it('names both parts of a block that has notes and checks', async () => {
    const { view } = await renderRefereePanel(structuredClone(bell.payload) as unknown as Adventure, {
      section: 'Key',
    });
    expect(await view.findAllByText('Level notes and wandering monsters')).not.toHaveLength(0);
  });

  it('holds the notes and then the line for checks off, under "Level notes"', async () => {
    const adventure = adventureWith({ enabled: false }, { referee_notes: 'Water laps at every door.' });
    const { user, view } = await renderRefereePanel(adventure, { section: 'Key' });
    const summary = await view.findByText('Level notes', { selector: 'summary' });
    await user.click(summary);
    const block = summary.closest('details') as HTMLElement;
    const notes = within(block).getByText('Water laps at every door.');
    const none = within(block).getByText('No wandering monsters on this level.');
    expect(notes.compareDocumentPosition(none) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(block).queryByRole('table')).toBeNull();
    expect(within(block).queryByText(/in 6 every/)).toBeNull();
  });

  it('shows the level’s notes, and its guidance under "Narration notes" only when it has no notes', async () => {
    const adventure = adventureWith(
      { enabled: false },
      { referee_notes: 'Water laps at every door.', guidance: 'Speak of the cold.' },
    );
    const second = adventure.dungeons[0]?.levels[1];
    if (!second) throw new Error('The sample has no second level.');
    Object.assign(second, { referee_notes: '  ', guidance: 'Speak of the dust.' });
    const { user, view } = await renderRefereePanel(adventure, { section: 'Key' });
    const [first, other] = await view.findAllByText(/^Level notes/, { selector: 'summary' });
    await user.click(first as HTMLElement);
    const notes = (first as HTMLElement).closest('details') as HTMLElement;
    expect(within(notes).getByText('Water laps at every door.')).toBeVisible();
    expect(within(notes).queryByText('Speak of the cold.')).toBeNull();
    expect(within(notes).queryByText('Narration notes')).toBeNull();
    await user.click(other as HTMLElement);
    const narration = within((other as HTMLElement).closest('details') as HTMLElement).getByRole('region', {
      name: 'Narration notes',
    });
    expect(within(narration).getByRole('heading', { level: 4, name: 'Narration notes' })).toBeVisible();
    expect(within(narration).getByText('Speak of the dust.')).toBeVisible();
  });

  it('shows no block for a level with no notes and checks off', async () => {
    const adventure = adventureWith({ enabled: false }, NO_TEXT);
    for (const level of adventure.dungeons.flatMap((dungeon) => dungeon.levels)) {
      Object.assign(level, NO_TEXT);
      level.wandering.enabled = false;
    }
    const { view } = await renderRefereePanel(adventure, { section: 'Key' });
    await view.findByRole('heading', { name: 'The Undercroft' });
    expect(view.queryByText(/wandering monsters|level notes/i, { selector: 'summary' })).toBeNull();
    expect(view.queryByText('No wandering monsters on this level.')).toBeNull();
  });

  it('does not count whitespace-only notes and guidance as text', async () => {
    const blank = { referee_notes: ' \n  ', guidance: ' \n  ' };
    const adventure = adventureWith({ enabled: false }, blank);
    for (const level of adventure.dungeons.flatMap((dungeon) => dungeon.levels)) {
      Object.assign(level, blank);
      level.wandering.enabled = level.number !== 1;
    }
    const { view } = await renderRefereePanel(adventure, { section: 'Key' });
    // Levels 2 and 3 check and have no notes, and level 1 has neither.
    const summaries = await view.findAllByText('Wandering monsters', { selector: 'summary' });
    expect(summaries).toHaveLength(2);
    expect(view.queryByText('Level notes', { selector: 'summary' })).toBeNull();
    expect(view.queryByText('Level notes and wandering monsters', { selector: 'summary' })).toBeNull();
  });

  it('prints the table of a level with a chance of 0 and notes', async () => {
    const adventure = adventureWith(
      { chance_in_six: 0, table: table({ rows: [row(1, 'Rats', '1d6')] }) },
      { referee_notes: 'Water laps at every door.' },
    );
    const { user, view } = await renderRefereePanel(adventure, { section: 'Key' });
    const summaries = await view.findAllByText('Level notes and wandering monsters', { selector: 'summary' });
    await user.click(summaries[0] as HTMLElement);
    const block = (summaries[0] as HTMLElement).closest('details') as HTMLElement;
    expect(within(block).getByText('Wandering monsters: 0 in 6 every 2 turns')).toBeVisible();
    expect(within(block).getByRole('table')).toBeVisible();
  });

  it('keeps the link to the standard table when the table fails to load', async () => {
    const adventure = adventureWith({ table: null }, NO_TEXT);
    const { user, view } = await renderRefereePanel(adventure, { section: 'Key', standard: null });
    const summaries = await view.findAllByText('Wandering monsters', { selector: 'summary' });
    await user.click(summaries[0] as HTMLElement);
    const block = (summaries[0] as HTMLElement).closest('details') as HTMLElement;
    const link = await within(block).findByRole('button', { name: 'Standard table for dungeon level 1' });
    expect(within(block).getByText('Wandering monsters: 1 in 6 every 2 turns')).toBeVisible();
    expect(within(block).queryByRole('table')).toBeNull();
    await user.click(link);
    expect(useTableUi.getState().compendiumEntry).toEqual({ kind: 'tables', id: 'encounters/wandering' });
  });
});

describe('a level with no wandering settings', () => {
  it('prints no block on Now and none in the Key', async () => {
    const adventure = adventureWith({}, NO_TEXT);
    for (const level of adventure.dungeons.flatMap((dungeon) => dungeon.levels)) {
      Object.assign(level, NO_TEXT);
      delete (level as { wandering?: unknown }).wandering;
    }
    const { view } = await renderRefereePanel(adventure);
    await view.findByRole('heading', { name: 'The Undercroft' });
    expect(view.queryByText(/wandering monsters/i)).toBeNull();
    expect(view.queryByText(/Standard table/)).toBeNull();
  });
});

describe('the standard table on Now', () => {
  /** The standard table bxapi returns for the level number in the path. */
  function standardFor(path: string): EncounterTable {
    const number = Number(path.split('=')[1]);
    return {
      ...STANDARD,
      id: `level_${number}`,
      label: `Level ${number}`,
      rows: [row(1, `Monsters of level ${number}`, '1d6')],
    };
  }

  it('follows the party to another level', async () => {
    const adventure = structuredClone(bell.payload) as unknown as Adventure;
    for (const level of adventure.dungeons.flatMap((dungeon) => dungeon.levels)) {
      level.name = '';
      level.wandering.table = null;
    }
    const { api, store, view } = await renderRefereePanel(adventure, { standard: standardFor });
    expect(await view.findByRole('table', { name: 'Wandering monsters: Level 1' })).toBeVisible();
    expect(view.getByText('Monsters of level 1')).toBeVisible();
    act(() => {
      store.setState((state) => {
        const referee = state.game?.referee;
        if (!state.game || !referee) return state;
        const location = { ...referee.dungeon_state.location, level_number: 2 };
        return {
          game: {
            ...state.game,
            referee: { ...referee, dungeon_state: { ...referee.dungeon_state, location } },
          },
        };
      });
    });
    expect(await view.findByRole('button', { name: 'Standard table for dungeon level 2' })).toBeVisible();
    expect(await view.findByText('Monsters of level 2')).toBeVisible();
    expect(view.queryByText('Monsters of level 1')).toBeNull();
    expect(api.rules).toHaveBeenCalledWith('encounter-table?level_number=2');
  });

  it('asks once more after a failed read, and prints the rows when that read works', async () => {
    const { api, view } = await renderRefereePanel(adventureWith({ table: null }, UNNAMED), {
      standard: STANDARD,
      failFirst: 1,
    });
    expect(await view.findByRole('table', { name: 'Wandering monsters: Level 1' })).toBeVisible();
    const reads = api.rules.mock.calls.filter(([path]) => String(path).startsWith('encounter-table'));
    expect(reads).toHaveLength(2);
  });
});

describe('groupRows', () => {
  it('joins neighbouring single rows that hold the same entry', () => {
    const grouped = groupRows([
      row(1, 'Bandits', '1d4'),
      row(2, 'Bandits', '1d4'),
      row(3, 'Bandits', '1d4'),
      row(4, 'Bandits', '1d6'),
      row(5, 'Wolves', '2d4'),
    ]);
    expect(grouped.map(({ from, to }) => [from, to])).toEqual([
      [1, 3],
      [4, 4],
      [5, 5],
    ]);
  });

  it('never joins or changes a row that has a roll_max', () => {
    const grouped = groupRows([
      row(1, 'Bandits', '1d4'),
      row(2, 'Bandits', '1d4', 5),
      row(6, 'Bandits', '1d4', 9),
      row(10, 'Bandits', '1d4'),
      row(11, 'Bandits', '1d4'),
    ]);
    expect(grouped.map(({ from, to }) => [from, to])).toEqual([
      [1, 1],
      [2, 5],
      [6, 9],
      [10, 11],
    ]);
  });

  it('keeps single rows apart when a row between them is missing from the run', () => {
    const grouped = groupRows([row(1, 'Bandits', '1d4'), row(3, 'Bandits', '1d4')]);
    expect(grouped).toHaveLength(2);
  });
});
