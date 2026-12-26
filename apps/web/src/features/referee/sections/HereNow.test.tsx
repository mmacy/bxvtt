import type { JournalEntry, MapFeatureView, PartyLocation, Rejection } from '@bxvtt/shared/bxapi';
import type { Arrival } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import bell from '../../../../../../adventures/the-drowned-bell.json';
import { battleRound, type TableStore } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import type { FakeApi } from '@/app/testing/renderWithTable';
import { renderWithTable } from '@/app/testing/renderWithTable';
import type { Adventure, LevelSpec } from '../model/adventure';
import { commandResult, refereeApi } from '../testing/helpers';
import { useRefereeData } from '../useReferee';
import { HereNow } from './HereNow';

/** Now, as the referee panel draws it. */
function Now() {
  return <HereNow data={useRefereeData()} />;
}

let games = 0;
const HOOKS = bell.payload.hooks;
const FIRST_HOOK = HOOKS[0] ?? '';

/** Leaves the town one line of the author's under **Services**, with no named place and nobody to talk to. */
const withLinesAlone = (adventure: Adventure) => {
  adventure.town.services = ['A cooper who mends casks', ' '];
  adventure.town.offered_services = [];
  adventure.town.features = [];
};

/** The Drowned Bell, changed by `edit`, with Now drawn for a referee in town or in the dungeon. */
function renderNow(
  where: 'town' | 'exploring' | 'battle',
  options: {
    edit?: (adventure: Adventure) => void;
    journal?: JournalEntry[];
    /** The hooks the referee state lists as in the journal. */
    inJournal?: number[];
    /** The arrival the game states, as the server sets it on a first visit. */
    arrival?: Arrival | null;
    api?: FakeApi;
  } = {},
) {
  const adventure = structuredClone(bell.payload) as unknown as Adventure;
  options.edit?.(adventure);
  const api = options.api ?? refereeApi();
  api.getAdventureDocument.mockResolvedValue(adventure as unknown as Record<string, unknown>);
  const snapshot: Snapshot = fixtureSnapshot(where, 'referee');
  const game = snapshot.game;
  const referee = game?.referee;
  if (!game || !referee) throw new Error('The snapshot has no referee state.');
  // Each render is a game of its own, so no render reads an adventure document that an earlier one loaded.
  game.session_id = `now-${(games += 1)}`;
  referee.journal = options.journal ?? [];
  referee.hooks_in_journal = options.inJournal ?? [];
  game.arrival = options.arrival ?? null;
  return renderWithTable(<Now />, { snapshot, api });
}

/** An accepted command whose game lists `inJournal` as the hooks in the journal, as the server's response does. */
function addedResult(snapshot: Snapshot, inJournal: number[]) {
  const result = commandResult(snapshot);
  const referee = result.game.referee;
  if (!referee) throw new Error('The snapshot has no referee state.');
  return { ...result, game: { ...result.game, referee: { ...referee, hooks_in_journal: inJournal } } };
}

/** The level the exploring fixture's party stands on: level 1 of the priory. */
function partyLevel(adventure: Adventure): LevelSpec {
  const level = adventure.dungeons.find((dungeon) => dungeon.id === 'priory')?.levels[0];
  if (!level) throw new Error('The sample has no first level.');
  return level;
}

/** Moves the party, as a new game state from the server would. */
function moveTo(store: TableStore, location: Partial<PartyLocation>) {
  act(() => {
    store.setState((state) => {
      const game = state.game;
      if (!game) return {};
      return { game: { ...game, view: { ...game.view, location: { ...game.view.location, ...location } } } };
    });
  });
}

/** Changes a copy of the game, as a new game state from the server would. */
function changeGame(store: TableStore, change: (game: NonNullable<Snapshot['game']>) => void) {
  act(() => {
    store.setState((state) => {
      if (!state.game) return {};
      const game = structuredClone(state.game);
      change(game);
      return { game };
    });
  });
}

/** A thing the players know, with only what the referee's text needs. */
function mapFeature(id: string, description: string): MapFeatureView {
  return { id, kind: 'custom', description } as MapFeatureView;
}

/** Where each element sits in the document, for checking an order. */
function inOrder(...elements: Element[]): boolean {
  return elements.every(
    (element, index) =>
      index === 0 ||
      Boolean(
        (elements[index - 1] as Element).compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
  );
}

/**
 * jsdom lays nothing out, so each line of an author's text gets its own 20 px line, and paragraphs sit 12 px apart,
 * as in the kit's own tests of the clamp.
 */
function fakeLayout() {
  const LINE = 20;
  const GAP = 12;
  const layout = (range: Range): DOMRect[] => {
    const node = range.startContainer;
    const root = node.parentElement?.closest('[data-variant]');
    if (!root) return [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let top = 0;
    let paragraph: Element | null = null;
    for (let current = walker.nextNode(); current !== null; current = walker.nextNode()) {
      const p = current.parentElement?.closest('p') ?? null;
      if (paragraph !== null) top += p === paragraph ? LINE : LINE + GAP;
      paragraph = p;
      if (current === node) return [new DOMRect(0, top + 2, 100, LINE - 4)];
    }
    return [];
  };
  Range.prototype.getClientRects = function (this: Range) {
    const rects = layout(this);
    return Object.assign(rects, { item: (index: number) => rects[index] ?? null }) as unknown as DOMRectList;
  };
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
    const style = real(element);
    return element instanceof HTMLElement && element.dataset.variant !== undefined
      ? ({ ...style, lineHeight: `${LINE}px`, fontSize: '14px' } as CSSStyleDeclaration)
      : style;
  });
}

/** A text of `count` lines, one sentence a line. */
const lines = (count: number, what = 'text') =>
  Array.from({ length: count }, (_, index) => `Line ${index + 1} of the ${what}.`).join('\n');

/** The slip with the town's own text, which comes before the slips of its people and places. */
const slipNow = () => screen.getAllByRole('group', { name: 'Players read' })[0] as HTMLElement;
const townSlip = async () => {
  await screen.findAllByRole('group', { name: 'Players read' });
  return slipNow();
};

describe('Now in town', () => {
  it('starts with the town’s text, then its notes, the hooks, the people, and the services, with no heading for the town', async () => {
    renderNow('town');
    const slip = await townSlip();
    expect(slip).toHaveTextContent(bell.payload.town.description.slice(0, 40));
    const notes = screen.getByRole('region', { name: 'Referee notes' });
    const hooks = screen.getByRole('region', { name: 'Hooks' });
    const people = screen.getByRole('region', { name: 'People and places' });
    const services = screen.getByRole('region', { name: 'Services' });
    expect(inOrder(slip, notes, hooks, people, services)).toBe(true);
    // The status strip names the town and says the party is there, so Now repeats neither.
    expect(screen.queryByRole('heading', { name: bell.payload.town.name })).toBeNull();
    expect(screen.queryByText(/The party is in town/)).toBeNull();
    // Each block's heading is one level under the tab's title.
    for (const name of ['Referee notes', 'Hooks', 'People and places', 'Services'])
      expect(screen.getByRole('heading', { level: 3, name })).toBeInTheDocument();
    expect(screen.queryByText('Rumours and hooks')).toBeNull();
  });

  it('lists each named place with its kind and its text, then the author’s own lines, and the people with their notes', async () => {
    renderNow('town', {
      edit: (adventure) => {
        adventure.town.services = ['A cooper who mends casks'];
        for (const feature of adventure.town.features) feature.referee_notes = 'Wat is Nell’s father.';
      },
    });
    const services = await screen.findByRole('region', { name: 'Services' });
    const items = within(services).getAllByRole('listitem');
    expect(items).toHaveLength(bell.payload.town.offered_services.length + 1);
    expect(items[0]).toHaveTextContent(/^Ostler's storeOutfitterThe only shop on the street\./);
    expect(within(items[0] as HTMLElement).getByRole('group', { name: 'Players read' })).toBeVisible();
    expect(items.at(-1)).toHaveTextContent('A cooper who mends casks');
    const people = screen.getByRole('region', { name: 'People and places' });
    expect(within(people).getByRole('group', { name: 'Players read' })).toHaveTextContent(/^Wat Tarrow/);
    expect(within(people).getByRole('group', { name: 'Referee notes' })).toHaveTextContent(
      'Wat is Nell’s father.',
    );
  });

  it('shows what the players read about someone in town, which can differ from the adventure’s first text', async () => {
    const { store } = renderNow('town');
    const people = await screen.findByRole('region', { name: 'People and places' });
    changeGame(store, (game) => {
      if (game.referee) game.referee.feature_handles['town:wat_tarrow'] = 'feature:wat';
      game.view.town_features = [mapFeature('feature:wat', 'Wat Tarrow is asleep.')];
    });
    expect(within(people).getByRole('group', { name: 'Players read' })).toHaveTextContent(
      /^Wat Tarrow is asleep\.$/,
    );
  });

  it('shows nothing for a text that is empty or only whitespace', async () => {
    renderNow('town', {
      edit: (adventure) => {
        withLinesAlone(adventure);
        adventure.town.description = '  \n ';
        adventure.town.referee_notes = '';
        adventure.hooks = [' ', ''];
        adventure.town.retainers = null;
        adventure.characters = [];
      },
    });
    // The services stay, so the tab has drawn once the adventure is in.
    const services = await screen.findByRole('region', { name: 'Services' });
    expect(within(services).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByRole('group', { name: 'Players read' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Referee notes' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Hooks' })).toBeNull();
    expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['Services']);
  });

  it('lists each hook with "Add to journal", described by the hook’s text', async () => {
    renderNow('town');
    const hooks = await screen.findByRole('region', { name: 'Hooks' });
    const items = within(hooks).getAllByRole('listitem');
    expect(items).toHaveLength(HOOKS.length);
    const button = within(items[0] as HTMLElement).getByRole('button', { name: 'Add to journal' });
    expect(button).toHaveAccessibleDescription(FIRST_HOOK);
    expect(within(hooks).queryByText('In journal')).toBeNull();
  });
});

describe('the clamps in town', () => {
  beforeEach(fakeLayout);
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(Range.prototype, 'getClientRects');
  });

  const longTown = (adventure: Adventure) => {
    adventure.town.description = lines(10, 'town');
    adventure.town.referee_notes = lines(10, 'notes');
  };

  it('clamps the town’s text and its notes to eight lines each', async () => {
    renderNow('town', { edit: longTown });
    const slip = await townSlip();
    expect(within(slip).getByRole('button', { name: 'Show more' })).toBeInTheDocument();
    const notes = screen.getByRole('region', { name: 'Referee notes' });
    expect(within(notes).getByRole('button', { name: 'Show more' })).toBeInTheDocument();
    // Hooks are never clamped.
    expect(
      within(screen.getByRole('region', { name: 'Hooks' })).queryByRole('button', { name: 'Show more' }),
    ).toBeNull();
  });

  it('keeps the town’s text open while the party stays in town, and closes it when the party leaves', async () => {
    const { user, store, rerender } = renderNow('town', { edit: longTown });
    const slip = await townSlip();
    await user.click(within(slip).getByRole('button', { name: 'Show more' }));
    // Another tab replaces Now, and Now comes back as a new component.
    rerender(<p>Another tab</p>);
    rerender(<Now key="again" />);
    const again = await townSlip();
    expect(within(again).getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');

    moveTo(store, { kind: 'dungeon', dungeon_id: 'priory', level_number: 1, position: [14, 22] });
    moveTo(store, { kind: 'town', dungeon_id: null, level_number: null, position: null });
    const back = slipNow();
    expect(within(back).getByRole('button', { name: 'Show more' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('starts the town’s text clamped again in a new game or a restored save, which is a new session', async () => {
    const { user, store } = renderNow('town', { edit: longTown });
    const slip = await townSlip();
    await user.click(within(slip).getByRole('button', { name: 'Show more' }));
    act(() => {
      store.setState((state) => (state.game ? { game: { ...state.game, session_id: 'restored' } } : {}));
    });
    // The new session loads its adventure again before Now draws the town.
    const again = await townSlip();
    expect(within(again).getByRole('button', { name: 'Show more' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('keeps the town’s notes open while the party stays in town, and closes them when the party leaves', async () => {
    const { user, store, rerender } = renderNow('town', { edit: longTown });
    const notes = await screen.findByRole('region', { name: 'Referee notes' });
    await user.click(within(notes).getByRole('button', { name: 'Show more' }));
    rerender(<p>Another tab</p>);
    rerender(<Now key="again" />);
    const again = await screen.findByRole('region', { name: 'Referee notes' });
    expect(within(again).getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
    // The town's text for the players stays as it was.
    const slip = slipNow();
    expect(within(slip).getByRole('button', { name: 'Show more' })).toHaveAttribute('aria-expanded', 'false');

    moveTo(store, { kind: 'dungeon', dungeon_id: 'priory', level_number: 1, position: [14, 22] });
    moveTo(store, { kind: 'town', dungeon_id: null, level_number: null, position: null });
    const back = screen.getByRole('region', { name: 'Referee notes' });
    expect(within(back).getByRole('button', { name: 'Show more' })).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('adding a hook to the journal', () => {
  /** Opens the dialog from the first hook. */
  async function openDialog(options: Parameters<typeof renderNow>[1] = {}) {
    const api = options.api ?? refereeApi();
    const rendered = renderNow('town', { ...options, api });
    api.sendCommand.mockResolvedValue(addedResult(rendered.snapshot, [0]));
    const hooks = await screen.findByRole('region', { name: 'Hooks' });
    const item = within(hooks).getAllByRole('listitem')[0] as HTMLElement;
    const button = within(item).getByRole('button', { name: 'Add to journal' });
    await rendered.user.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Add a journal entry' });
    return { ...rendered, api, item, button, dialog };
  }

  it('opens the form filled with the hook, with an empty speaker, and focus in the entry', async () => {
    const { dialog } = await openDialog();
    const entry = within(dialog).getByRole('textbox', { name: 'Entry' });
    expect(entry).toHaveValue(FIRST_HOOK);
    expect(entry).toHaveFocus();
    const from = within(dialog).getByRole('textbox', { name: 'From' });
    expect(from).toHaveValue('');
    expect(from).toHaveAccessibleDescription('Name the speaker or source, or leave it empty.');
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Add to journal' })).toBeInTheDocument();
  });

  it('writes the entry as the referee confirms it, with the speaker, and names the hook it came from', async () => {
    const { dialog, user, api, item } = await openDialog();
    const entry = within(dialog).getByRole('textbox', { name: 'Entry' });
    await user.clear(entry);
    await user.type(entry, 'Mother Aldis wants the bell’s tongue back.');
    await user.type(within(dialog).getByRole('textbox', { name: 'From' }), 'Mother Aldis');
    await user.click(within(dialog).getByRole('button', { name: 'Add to journal' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        {
          command_type: 'add_journal_entry',
          text: 'Mother Aldis wants the bell’s tongue back.',
          speaker: 'Mother Aldis',
          source: 'hook:0',
        },
        expect.any(Number),
      ),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The response's referee state lists the hook, so the badge replaces the button, and focus lands on the hook.
    expect(within(item).getByText('In journal')).toBeInTheDocument();
    expect(within(item).queryByRole('button', { name: 'Add to journal' })).toBeNull();
    expect(item).toHaveFocus();
  });

  it('sends no speaker when "From" is left blank, and sends with Enter from the speaker field', async () => {
    const { dialog, user, api } = await openDialog();
    const from = within(dialog).getByRole('textbox', { name: 'From' });
    await user.type(from, '   {Enter}');
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'add_journal_entry', text: FIRST_HOOK, source: 'hook:0' },
        expect.any(Number),
      ),
    );
  });

  it('sends nothing when the entry is empty', async () => {
    const { dialog, user, api } = await openDialog();
    await user.clear(within(dialog).getByRole('textbox', { name: 'Entry' }));
    await user.click(within(dialog).getByRole('button', { name: 'Add to journal' }));
    expect(within(dialog).getByText('Enter a value.')).toBeInTheDocument();
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('closes on "Cancel" or Escape without writing anything, and gives focus back to the button', async () => {
    const { dialog, user, api, button } = await openDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}');
    const again = await screen.findByRole('dialog', { name: 'Add a journal entry' });
    // A new opening starts from the hook again.
    expect(within(again).getByRole('textbox', { name: 'Entry' })).toHaveValue(FIRST_HOOK);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(button).toHaveFocus();
    expect(api.sendCommand).not.toHaveBeenCalled();
    expect(screen.queryByText('In journal')).toBeNull();
  });

  it('keeps the dialog open with the refusal when the entry is refused', async () => {
    const api = refereeApi();
    const { dialog, user, snapshot } = await openDialog({ api });
    const rejection = {
      code: 'session.command.refused',
      message: 'The journal is closed.',
    } as unknown as Rejection;
    api.sendCommand.mockResolvedValue(commandResult(snapshot, { accepted: false, rejections: [rejection] }));
    await user.click(within(dialog).getByRole('button', { name: 'Add to journal' }));
    expect(await within(dialog).findByText('Action not allowed')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Add a journal entry' })).toBeInTheDocument();
    expect(screen.queryByText('In journal')).toBeNull();
  });
});

it('gives a battle the round that the board says', async () => {
  const { store } = renderNow('battle');
  const round = battleRound(store.getState().game?.view.encounter);
  expect(round).not.toBeNull();
  expect(await screen.findByText(`Battle, round ${String(round)}`)).toBeInTheDocument();
});

describe('"In journal" from the referee state', () => {
  it('shows the badge for each hook the state lists, whatever words its entry uses', async () => {
    renderNow('town', {
      inJournal: [1],
      journal: [{ text: 'Mother Aldis wants the bell’s tongue back.', rounds: 0, speaker: 'Mother Aldis' }],
    });
    const hooks = await screen.findByRole('region', { name: 'Hooks' });
    const [first, second] = within(hooks).getAllByRole('listitem') as HTMLElement[];
    expect(within(second as HTMLElement).getByText('In journal')).toBeInTheDocument();
    expect(within(second as HTMLElement).queryByRole('button')).toBeNull();
    expect(within(first as HTMLElement).getByRole('button', { name: 'Add to journal' })).toBeInTheDocument();
  });

  it('offers a hook again when the state doesn’t list it, even if the journal holds its words', async () => {
    renderNow('town', { journal: [{ text: FIRST_HOOK, rounds: 0, speaker: null }] });
    const hooks = await screen.findByRole('region', { name: 'Hooks' });
    expect(within(hooks).queryByText('In journal')).toBeNull();
  });
});

describe('the level block on Now', () => {
  it('heads the block with the level’s name and shows its notes with no marker', async () => {
    renderNow('exploring');
    const block = await screen.findByRole('region', { name: 'The Undercroft' });
    expect(within(block).getByRole('heading', { level: 3, name: 'The Undercroft' })).toBeInTheDocument();
    expect(block).toHaveTextContent('What every room on this level shares:');
    expect(within(block).queryByRole('region', { name: 'Referee notes' })).toBeNull();
    // The level has notes, so its guidance stays in the adventure module.
    expect(within(block).queryByText('Narration notes')).toBeNull();
    expect(block).not.toHaveTextContent('The Undercroft is damp, close, and lived in');
  });

  it('calls a level with no name by its number', async () => {
    renderNow('exploring', { edit: (adventure) => (partyLevel(adventure).name = '') });
    const block = await screen.findByRole('region', { name: 'Level 1' });
    expect(within(block).getByRole('heading', { level: 3, name: 'Level 1' })).toBeInTheDocument();
  });

  it.each([
    ['no notes', ''],
    ['notes of only whitespace', ' \n\t '],
  ])('shows the guidance under "Narration notes" for a level with %s', async (_, notes) => {
    renderNow('exploring', { edit: (adventure) => (partyLevel(adventure).referee_notes = notes) });
    const block = await screen.findByRole('region', { name: 'The Undercroft' });
    const narration = within(block).getByRole('region', { name: 'Narration notes' });
    expect(within(narration).getByRole('heading', { level: 4, name: 'Narration notes' })).toBeInTheDocument();
    expect(narration).toHaveTextContent('The Undercroft is damp, close, and lived in');
  });

  it('shows no text for a level with neither notes nor guidance, and keeps the wandering block', async () => {
    renderNow('exploring', {
      edit: (adventure) => {
        const level = partyLevel(adventure);
        level.referee_notes = '';
        level.guidance = '   ';
      },
    });
    const block = await screen.findByRole('region', { name: 'The Undercroft' });
    expect(within(block).queryByText('Narration notes')).toBeNull();
    expect(block.querySelector('[data-voice="notes"]')).toBeNull();
    expect(within(block).getByText('Wandering monsters: 1 in 6 every 2 turns')).toBeInTheDocument();
  });
});

describe('the four-line clamp on a level’s notes', () => {
  beforeEach(fakeLayout);
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(Range.prototype, 'getClientRects');
  });

  it.each([
    ['notes', (level: LevelSpec) => (level.referee_notes = lines(6, 'notes'))],
    [
      'narration notes',
      (level: LevelSpec) => {
        level.referee_notes = '';
        level.guidance = lines(6, 'guidance');
      },
    ],
  ])('clamps the level’s %s to four lines, and "Show more" opens them', async (_, edit) => {
    const { user } = renderNow('exploring', { edit: (adventure) => edit(partyLevel(adventure)) });
    const block = await screen.findByRole('region', { name: 'The Undercroft' });
    expect(block.querySelector('[data-clamped="true"]')).not.toBeNull();
    await user.click(within(block).getByRole('button', { name: 'Show more' }));
    expect(within(block).getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('keeps the level’s notes open while the party stays in the place, and closes them when it moves', async () => {
    const { user, store, rerender } = renderNow('exploring', {
      edit: (adventure) => (partyLevel(adventure).referee_notes = lines(6, 'notes')),
    });
    const block = await screen.findByRole('region', { name: 'The Undercroft' });
    await user.click(within(block).getByRole('button', { name: 'Show more' }));
    rerender(<p>Another tab</p>);
    rerender(<Now key="again" />);
    const again = await screen.findByRole('region', { name: 'The Undercroft' });
    expect(within(again).getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');

    moveTo(store, { position: [0, 0] });
    const moved = screen.getByRole('region', { name: 'The Undercroft' });
    expect(within(moved).getByRole('button', { name: 'Show more' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('shows five lines of notes whole', async () => {
    renderNow('exploring', {
      edit: (adventure) => (partyLevel(adventure).referee_notes = lines(5, 'notes')),
    });
    const block = await screen.findByRole('region', { name: 'The Undercroft' });
    expect(block.querySelector('[data-clamped]')).toBeNull();
    expect(within(block).queryByRole('button', { name: 'Show more' })).toBeNull();
  });
});

const PRIORY = bell.payload.dungeons[0]?.name ?? '';
const PRIORY_TEXT = bell.payload.dungeons[0]?.description ?? '';
const PRIORY_NOTES = bell.payload.dungeons[0]?.referee_notes ?? '';
const UNDERCROFT_TEXT = bell.payload.dungeons[0]?.levels[0]?.description ?? '';

/** The arrival of a party that has just entered the priory, as the server states it. */
function priorArrival(fields: { dungeon?: string; level?: string; dungeonName?: string } = {}): Arrival {
  return {
    dungeon: {
      id: 'priory',
      name: fields.dungeonName ?? PRIORY,
      description: fields.dungeon ?? PRIORY_TEXT,
    },
    level: {
      dungeon_id: 'priory',
      level_number: 1,
      name: 'The Undercroft',
      description: fields.level ?? UNDERCROFT_TEXT,
    },
    area_id: null,
  };
}

/** The arrival sheet, which is the one place on Now that draws in the dock form. */
const arrivalSheet = () => document.querySelector<HTMLElement>('[data-form="dock"]');

describe('Now on a first arrival', () => {
  it('shows the texts the players read, each under its place, then the room, the dungeon’s notes, and the level', async () => {
    renderNow('exploring', { arrival: priorArrival() });
    const level = await screen.findByRole('region', { name: 'The Undercroft' });
    const [sheet, room] = screen.getAllByRole('group', { name: 'Players read' }) as HTMLElement[];
    expect(
      within(sheet as HTMLElement)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent),
    ).toEqual([PRIORY, 'The Undercroft']);
    expect(sheet).toHaveTextContent(PRIORY_TEXT.slice(0, 40));
    expect(sheet).toHaveTextContent(UNDERCROFT_TEXT.slice(0, 40));
    // The room's own text follows the sheet as a slip with no heading.
    expect(within(room as HTMLElement).queryByRole('heading')).toBeNull();
    const dungeon = screen.getByRole('region', { name: PRIORY });
    expect(within(dungeon).getByRole('heading', { level: 3, name: PRIORY })).toBeInTheDocument();
    expect(dungeon).toHaveTextContent(PRIORY_NOTES.slice(0, 40));
    expect(within(dungeon).queryByText('Referee notes')).toBeNull();
    // The dungeon's block sits directly above the level's.
    expect(inOrder(sheet as HTMLElement, room as HTMLElement, dungeon, level)).toBe(true);
    expect(dungeon.nextElementSibling).toBe(level);
  });

  it('shows no sheet and no dungeon block outside an arrival', async () => {
    renderNow('exploring');
    await screen.findByRole('region', { name: 'The Undercroft' });
    expect(arrivalSheet()).toBeNull();
    expect(screen.queryByRole('region', { name: PRIORY })).toBeNull();
  });

  it('keeps the heading of a sheet with one place', async () => {
    renderNow('exploring', { arrival: priorArrival({ dungeon: '  ' }) });
    await screen.findByRole('region', { name: 'The Undercroft' });
    const [sheet] = screen.getAllByRole('group', { name: 'Players read' }) as HTMLElement[];
    expect(
      within(sheet as HTMLElement).getByRole('heading', { level: 3, name: 'The Undercroft' }),
    ).toBeInTheDocument();
    expect(sheet).not.toHaveTextContent(PRIORY_TEXT.slice(0, 40));
  });

  it('shows no sheet when neither place has text, and still shows the dungeon’s notes', async () => {
    renderNow('exploring', { arrival: priorArrival({ dungeon: '', level: '' }) });
    await screen.findByRole('region', { name: 'The Undercroft' });
    expect(arrivalSheet()).toBeNull();
    expect(screen.getByRole('region', { name: PRIORY })).toBeInTheDocument();
  });

  it('shows no dungeon block when the dungeon has no notes, or when the arrival is at a level only', async () => {
    const none = renderNow('exploring', {
      arrival: priorArrival(),
      edit: (adventure) => {
        const dungeon = adventure.dungeons[0];
        if (dungeon) dungeon.referee_notes = ' \n';
      },
    });
    await screen.findByRole('region', { name: 'The Undercroft' });
    expect(screen.queryByRole('region', { name: PRIORY })).toBeNull();
    none.unmount();

    renderNow('exploring', { arrival: { ...priorArrival(), dungeon: null } });
    await screen.findByRole('region', { name: 'The Undercroft' });
    expect(screen.queryByRole('region', { name: PRIORY })).toBeNull();
  });

  it('calls a dungeon with no name "The dungeon"', async () => {
    renderNow('exploring', {
      arrival: priorArrival({ dungeonName: '' }),
      edit: (adventure) => {
        const first = adventure.dungeons[0];
        if (first) first.name = '';
      },
    });
    const dungeon = await screen.findByRole('region', { name: 'The dungeon' });
    expect(within(dungeon).getByRole('heading', { level: 3, name: 'The dungeon' })).toBeInTheDocument();
  });

  it('goes back to the room’s text alone when the arrival clears', async () => {
    const { store } = renderNow('exploring', { arrival: priorArrival() });
    await screen.findByRole('region', { name: PRIORY });
    act(() => {
      store.setState((state) => (state.game ? { game: { ...state.game, arrival: null } } : {}));
    });
    expect(arrivalSheet()).toBeNull();
    expect(screen.queryByRole('region', { name: PRIORY })).toBeNull();
    expect(screen.getByRole('region', { name: 'The Undercroft' })).toBeInTheDocument();
  });

  it('shows the sheet off every room, above the line that says the party is outside any keyed area', async () => {
    const { store } = renderNow('exploring', { arrival: priorArrival() });
    await screen.findByRole('region', { name: 'The Undercroft' });
    // The referee's copy of the game moves with the players' view.
    moveTo(store, { position: [30, 30] });
    act(() => {
      store.setState((state) => {
        const game = state.game;
        const referee = game?.referee;
        if (!game || !referee) return {};
        const location = { ...referee.dungeon_state.location, position: [30, 30] as [number, number] };
        return {
          game: { ...game, referee: { ...referee, dungeon_state: { ...referee.dungeon_state, location } } },
        };
      });
    });
    const sheet = arrivalSheet() as HTMLElement;
    const line = screen.getByText(/keyed area/);
    expect(inOrder(line, sheet as HTMLElement)).toBe(true);
  });
});

describe('the clamps on a first arrival', () => {
  beforeEach(fakeLayout);
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(Range.prototype, 'getClientRects');
  });

  it('clamps each place’s text to eight lines and the dungeon’s notes to four', async () => {
    renderNow('exploring', {
      arrival: priorArrival({ dungeon: lines(10, 'dungeon'), level: lines(10, 'level') }),
      edit: (adventure) => {
        const dungeon = adventure.dungeons[0];
        if (dungeon) dungeon.referee_notes = lines(6, 'notes');
      },
    });
    const dungeon = await screen.findByRole('region', { name: PRIORY });
    const [sheet] = screen.getAllByRole('group', { name: 'Players read' }) as HTMLElement[];
    // One "Show more" for each of the sheet's two places.
    expect(within(sheet as HTMLElement).getAllByRole('button', { name: 'Show more' })).toHaveLength(2);
    expect(within(dungeon).getByRole('button', { name: 'Show more' })).toBeInTheDocument();
  });

  it('shows eight lines of a place’s text whole', async () => {
    renderNow('exploring', {
      arrival: priorArrival({ dungeon: lines(8, 'dungeon'), level: lines(8, 'level') }),
    });
    await screen.findByRole('region', { name: 'The Undercroft' });
    const [sheet] = screen.getAllByRole('group', { name: 'Players read' }) as HTMLElement[];
    expect(within(sheet as HTMLElement).queryByRole('button', { name: 'Show more' })).toBeNull();
  });
});

describe('the text the players read', () => {
  it('follows the players’ view for the room and the things in it', async () => {
    const { store } = renderNow('exploring');
    const first = await screen.findAllByRole('group', { name: 'Players read' });
    expect(first[0]).toHaveTextContent(/A stone statue of a hooded monk lies face down/);
    changeGame(store, (game) => {
      const level = game.view.explored[0];
      const area = level?.areas.find((a) => a.id === 'gatehouse_stair');
      const statue = level?.features.find((f) => f.area_id === 'gatehouse_stair');
      if (!area || !statue) throw new Error('The fixture lacks the stair or the statue.');
      area.description = 'The steps are clear.';
      statue.description = 'Rubble lies at the foot of the steps.';
    });
    const texts = screen.getAllByRole('group', { name: 'Players read' }).map((slip) => slip.textContent);
    expect(texts).toContain('The steps are clear.');
    expect(texts).toContain('Rubble lies at the foot of the steps.');
    expect(screen.queryByText(/A stone statue of a hooded monk/)).toBeNull();
    expect(screen.queryByText(/The statue is Saint Corvane/)).toBeNull();
  });
});
