import { BxvttProblemError } from '@bxvtt/shared/client';
import type { GameEntry, Notes, PlayerView } from '@bxvtt/shared/protocol';
import { osrlibDefaultRuleset } from '@bxvtt/shared/protocol';
import { act, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot, type FixtureRole, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { exploredLevel, travelView } from '@/app/testing/views';
import { JournalPanel } from './JournalPanel';
import { PartyQuests } from './PartyQuests';
import { Quests } from './Quests';
import { initialNotesState, notesReducer, type NotesState } from './model/notes';
import { buildQuestLog, foldQuestEvents, questChange } from './model/quests';

const RUTH = 'usr_ruthruthruthruthruthr';

function notes(text: string, version: number, updatedBy: string | null = null): Notes {
  return { kind: 'party', text, version, updated_by: updatedBy, updated_at: '2026-11-22T05:30:00Z' };
}

/**
 * The exploring snapshot, with the dungeon texts that bxapi 0.13.0 always sends. The fixture was captured before
 * the view had them.
 */
function exploringSnapshot(role: FixtureRole = 'player'): Snapshot {
  const snapshot = fixtureSnapshot('exploring', role);
  const view = snapshot.game?.view;
  if (view === undefined) throw new Error('The fixture has no game.');
  view.dungeons = view.dungeons.map((dungeon) => ({ ...dungeon, description: '' }));
  view.explored = view.explored.map((level) => ({ ...level, name: '', description: '' }));
  return snapshot;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('the notes editor', () => {
  const start = () => initialNotesState(notes('Gashnak has one ear.', 3));

  it('saves an edit and takes the server’s version', () => {
    let state: NotesState = notesReducer(start(), {
      type: 'edit',
      text: 'Gashnak has one ear. Avoid the dorter.',
    });
    expect(state.status).toBe('dirty');
    state = notesReducer(state, { type: 'save-start' });
    state = notesReducer(state, {
      type: 'save-ok',
      notes: notes('Gashnak has one ear. Avoid the dorter.', 4),
    });
    expect(state.status).toBe('saved');
    expect(state.base.version).toBe(4);
  });

  it('takes someone else’s edit when the reader has no changes', () => {
    const state = notesReducer(start(), { type: 'remote', notes: notes('New text', 4, RUTH) });
    expect(state.draft).toBe('New text');
    expect(state.status).toBe('idle');
  });

  it('asks before replacing unsaved changes, and keeps either version', () => {
    let state = notesReducer(start(), { type: 'edit', text: 'mine' });
    state = notesReducer(state, { type: 'remote', notes: notes('theirs', 4, RUTH) });
    expect(state.status).toBe('conflict');
    const kept = notesReducer(state, { type: 'keep-mine' });
    expect(kept).toMatchObject({ draft: 'mine', status: 'dirty' });
    expect(kept.base.version).toBe(4);
    const taken = notesReducer(state, { type: 'take-theirs' });
    expect(taken).toMatchObject({ draft: 'theirs', status: 'idle' });
  });

  it('keeps typing that happened during a save', () => {
    let state = notesReducer(start(), { type: 'edit', text: 'a' });
    state = notesReducer(state, { type: 'save-start' });
    state = notesReducer(state, { type: 'edit', text: 'ab' });
    state = notesReducer(state, { type: 'save-ok', notes: notes('a', 4) });
    expect(state).toMatchObject({ draft: 'ab', status: 'dirty' });
  });
});

describe('the quest log', () => {
  it('remembers finished quests from the event log', () => {
    const history = foldQuestEvents([
      { event_type: 'quest_activated', quest_id: 'q', name: 'Break the Red Thumbs', narrative: 'A bounty.' },
      {
        event_type: 'objective_completed',
        quest_id: 'q',
        quest_name: 'Break the Red Thumbs',
        objective_id: 'o',
        name: 'Kill Gashnak',
      },
      { event_type: 'quest_completed', quest_id: 'q', name: 'Break the Red Thumbs', narrative: 'Paid.' },
    ]);
    const log = buildQuestLog({ quests: [], history, referee: null, adventure: [] });
    expect(log.completed).toHaveLength(1);
    expect(log.completed[0]).toMatchObject({ name: 'Break the Red Thumbs', completion: 'Paid.' });
    expect(log.completed[0]?.objectives[0]).toMatchObject({ name: 'Kill Gashnak', complete: true });
  });

  it('marks a new quest and a newly finished objective', () => {
    const [quest] = buildQuestLog({
      quests: [
        {
          id: 'q',
          name: 'Q',
          narrative: '',
          speaker: '',
          objectives: [{ id: 'o', name: 'O', state: 'complete' }],
          status: 'active',
        },
      ],
      history: new Map(),
      referee: null,
      adventure: [],
    }).active;
    if (!quest) throw new Error('missing quest');
    expect(questChange(quest, {}).change).toBe('new');
    expect(questChange(quest, { q: { o: false } })).toMatchObject({ change: 'updated' });
    expect(questChange(quest, { q: { o: true } }).change).toBeNull();
    expect(questChange(quest, null).change).toBeNull();
  });
});

describe('JournalPanel', () => {
  it('shows what remains after a return to another town, even without the quest history', () => {
    const snapshot = exploringSnapshot();
    const game = snapshot.game;
    if (!game) throw new Error('The fixture has no game.');
    const view: PlayerView = {
      ...game.view,
      victory_pending: true,
      location: { kind: 'town' },
      town_name: 'Staddon',
      mode: 'town',
      travel: travelView('0202'),
      quests: [],
      expedition_open: false,
    };
    game.view = view;
    snapshot.feed.entries = [];
    const api = createFakeApi();
    api.listEvents.mockResolvedValue({ events: [], messages: [], next_after: 0, total: 0 });
    const { store } = renderWithTable(<Quests />, { api, snapshot });
    expect(screen.getByText('The party must return home to win.')).toBeInTheDocument();
    expect(screen.queryByText(/return to Staddon/)).toBeNull();
    act(() => store.setState({ game: { ...game, view: { ...view, party_fallen: true } } }));
    expect(screen.getByText(/rescue a fallen member/)).toBeInTheDocument();
    expect(screen.queryByText(/return home/)).toBeNull();
  });

  it('shows the active quests with their objectives', () => {
    const api = createFakeApi();
    api.listEvents.mockResolvedValue({ events: [], messages: [], next_after: 0, total: 0 });
    renderWithTable(<JournalPanel />, { api, snapshot: exploringSnapshot() });
    expect(screen.getByRole('heading', { name: 'Break the Red Thumbs' })).toBeInTheDocument();
    expect(screen.getByText('Kill Gashnak One-Ear')).toBeInTheDocument();
    expect(screen.queryByText('Hidden from players')).not.toBeInTheDocument();
  });

  it('shows a referee the hidden objectives, marked as hidden', async () => {
    const api = createFakeApi();
    api.listEvents.mockResolvedValue({ events: [], messages: [], next_after: 0, total: 0 });
    api.getAdventureDocument.mockResolvedValue({
      payload: {
        quests: [
          {
            id: 'saints_hand',
            name: 'The Hand of Saint Corvane',
            objectives: [{ id: 'learn_where', name: 'Learn where the brothers hid the Hand' }],
          },
        ],
      },
    });
    renderWithTable(<JournalPanel />, { api, snapshot: exploringSnapshot('referee') });
    expect(await screen.findByText('Learn where the brothers hid the Hand')).toBeInTheDocument();
    expect(screen.getAllByText('Hidden from players').length).toBeGreaterThan(0);
  });

  it('opens the chronicle with the adventure and the town', async () => {
    const api = createFakeApi();
    api.listEvents.mockResolvedValue({ events: [], messages: [], next_after: 0, total: 0 });
    const { user } = renderWithTable(<JournalPanel />, { api, snapshot: exploringSnapshot() });
    await user.click(screen.getByRole('radio', { name: 'Journal' }));
    expect(screen.getByRole('heading', { name: 'The Drowned Bell' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Hollin Ferry' })).toBeInTheDocument();
    expect(screen.getByText(/a bell tolls once/)).toBeInTheDocument();
  });

  it('names the speaker of a journal entry, and reads an entry without the field as before', async () => {
    const snapshot = exploringSnapshot();
    const game = snapshot.game;
    if (game === null) throw new Error('The fixture has no game.');
    game.view.journal = [
      { text: 'Meet me at the ferry.', rounds: 10, speaker: 'Sister Halda' },
      { text: 'The bell rang twice.', rounds: 20 },
      { text: 'The door is shut.', rounds: 30, speaker: null },
    ];
    const api = createFakeApi();
    api.listEvents.mockResolvedValue({ events: [], messages: [], next_after: 0, total: 0 });
    const { user } = renderWithTable(<JournalPanel />, { api, snapshot });
    await user.click(screen.getByRole('radio', { name: 'Journal' }));
    expect(screen.getByText('Meet me at the ferry.')).toBeInTheDocument();
    expect(screen.getByText('The bell rang twice.')).toBeInTheDocument();
    expect(screen.getAllByText(/^From /).map((element) => element.textContent)).toEqual([
      'From Sister Halda',
    ]);
  });

  it('sets a finished quest’s completion text in paragraphs', async () => {
    const snapshot = exploringSnapshot();
    const sessionId = snapshot.game?.session_id ?? '';
    snapshot.feed.entries.push({
      seq: 900,
      created_at: '2026-11-22T05:40:00Z',
      user_id: snapshot.user.id,
      visibility: 'everyone',
      to: [],
      kind: 'game',
      command_type: 'complete_quest',
      revision: 40,
      session_id: sessionId,
      events: [
        { event_type: 'quest_activated', quest_id: 'ferry', name: 'Clear the ferry', narrative: 'A bounty.' },
        {
          event_type: 'quest_completed',
          quest_id: 'ferry',
          name: 'Clear the ferry',
          narrative: 'The reeve pays in full.\n\nThe ferry runs again.',
        },
      ] as unknown as GameEntry['events'],
      messages: [],
    });
    const api = createFakeApi();
    api.listEvents.mockResolvedValue({ events: [], messages: [], next_after: 0, total: 0 });
    const { user } = renderWithTable(<JournalPanel />, { api, snapshot });
    await user.click(screen.getByRole('radio', { name: 'Quests' }));
    const quest = await screen.findByRole('article', { name: 'Clear the ferry' });
    const completion = within(quest).getByText('The ferry runs again.').closest('div');
    expect(Array.from(completion?.querySelectorAll('p') ?? []).map((p) => p.textContent)).toEqual([
      'The reeve pays in full.',
      'The ferry runs again.',
    ]);
  });

  it('shows a failed quest apart from the active ones, with the text it ended with', () => {
    const snapshot = exploringSnapshot();
    const game = snapshot.game;
    if (game === null) throw new Error('The fixture has no game.');
    game.view.quests = [
      {
        id: 'ferry',
        name: 'Clear the ferry',
        narrative: 'A bounty.',
        speaker: '',
        objectives: [{ id: 'o', name: 'Drive off the eels', state: 'incomplete' }],
        status: 'failed',
      },
    ];
    snapshot.feed.entries.push({
      seq: 900,
      created_at: '2026-12-22T05:40:00Z',
      user_id: snapshot.user.id,
      visibility: 'everyone',
      to: [],
      kind: 'game',
      command_type: 'fail_quest',
      revision: 40,
      session_id: game.session_id,
      events: [
        { event_type: 'quest_failed', quest_id: 'ferry', name: 'Clear the ferry', narrative: 'It sank.' },
      ] as unknown as GameEntry['events'],
      messages: [],
    });
    const api = createFakeApi();
    api.listEvents.mockResolvedValue({ events: [], messages: [], next_after: 0, total: 0 });
    renderWithTable(<JournalPanel />, { api, snapshot });
    const failed = screen.getByRole('region', { name: 'Failed quests' });
    expect(within(failed).getByRole('article', { name: 'Clear the ferry' })).toBeInTheDocument();
    expect(within(failed).getByText('It sank.')).toBeInTheDocument();
    // Nothing is left to do in a quest that's over.
    expect(within(failed).getByText('Not done:')).toBeInTheDocument();
    expect(within(failed).queryByText('To do:')).toBeNull();
    const active = screen.getByRole('region', { name: 'Active quests' });
    expect(within(active).queryByRole('article')).toBeNull();
  });

  it('keeps the paragraphs and line breaks of an entry', async () => {
    const snapshot = exploringSnapshot();
    const game = snapshot.game;
    if (game === null) throw new Error('The fixture has no game.');
    game.view.journal = [
      {
        text: 'Scratched into the wall, in rows of five:\n\nIIII IIII\nIIII I\n\nThe last stroke is fresh.',
        rounds: 10,
      },
    ];
    const api = createFakeApi();
    api.listEvents.mockResolvedValue({ events: [], messages: [], next_after: 0, total: 0 });
    const { user } = renderWithTable(<JournalPanel />, { api, snapshot });
    await user.click(screen.getByRole('radio', { name: 'Journal' }));
    const entry = screen.getByText('The last stroke is fresh.').closest('li');
    expect(Array.from(entry?.querySelectorAll('p') ?? []).map((p) => p.textContent)).toEqual([
      'Scratched into the wall, in rows of five:',
      'IIII IIIIIIII I',
      'The last stroke is fresh.',
    ]);
    expect(entry?.querySelectorAll('br')).toHaveLength(1);
  });

  it('autosaves the notes and offers a choice when someone saved first', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const api = createFakeApi();
      api.listEvents.mockResolvedValue({ events: [], messages: [], next_after: 0, total: 0 });
      const theirs = notes('Ruth wrote this.', 1, RUTH);
      api.updateNotes
        .mockRejectedValueOnce(
          new BxvttProblemError({
            type: 'about:blank',
            title: 'Conflict',
            status: 409,
            code: 'stale_version',
            detail: 'Someone saved first.',
            request_id: 'req_1',
            notes: theirs,
          } as ConstructorParameters<typeof BxvttProblemError>[0]),
        )
        .mockResolvedValueOnce(notes('Mine.', 2));
      const { user, store } = renderWithTable(<JournalPanel />, { api, snapshot: exploringSnapshot() });
      await user.click(screen.getByRole('radio', { name: 'Notes' }));
      await user.type(screen.getByRole('textbox', { name: 'Party notes' }), 'Mine.');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1500);
      });
      expect(api.updateNotes).toHaveBeenCalledWith(store.getState().tableId, 'party', 'Mine.', 0);
      expect(await screen.findByText(/saved the notes while you were writing/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'See both' }));
      expect(screen.getByText('Ruth wrote this.')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Keep mine' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1500);
      });
      expect(api.updateNotes).toHaveBeenLastCalledWith(store.getState().tableId, 'party', 'Mine.', 1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the chronicle’s opening', () => {
  /** Renders the journal for a snapshot whose party has reached `dungeons` and `explored`, with no entries. */
  async function openChronicle(
    places: Pick<PlayerView, 'dungeons' | 'explored'>,
    role: FixtureRole = 'player',
    api = createFakeApi(),
  ) {
    const snapshot = exploringSnapshot(role);
    const view = snapshot.game?.view;
    if (view === undefined) throw new Error('The fixture has no game.');
    view.journal = [];
    view.dungeons = places.dungeons;
    view.explored = places.explored;
    api.listEvents.mockResolvedValue({ events: [], messages: [], next_after: 0, total: 0 });
    const rendered = renderWithTable(<JournalPanel />, { api, snapshot });
    await rendered.user.click(screen.getByRole('radio', { name: 'Journal' }));
    return rendered;
  }

  /** The opening's headings, as "h3 The Old Saltworks". */
  function headings(): string[] {
    const opening = screen.getByRole('heading', { level: 2 }).closest('header');
    if (opening === null) throw new Error('No opening.');
    return within(opening)
      .getAllByRole('heading')
      .map((heading) => `${heading.tagName.toLowerCase()} ${heading.textContent ?? ''}`);
  }

  it('lists the dungeons in the view’s order and each one’s levels by number', async () => {
    await openChronicle({
      dungeons: [
        { id: 'saltworks', name: 'The Old Saltworks', description: 'A square adit is cut into the cliff.' },
        { id: 'gull_tower', name: 'The Gull Tower', description: 'A round tower of grey stone.' },
      ],
      explored: [
        exploredLevel({ dungeon_id: 'gull_tower', level_number: 1, name: 'Lamp room', description: 'Soot.' }),
        exploredLevel({
          dungeon_id: 'saltworks',
          level_number: 2,
          name: 'The Pan Halls',
          description: 'Pans.',
        }),
        exploredLevel({
          dungeon_id: 'saltworks',
          level_number: 1,
          name: 'The Brine Galleries',
          description: 'Brine.',
        }),
      ],
    });
    expect(headings()).toEqual([
      'h2 The Drowned Bell',
      'h3 Hollin Ferry',
      'h3 The Old Saltworks',
      'h4 The Brine Galleries',
      'h4 The Pan Halls',
      'h3 The Gull Tower',
      'h4 Lamp room',
    ]);
    expect(screen.getByText('A square adit is cut into the cliff.')).toBeInTheDocument();
    expect(screen.getByText('Pans.')).toBeInTheDocument();
  });

  it('names an unnamed level with a text by its number, and leaves out a level with neither', async () => {
    await openChronicle({
      dungeons: [{ id: 'gull_tower', name: 'The Gull Tower', description: '' }],
      explored: [
        exploredLevel({
          dungeon_id: 'gull_tower',
          level_number: 1,
          description: 'A spiral stair climbs the wall.',
        }),
        exploredLevel({ dungeon_id: 'gull_tower', level_number: 2, name: 'Upper Deck' }),
        exploredLevel({ dungeon_id: 'gull_tower', level_number: 3, name: ' ', description: '\n  \n' }),
      ],
    });
    expect(headings()).toEqual([
      'h2 The Drowned Bell',
      'h3 Hollin Ferry',
      'h3 The Gull Tower',
      'h4 Level 1',
      'h4 Upper Deck',
    ]);
    expect(screen.getByText('A spiral stair climbs the wall.')).toBeInTheDocument();
  });

  it('shows a dungeon with no text by its name alone', async () => {
    await openChronicle({
      dungeons: [{ id: 'gull_tower', name: 'The Gull Tower', description: '  \n\n ' }],
      explored: [exploredLevel({ dungeon_id: 'gull_tower', level_number: 1, name: 'Upper Deck' })],
    });
    const dungeon = screen.getByRole('heading', { name: 'The Gull Tower' });
    expect(dungeon.nextElementSibling).toBe(screen.getByRole('heading', { name: 'Upper Deck' }));
    expect(screen.getByRole('heading', { name: 'Upper Deck' }).nextElementSibling?.tagName).toBe('DIV');
    expect(screen.getByRole('heading', { name: 'Upper Deck' }).nextElementSibling?.textContent).toBe('❦');
  });

  it('shows a rolled dungeon by its name, and an unnamed dungeon as the dungeon', async () => {
    await openChronicle({
      dungeons: [
        { id: 'rolled', name: 'Temple', description: '' },
        { id: 'unnamed', name: '', description: 'Wet steps go down.' },
      ],
      explored: [
        exploredLevel({ dungeon_id: 'rolled', level_number: 1 }),
        exploredLevel({ dungeon_id: 'rolled', level_number: 2 }),
        exploredLevel({ dungeon_id: 'unnamed', level_number: 1 }),
      ],
    });
    expect(headings()).toEqual(['h2 The Drowned Bell', 'h3 Hollin Ferry', 'h3 Temple', 'h3 The dungeon']);
  });

  it('shows a dungeon whose name is only whitespace as the dungeon', async () => {
    await openChronicle({ dungeons: [{ id: 'blank', name: ' \t ', description: '' }], explored: [] });
    expect(headings()).toEqual(['h2 The Drowned Bell', 'h3 Hollin Ferry', 'h3 The dungeon']);
  });

  it('leaves out a level whose dungeon the view doesn’t list', async () => {
    await openChronicle({
      dungeons: [{ id: 'saltworks', name: 'The Old Saltworks', description: '' }],
      explored: [
        exploredLevel({
          dungeon_id: 'gull_tower',
          level_number: 1,
          name: 'Upper Deck',
          description: 'Wind.',
        }),
      ],
    });
    expect(headings()).toEqual(['h2 The Drowned Bell', 'h3 Hollin Ferry', 'h3 The Old Saltworks']);
    expect(screen.queryByText('Wind.')).not.toBeInTheDocument();
  });

  it('keeps the paragraphs and line breaks of a place’s text', async () => {
    await openChronicle({
      dungeons: [
        {
          id: 'saltworks',
          name: 'The Old Saltworks',
          description: 'A square adit.\n\nCut on the lintel:\nKEEP OUT',
        },
      ],
      explored: [],
    });
    const text = screen.getByRole('heading', { name: 'The Old Saltworks' }).nextElementSibling;
    expect(Array.from(text?.querySelectorAll('p') ?? []).map((p) => p.textContent)).toEqual([
      'A square adit.',
      'Cut on the lintel:KEEP OUT',
    ]);
    expect(text?.querySelectorAll('br')).toHaveLength(1);
  });

  // A guard: the chronicle reads only the player view today, so this fails only if it starts reading the
  // referee's adventure document, which names places the party hasn't reached.
  it('shows a referee only the places the party has reached, never the adventure’s other dungeons', async () => {
    const api = createFakeApi();
    api.getAdventureDocument.mockResolvedValue({
      payload: { dungeons: [{ id: 'gull_tower', name: 'The Gull Tower', description: 'A round tower.' }] },
    });
    await openChronicle(
      {
        dungeons: [{ id: 'saltworks', name: 'The Old Saltworks', description: 'A square adit.' }],
        explored: [],
      },
      'referee',
      api,
    );
    expect(headings()).toEqual(['h2 The Drowned Bell', 'h3 Hollin Ferry', 'h3 The Old Saltworks']);
    expect(screen.queryByText('A round tower.')).not.toBeInTheDocument();
  });
});

describe('the quests under the party', () => {
  it('shows a pending return alongside other quests and accepts any town when the ruleset says so', () => {
    const snapshot = exploringSnapshot();
    const game = snapshot.game;
    if (!game) throw new Error('The fixture has no game.');
    game.view.victory_pending = true;
    game.view.travel = travelView('0202');
    game.ruleset = { ...osrlibDefaultRuleset(), winning_town: 'any' };
    renderWithTable(<PartyQuests />, { snapshot });
    expect(screen.getByText('The party must reach a town to win.')).toBeInTheDocument();
    expect(screen.getByText('Break the Red Thumbs')).toBeInTheDocument();
  });

  function shown(kind: 'no_referee' | 'refereed') {
    const snapshot = exploringSnapshot();
    if (snapshot.table) snapshot.table.kind = kind;
    const objective = (id: string, name: string, state: string) => ({ id, name, state });
    const quest = (done: boolean) =>
      ({
        id: 'thumbs',
        name: 'Break the Red Thumbs',
        status: 'active',
        objectives: [
          objective('ear', 'Kill Gashnak One-Ear', done ? 'complete' : 'revealed'),
          objective('back', 'Go back to the ferry', 'revealed'),
        ],
      }) as never;
    if (snapshot.game) snapshot.game.view.quests = [quest(false)];
    const rendered = renderWithTable(<PartyQuests />, { snapshot });
    const game = rendered.store.getState().game;
    if (!game) throw new Error('The fixture has no game.');
    act(() => rendered.store.setState({ game: { ...game, view: { ...game.view, quests: [quest(true)] } } }));
    return rendered;
  }

  it("marks a quest's next step until the reader's next input", async () => {
    const { user } = shown('no_referee');
    expect(screen.getByText('Go back to the ferry')).toBeInTheDocument();
    expect(screen.getByText('New')).toBeInTheDocument();
    await user.keyboard('x');
    expect(screen.queryByText('New')).not.toBeInTheDocument();
  });

  it('marks nothing at a table with a referee', () => {
    shown('refereed');
    expect(screen.queryByText('New')).not.toBeInTheDocument();
  });
});
