import type { Arrival, ChatEntry, FeedEntry, GameEntry, RollEntry } from '@bxvtt/shared/protocol';
import { act, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { FeedPanel } from './FeedPanel';
import { StoryProvider } from './StoryState';

const player = fixtureSnapshot('exploring', 'player');
const SAM = player.user.id;
const RUTH = player.table.members.find((member) => member.role === 'referee')?.user_id ?? '';

function chat(seq: number, userId: string, text: string, extra: Partial<ChatEntry> = {}): ChatEntry {
  return {
    seq,
    created_at: '2026-11-22T05:30:00Z',
    user_id: userId,
    visibility: 'everyone',
    to: [],
    kind: 'chat',
    text,
    ...extra,
  };
}

function posted(text: string, extra: Partial<FeedEntry> = {}): FeedEntry {
  return chat(100, SAM, text, extra as Partial<ChatEntry>);
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const PRIORY = "Corvane's Holm is a low island of reeds and fallen walls.\n\nGrey water fills every hollow.";
const UNDERCROFT = 'Low vaults of grey stone run under the ruined cloister, their joints furred with green.';
const STAIR = /^A flight of worn steps runs down from the roofless gatehouse/;

/** An arrival with the priory's and the Undercroft's texts, as the server records it on an entry. */
function arrival(dungeon: string | null, level: string | null, levelName = 'The Undercroft'): Arrival {
  return {
    dungeon:
      dungeon === null ? null : { id: 'priory', name: "The priory on Corvane's Holm", description: dungeon },
    level:
      level === null ? null : { dungeon_id: 'priory', level_number: 1, name: levelName, description: level },
    area_id: 'gatehouse_stair',
  };
}

/** The exploring snapshot, with the entry that entered the dungeon recording this arrival. */
function arrivedSnapshot(recorded: Arrival | undefined): Snapshot {
  const snapshot = fixtureSnapshot('exploring', 'player');
  snapshot.feed.entries = snapshot.feed.entries.map((entry) =>
    entry.kind === 'game' && entry.command_type === 'enter_dungeon'
      ? { ...entry, ...(recorded === undefined ? {} : { arrival: recorded }) }
      : entry,
  );
  return snapshot;
}

function sheets() {
  return [
    ...screen
      .getByRole('region', { name: 'Story' })
      .querySelectorAll<HTMLElement>('li [data-adventure-words]'),
  ];
}

/** Makes the window as narrow as a phone, where the feed is a drawer over the map. */
function narrowWindow() {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query.includes('max-width'),
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  );
}

/** The story inside its provider, as the play screen has it. */
function Story({ visible = true }: { visible?: boolean }) {
  return (
    <StoryProvider visible={visible}>
      <FeedPanel />
    </StoryProvider>
  );
}

describe('FeedPanel', () => {
  it('reads an entry stored before the start hour as elapsed time, and a new one as the time of day', () => {
    // The fixture's entries were stored before the server recorded a start hour.
    const { unmount } = renderWithTable(<Story />);
    const elapsed = screen.getAllByTitle('Game time: 30 minutes in');
    expect(elapsed.length).toBeGreaterThan(0);
    expect(elapsed[0]).toHaveTextContent('Game time 30 minutes in');
    unmount();
    const snapshot = fixtureSnapshot('exploring', 'player');
    snapshot.feed.entries = snapshot.feed.entries.map((entry) =>
      entry.kind === 'game' ? { ...entry, start_hour: 8 } : entry,
    );
    renderWithTable(<Story />, { snapshot });
    expect(screen.getAllByTitle('Game time: Day 1, 08:30').length).toBeGreaterThan(0);
    expect(screen.queryByTitle('Game time: 30 minutes in')).toBeNull();
  });

  it('heads the panel, so the arrival sheets’ headings sit under it', () => {
    renderWithTable(<Story />);
    expect(screen.getByRole('heading', { level: 2, name: 'Story' })).toBeVisible();
  });

  it('narrates the game log from the snapshot', () => {
    renderWithTable(<Story />);
    expect(screen.getByText(/The party enters the gatehouse stair/)).toBeInTheDocument();
    expect(screen.getByText('The Drowned Bell')).toBeInTheDocument();
  });

  it('sends a message with Enter and adds a line with Shift+Enter', async () => {
    const { api, user, store } = renderWithTable(<Story />);
    api.postFeed.mockResolvedValue(posted('Hello\nthere'));
    const box = screen.getByRole('textbox', { name: 'Message the table' });
    await user.type(box, 'Hello{Shift>}{Enter}{/Shift}there{Enter}');
    expect(api.postFeed).toHaveBeenCalledWith(store.getState().tableId, { text: 'Hello\nthere' });
    expect(box).toHaveValue('');
    expect(screen.getByText(/Hello\s+there/)).toBeInTheDocument();
  });

  it('whispers with /w', async () => {
    const { api, user, store } = renderWithTable(<Story />);
    api.postFeed.mockResolvedValue(posted('Is it trapped?', { visibility: 'users', to: [RUTH] }));
    await user.type(
      screen.getByRole('textbox', { name: 'Message the table' }),
      '/w Ruth Is it trapped?{Enter}',
    );
    expect(api.postFeed).toHaveBeenCalledWith(store.getState().tableId, {
      text: 'Is it trapped?',
      to: [RUTH],
    });
    expect(await screen.findByText(/Only you and Ruth can see this/)).toBeInTheDocument();
  });

  it('explains a roll it can’t read without sending it', async () => {
    const { api, user } = renderWithTable(<Story />);
    await user.type(screen.getByRole('textbox', { name: 'Message the table' }), '/roll 2x6{Enter}');
    expect(api.postFeed).not.toHaveBeenCalled();
    expect(screen.getByText(/isn't a dice roll/).closest('[role="alert"]')).not.toBeNull();
  });

  it('lists the commands when you type a slash', async () => {
    const { user } = renderWithTable(<Story />);
    await user.type(screen.getByRole('textbox', { name: 'Message the table' }), '/');
    const list = screen.getByRole('listbox', { name: 'Commands' });
    expect(
      within(list)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(expect.arrayContaining([expect.stringContaining('/roll 2d6+1')]));
    expect(within(list).queryByText(/roll secret/)).not.toBeInTheDocument();
  });

  it('builds a roll in the dice tray', async () => {
    const { api, user, store } = renderWithTable(<Story />);
    const roll: RollEntry = {
      seq: 100,
      created_at: new Date().toISOString(),
      user_id: SAM,
      visibility: 'everyone',
      to: [],
      kind: 'roll',
      expression: '2d6+1',
      comment: 'to force the door',
      total: 20,
      rolls: [{ rolls: [6, 6], modifier: 1, multiplier: 1, total: 13 }],
      seed: 1,
      secret: false,
    };
    api.postFeed.mockResolvedValue(roll);
    await user.click(screen.getByRole('button', { name: 'Dice tray' }));
    await user.click(screen.getByRole('button', { name: 'Add a d6' }));
    await user.click(screen.getByRole('button', { name: 'Add another d6, 1 chosen' }));
    await user.click(screen.getByRole('button', { name: 'Increase modifier' }));
    await user.type(screen.getByLabelText('Roll label'), 'to force the door');
    await user.click(screen.getByRole('button', { name: 'Roll 2d6+1' }));
    expect(api.postFeed).toHaveBeenCalledWith(store.getState().tableId, {
      text: '/roll 2d6+1 to force the door',
    });
  });

  it('keeps Send and the dice tray’s buttons reachable and says why each is unavailable', async () => {
    const { api, user } = renderWithTable(<Story />);
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).toHaveAttribute('aria-disabled', 'true');
    await user.click(send);
    expect(api.postFeed).not.toHaveBeenCalled();
    await user.type(screen.getByRole('textbox', { name: 'Message the table' }), 'Hello');
    expect(screen.getByRole('button', { name: 'Send' })).not.toHaveAttribute('aria-disabled');

    // The panel remembers a tray from an earlier test, so open it only when it is closed and start it empty.
    if (screen.queryByRole('region', { name: 'Dice tray' }) === null)
      await user.click(screen.getByRole('button', { name: 'Dice tray' }));
    const clear = screen.getByRole('button', { name: 'Clear' });
    if (clear.getAttribute('aria-disabled') !== 'true') await user.click(clear);
    expect(screen.getByRole('button', { name: 'More dice' })).toHaveAccessibleDescription(
      'Choose a die first.',
    );
    expect(screen.getByRole('button', { name: 'Clear' })).toHaveAccessibleDescription(
      'The tray is already empty.',
    );
    await user.click(screen.getByRole('button', { name: 'Add a d6' }));
    expect(screen.getByRole('button', { name: 'Fewer dice' })).not.toHaveAttribute('aria-disabled');
    expect(screen.getByRole('button', { name: 'Clear' })).not.toHaveAttribute('aria-disabled');
  });

  it('keeps the draft when the panel closes and opens again', async () => {
    const first = renderWithTable(<Story />);
    await first.user.type(screen.getByRole('textbox', { name: 'Message the table' }), 'half a thought');
    first.unmount();
    renderWithTable(<Story />);
    expect(screen.getByRole('textbox', { name: 'Message the table' })).toHaveValue('half a thought');
  });

  it('shows referee events only to a referee with the lens on', () => {
    const referee = fixtureSnapshot('exploring', 'referee');
    const hidden = /^Trigger fired: /;
    const lensOn = renderWithTable(<Story />, { snapshot: referee });
    expect(screen.getByText(hidden)).toBeInTheDocument();
    lensOn.unmount();
    renderWithTable(<Story />, {
      snapshot: fixtureSnapshot('exploring', 'referee'),
      preferences: { refereeLens: false },
    });
    expect(screen.queryByText(hidden)).not.toBeInTheDocument();
    expect(screen.getByText(/The party enters the gatehouse stair/)).toBeInTheDocument();
  });

  it('shows the dice detail of a line on demand', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const attack: GameEntry = {
      seq: 50,
      created_at: '2026-11-22T05:40:00Z',
      user_id: SAM,
      visibility: 'everyone',
      to: [],
      kind: 'game',
      command_type: 'resolve_battle_round',
      revision: 30,
      session_id: snapshot.game?.session_id ?? '',
      events: [
        {
          event_type: 'attack_rolled',
          code: 'combat.attack.missed',
          visibility: 'player',
          attacker_id: 'character-0001',
          defender_id: 'group-0001',
          roll: 4,
          modifier: 1,
          total: 5,
          target: 13,
          armour_class: 6,
          attack_name: 'sword',
        } as unknown as GameEntry['events'][number],
      ],
      messages: ['Brenna misses.'],
    };
    snapshot.feed.entries.push(attack);
    const { user } = renderWithTable(<Story />, { snapshot });
    const line = screen.getByRole('button', { name: /misses/ });
    expect(line).toHaveAttribute('aria-expanded', 'false');
    await user.click(line);
    expect(line).toHaveAttribute('aria-expanded', 'true');
  });

  it('shows a journal handout with its paragraphs, and marks a search in it', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const handout: GameEntry = {
      seq: 70,
      created_at: '2026-11-22T05:45:00Z',
      user_id: RUTH,
      visibility: 'everyone',
      to: [],
      kind: 'game',
      command_type: 'add_journal_entry',
      revision: 31,
      session_id: snapshot.game?.session_id ?? '',
      clock_rounds: 0,
      start_hour: 8,
      events: [
        {
          event_type: 'journal_entry_added',
          code: 'session.journal.entry_added',
          visibility: 'player',
          rounds: 0,
          text: 'Scratched on the wall of the Café:\n\nIIII IIII\nIIII I\n\nThe last stroke is fresh.',
          speaker: 'Sister Halda',
        } as unknown as GameEntry['events'][number],
      ],
      messages: [],
    };
    snapshot.feed.entries.push(handout);
    const { user } = renderWithTable(<Story />, { snapshot });
    const paper = screen.getByText('The last stroke is fresh.').closest('[data-surface="paper"]');
    expect(Array.from(paper?.querySelectorAll('[data-variant] > p') ?? []).map((p) => p.textContent)).toEqual(
      ['Scratched on the wall of the Café:', 'IIII IIIIIIII I', 'The last stroke is fresh.'],
    );
    expect(within(paper as HTMLElement).getByText('Day 1, 08:00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Search the story' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search the story' }), 'cafe');
    const listed = screen.getByText('The last stroke is fresh.').closest('[data-surface="paper"]');
    expect(Array.from(listed?.querySelectorAll('mark') ?? []).map((mark) => mark.textContent)).toEqual([
      'Café',
    ]);
    // The speaker in the label row is marked too, because the search matches it.
    const search = screen.getByRole('searchbox', { name: 'Search the story' });
    await user.clear(search);
    await user.type(search, 'halda');
    const spoken = screen.getByText('The last stroke is fresh.').closest('[data-surface="paper"]');
    expect(Array.from(spoken?.querySelectorAll('mark') ?? []).map((mark) => mark.textContent)).toEqual([
      'Halda',
    ]);
  });

  it('filters to messages', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    snapshot.feed.entries.push(chat(60, RUTH, 'Roll for initiative, please.'));
    const { user } = renderWithTable(<Story />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Filter the story: All' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Messages' }));
    expect(screen.getByText('Roll for initiative, please.')).toBeInTheDocument();
    expect(screen.queryByText(/The party enters the gatehouse stair/)).not.toBeInTheDocument();
  });

  it('marks entries that arrive behind another tab as unread, and stays quiet', () => {
    const { store, container } = renderWithTable(<Story visible={false} />);
    act(() => {
      store.getState().receive({ type: 'feed', entry: chat(80, RUTH, 'The bell tolls again.') });
    });
    expect(screen.getByRole('separator', { name: 'New entries' })).toBeInTheDocument();
    const live = container.querySelector('[aria-live="polite"][aria-atomic="true"]');
    expect(live?.textContent).toBe('');
  });

  it('keeps the name on what a person wrote before they came back through a friend, and names nobody who left', () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const gone = 'usr_gonegonegonegonegonegone';
    const before = 'usr_beforebeforebeforebefo';
    snapshot.table = {
      ...snapshot.table,
      earlier_profiles: [{ user_id: before, member_user_id: RUTH, name: 'Ada', color: '#56b4e9' }],
    };
    snapshot.feed.entries = [chat(80, before, 'Mind the step.'), chat(81, gone, 'Farewell.')];
    renderWithTable(<Story />, { snapshot });
    const story = screen.getByRole('region', { name: 'Story' });
    expect(within(story).getByText('Mind the step.').closest('article')).toHaveTextContent('Ada');
    expect(within(story).getByText('Farewell.').closest('article')).toHaveTextContent('A former member');
  });

  it('puts the divider where a person was when they went away', () => {
    const { store } = renderWithTable(<Story />);
    const away = [{ user_id: SAM, since: '2026-11-22T05:30:00Z', stepped_away: true }];
    const left: FeedEntry = {
      ...chat(80, SAM, ''),
      kind: 'system',
      code: 'member_away',
      params: { user_id: SAM },
    } as unknown as FeedEntry;
    act(() => {
      store.setState((state) => ({ away, feed: [...state.feed, left] }));
    });
    act(() => {
      store.setState((state) => ({ feed: [...state.feed, chat(81, RUTH, 'The bell tolls again.')] }));
    });
    expect(screen.queryByRole('separator', { name: 'New entries' })).not.toBeInTheDocument();
    act(() => store.setState({ away: [] }));
    const divider = screen.getByRole('separator', { name: 'New entries' });
    expect(
      divider.compareDocumentPosition(screen.getByText('The bell tolls again.')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('announces entries from others while the feed is shown', () => {
    const { store, container } = renderWithTable(<Story />);
    act(() => {
      store.getState().receive({ type: 'feed', entry: chat(81, RUTH, 'Roll for surprise.') });
    });
    const live = container.querySelector('[aria-live="polite"][aria-atomic="true"]');
    expect(live?.textContent).toBe('Ruth: Roll for surprise.');
  });

  it("shows the dungeon's and the level's texts under the line for a first arrival, each under its name (F-04)", () => {
    renderWithTable(<Story />, { snapshot: arrivedSnapshot(arrival(PRIORY, UNDERCROFT)) });
    const [sheet, level, ...others] = sheets();
    expect(others).toHaveLength(0);
    if (sheet === undefined || level === undefined) throw new Error('No texts for the arrival.');
    expect(within(sheet).getByRole('heading', { level: 3 })).toHaveTextContent(
      "The priory on Corvane's Holm",
    );
    expect(within(sheet).getByText(/^Grey water fills every hollow/)).toBeInTheDocument();
    expect(within(level).getByRole('heading', { level: 3 })).toHaveTextContent('The Undercroft');
    expect(within(level).getByText(/^Low vaults of grey stone/)).toBeInTheDocument();
    // The adventure's words have no paper. A journal entry keeps its own.
    expect(sheet.closest('[data-surface="paper"]')).toBeNull();
    // The sheet sits with the line for entering the dungeon, which names the place.
    expect(sheet.closest('li')?.textContent).toMatch(/^The party enters the priory on Corvane's Holm/);
  });

  describe('the author’s line about the creatures the party meets', () => {
    const LINE = 'Two keepers play dice.';
    const met = (
      seq: number,
      revision: number,
      session_id: string,
      command_type = 'move_party',
      description = LINE,
    ): GameEntry =>
      ({
        seq,
        created_at: '2026-11-22T05:40:00Z',
        user_id: SAM,
        visibility: 'everyone',
        to: [],
        kind: 'game',
        command_type,
        revision,
        session_id,
        messages: [],
        events: [
          {
            code: 'encounter.started',
            event_type: 'encounter_started',
            visibility: 'player',
            monster_name: 'keeper',
            monster_name_plural: 'keepers',
            count: 2,
            distance_feet: 20,
            description,
          },
        ],
      }) as unknown as GameEntry;

    /** The party in its room after it met the keepers twice, where the room has a line about them, or none. */
    function afterMeetings(roomLine: string): Snapshot {
      const snapshot = fixtureSnapshot('exploring', 'player');
      const game = snapshot.game;
      if (!game) throw new Error('No game in the fixture.');
      const [x, y] = game.view.location.position ?? [];
      for (const area of game.view.explored.flatMap((level) => level.areas))
        if (area.cells.some((cell) => cell[0] === x && cell[1] === y)) area.groups_description = roomLine;
      const last = snapshot.feed.entries.at(-1)?.seq ?? 0;
      snapshot.feed.entries.push(
        met(last + 1, game.revision, game.session_id),
        met(last + 2, game.revision, game.session_id, 'approach'),
        met(last + 3, game.revision, game.session_id),
      );
      return snapshot;
    }
    const told = () => screen.queryAllByText(LINE).map((text) => text.closest('li')?.textContent);

    it('follows the first meeting alone, once the room no longer shows it', () => {
      const { unmount } = renderWithTable(<Story />, { snapshot: afterMeetings(LINE) });
      expect(told()).toEqual([]);
      unmount();
      renderWithTable(<Story />, { snapshot: afterMeetings('The keepers listen.') });
      expect(told()).toEqual([expect.stringMatching(/^The party meets 2 keepers, 20 feet away\..*dice\.$/)]);
    });

    it('waits for the game that the entry belongs to', () => {
      const snapshot = afterMeetings('');
      const { game } = snapshot;
      if (!game) throw new Error('No game in the fixture.');
      snapshot.feed.entries = [met(900, game.revision + 1, game.session_id)];
      renderWithTable(<Story />, { snapshot });
      expect(told()).toEqual([]);
    });

    it('is in a phone’s story while the room has it, because the story covers the room', () => {
      narrowWindow();
      renderWithTable(<Story />, { snapshot: afterMeetings(LINE) });
      expect(told()).toHaveLength(1);
    });

    it('is found by a search while the room has it', async () => {
      const { user } = renderWithTable(<Story />, { snapshot: afterMeetings(LINE) });
      await user.click(screen.getByRole('button', { name: 'Search the story' }));
      await user.type(screen.getByRole('searchbox', { name: 'Search the story' }), 'play dice');
      expect(document.querySelectorAll('li [data-adventure-words] mark')).toHaveLength(1);
    });
  });

  it("heads a lone place's text with its name, and leaves out a place with no text", () => {
    renderWithTable(<Story />, { snapshot: arrivedSnapshot(arrival('  ', UNDERCROFT, '')) });
    const [sheet] = sheets();
    if (sheet === undefined) throw new Error('No text for the arrival.');
    expect(sheets()).toHaveLength(1);
    expect(within(sheet).getByRole('heading', { level: 3 })).toHaveTextContent('Level 1');
    expect(within(sheet).getByText(UNDERCROFT)).toBeInTheDocument();
  });

  it('shows no sheet for a return, or for an arrival whose texts are empty or whitespace (F-05)', () => {
    const blank = renderWithTable(<Story />, { snapshot: arrivedSnapshot(arrival('', ' \n\t')) });
    expect(sheets()).toHaveLength(0);
    blank.unmount();
    renderWithTable(<Story />, { snapshot: arrivedSnapshot(undefined) });
    expect(sheets()).toHaveLength(0);
  });

  it('keeps a row as its entry recorded it, wherever the party is now and after a reload', () => {
    const snapshot = arrivedSnapshot(arrival(PRIORY, UNDERCROFT));
    // The players are being shown another arrival now, which belongs to the scene panel, not to this row.
    if (snapshot.game) snapshot.game.arrival = arrival('Somewhere else entirely.', null);
    const first = renderWithTable(<Story />, { snapshot });
    const before = sheets().map((sheet) => sheet.textContent);
    expect(before).toHaveLength(2);
    expect(screen.queryByText('Somewhere else entirely.')).toBeNull();
    first.unmount();
    renderWithTable(<Story />, { snapshot: structuredClone(snapshot) });
    expect(sheets().map((sheet) => sheet.textContent)).toEqual(before);
  });

  it('names the adventure the party resumed even when the table plays another game', () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const resumed: GameEntry = {
      seq: 50,
      created_at: '2026-11-22T05:40:00Z',
      user_id: RUTH,
      visibility: 'everyone',
      to: [],
      kind: 'game',
      command_type: 'resume_adventure',
      revision: 1,
      session_id: 'return',
      adventure_name: 'The Old Well',
      events: [
        {
          event_type: 'adventure_resumed',
          code: 'session.adventure.resumed',
          visibility: 'player',
          rounds_away: 0,
        },
      ],
      messages: [],
    };
    snapshot.feed.entries.push(resumed, {
      ...resumed,
      seq: 51,
      session_id: 'older',
      adventure_name: undefined,
    });
    renderWithTable(<Story />, { snapshot });
    const story = within(screen.getByRole('region', { name: 'Story' }));
    expect(story.getByText('The Old Well')).toBeVisible();
    expect(story.getByText('Play continues')).toBeVisible();
    expect(story.queryByText(/New session/)).toBeNull();
  });

  it("shows the adventure's description under the start divider, and nothing for an empty one (F-03)", () => {
    const described = fixtureSnapshot('exploring', 'player');
    described.feed.entries = described.feed.entries.map((entry) =>
      entry.kind === 'system' && entry.code === 'game_started'
        ? { ...entry, params: { ...entry.params, adventure_description: 'On still nights, a bell tolls.' } }
        : entry,
    );
    const first = renderWithTable(<Story />, { snapshot: described });
    const text = screen.getByText('On still nights, a bell tolls.');
    expect(text.closest('[data-adventure-words]')?.parentElement?.parentElement).toBe(
      screen.getByText('The Drowned Bell').parentElement,
    );
    first.unmount();
    const blank = structuredClone(described);
    blank.feed.entries = blank.feed.entries.map((entry) =>
      entry.kind === 'system' && entry.code === 'game_started'
        ? { ...entry, params: { ...entry.params, adventure_description: '  ' } }
        : entry,
    );
    renderWithTable(<Story />, { snapshot: blank });
    const divider = screen.getByText('The Drowned Bell').parentElement;
    expect(divider?.textContent).toMatch(/Ruth started the game\./);
    expect(divider?.querySelector('[data-adventure-words]')).toBeNull();
  });

  it("opens a room's line to its level and its text, and keeps the level alone for a room with none (F-06, F-07)", async () => {
    const { user, unmount } = renderWithTable(<Story />);
    const line = screen.getByRole('button', { name: /The party enters the gatehouse stair/ });
    expect(line).toHaveAttribute('aria-expanded', 'false');
    // A line with a room's text shows a scroll, not a die, which means dice.
    expect(line.querySelector('.lucide-scroll')).not.toBeNull();
    await user.click(line);
    expect(line).toHaveAttribute('aria-expanded', 'true');
    const detail = document.getElementById(line.getAttribute('aria-controls') ?? '');
    expect(detail?.querySelector('p')?.textContent).toBe("Level 1 of the priory on Corvane's Holm.");
    expect(
      within(detail ?? document.body)
        .getByText(STAIR)
        .closest('[data-surface="paper"]'),
    ).not.toBeNull();
    unmount();

    const bare = fixtureSnapshot('exploring', 'player');
    for (const level of bare.game?.view.explored ?? []) {
      for (const area of level.areas) area.description = '';
    }
    const second = renderWithTable(<Story />, { snapshot: bare });
    const plain = screen.getByRole('button', { name: /The party enters the gatehouse stair/ });
    expect(plain.querySelector('.lucide-chevron-down')).not.toBeNull();
    await second.user.click(plain);
    const plainDetail = document.getElementById(plain.getAttribute('aria-controls') ?? '');
    expect(plainDetail?.textContent).toBe("Level 1 of the priory on Corvane's Holm.");
    expect(plainDetail?.querySelector('[data-surface="paper"]')).toBeNull();
  });

  it("finds and marks the text on a sheet and in a room's line, which it opens", async () => {
    const { user } = renderWithTable(<Story />, {
      snapshot: arrivedSnapshot(arrival(PRIORY, UNDERCROFT)),
    });
    await user.click(screen.getByRole('button', { name: 'Search the story' }));
    const search = screen.getByRole('searchbox', { name: 'Search the story' });
    await user.type(search, 'furred');
    const [, sheet] = sheets();
    expect(Array.from(sheet?.querySelectorAll('mark') ?? []).map((mark) => mark.textContent)).toEqual([
      'furred',
    ]);
    await user.clear(search);
    await user.type(search, 'hooded monk');
    const line = screen.getByRole('button', { name: /The party enters the gatehouse stair/ });
    expect(line).toHaveAttribute('aria-expanded', 'true');
    const detail = document.getElementById(line.getAttribute('aria-controls') ?? '');
    expect(Array.from(detail?.querySelectorAll('mark') ?? []).map((mark) => mark.textContent)).toEqual([
      'hooded monk',
    ]);
    await user.clear(search);
    expect(screen.getByRole('button', { name: /The party enters the gatehouse stair/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('leaves an arrival to the scene panel beside the map, and reads it when the feed covers the map', () => {
    const arrived: GameEntry = {
      seq: 90,
      created_at: '2026-11-22T05:50:00Z',
      user_id: RUTH,
      visibility: 'everyone',
      to: [],
      kind: 'game',
      command_type: 'use_stairs',
      revision: 40,
      session_id: 'ses_one',
      events: [
        {
          code: 'exploration.location.entered',
          visibility: 'player',
          event_type: 'location_entered',
          location_kind: 'level',
          location_id: 'priory',
          display_name: "The priory on Corvane's Holm",
          area_name: '',
          level_number: 2,
          dungeon_id: null,
          via: 'stairs_down',
        } as unknown as GameEntry['events'][number],
      ],
      messages: [''],
      names: { members: {}, groups: {}, monsters: {}, items: {}, levels: { 'priory:2': 'The Crypts' } },
    };
    const wide = renderWithTable(<Story />);
    act(() => {
      wide.store.getState().receive({ type: 'feed', entry: arrived });
    });
    const live = () => document.querySelector('[aria-live="polite"][aria-atomic="true"]');
    expect(live()?.textContent).toBe('');
    wide.unmount();

    narrowWindow();
    const narrow = renderWithTable(<Story />);
    act(() => {
      narrow.store.getState().receive({ type: 'feed', entry: arrived });
    });
    expect(live()?.textContent).toBe("The party descends to the Crypts in the priory on Corvane's Holm.");
  });
});

describe('an initiative roll with a line for each combatant', () => {
  function initiative(): Snapshot {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const total = (key: string, value: number) => ({ key, rolls: [value], modifier: 0, total: value });
    const entry: GameEntry = {
      seq: 9000,
      created_at: '2026-11-22T05:40:00Z',
      user_id: RUTH,
      visibility: 'everyone',
      to: [],
      kind: 'game',
      command_type: 'declare_tactical_round',
      revision: 9000,
      session_id: snapshot.game?.session_id ?? '',
      events: [
        {
          event_type: 'tactical_initiative_rolled',
          code: 'combat.initiative.rolled',
          visibility: 'player',
          mode: 'individual',
          entries: [
            total('character-0001', 2),
            total('character-0002', 5),
            total('character-0003', 3),
            total('monster-0001', 4),
          ],
          order: ['character-0002', 'monster-0001', 'character-0003', 'character-0001'],
          fixed: [],
          unseen: [],
        } as unknown as GameEntry['events'][number],
      ],
      messages: [''],
    };
    snapshot.feed.entries = [...snapshot.feed.entries, entry];
    return snapshot;
  }
  const linesOf = (list: HTMLElement) =>
    within(list)
      .getAllByRole('listitem')
      .map((item) => item.textContent);

  it('lists them in the order of initiative in the story', async () => {
    const { user } = renderWithTable(<Story />, { snapshot: initiative() });
    const button = await screen.findByRole('button', { name: /^Initiative order:/ });
    await user.click(button);
    const detail = document.getElementById(button.getAttribute('aria-controls') ?? '');
    if (detail === null) throw new Error('The entry has no detail.');
    expect(linesOf(within(detail).getByRole('list'))).toEqual([
      'Wren rolled 5.',
      expect.stringMatching(/ rolled 4\.$/),
      'Osric rolled 3.',
      'Brenna rolled 2.',
    ]);
  });

  it("lists the reader's members above the others in Yours", async () => {
    const { user } = renderWithTable(<Story />, { snapshot: initiative() });
    await user.click(screen.getByRole('button', { name: 'Filter the story: All' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Rolls' }));
    const row = () => screen.getByText('Initiative').closest('li') as HTMLElement;
    expect(within(row()).queryByText('Others')).toBeNull();
    expect(linesOf(within(row()).getByRole('list'))).toHaveLength(4);
    await user.click(screen.getByRole('radio', { name: 'Yours' }));
    expect(linesOf(within(row()).getByRole('list', { name: 'Others' }))).toEqual([
      expect.stringMatching(/ rolled 4\.$/),
      'Osric rolled 3.',
    ]);
    expect(linesOf(within(row()).getAllByRole('list')[0] as HTMLElement)).toEqual([
      'Wren rolled 5.',
      'Brenna rolled 2.',
    ]);
  });
});

describe('the Rolls view’s Yours for a referee', () => {
  /** The exploring snapshot, with a goblin's attack on Brenna, whom a player plays. */
  function goblinAttack(): Snapshot {
    const snapshot = fixtureSnapshot('exploring', 'referee');
    const entry: GameEntry = {
      seq: 9000,
      created_at: '2026-11-22T05:40:00Z',
      user_id: RUTH,
      visibility: 'everyone',
      to: [],
      kind: 'game',
      command_type: 'resolve_battle_round',
      revision: 9000,
      session_id: snapshot.game?.session_id ?? '',
      events: [
        {
          event_type: 'attack_rolled',
          code: 'combat.attack.hit',
          visibility: 'player',
          attacker_id: 'monster-0001',
          defender_id: 'character-0001',
          attack_name: 'Sword',
          back_stab: false,
          roll: 14,
          modifier: 1,
          total: 15,
          required: 13,
          defender_ac: 6,
          natural: 14,
        } as unknown as GameEntry['events'][number],
      ],
      messages: [''],
    };
    snapshot.feed.entries = [...snapshot.feed.entries, entry];
    return snapshot;
  }

  async function yours(refereeLens: boolean) {
    const view = renderWithTable(<Story />, { snapshot: goblinAttack(), preferences: { refereeLens } });
    await view.user.click(screen.getByRole('button', { name: 'Filter the story: All' }));
    await view.user.click(await screen.findByRole('menuitemradio', { name: 'Rolls' }));
    await view.user.click(screen.getByRole('radio', { name: 'Yours' }));
    return view;
  }

  it('lists a monster’s roll with the lens on', async () => {
    await yours(true);
    expect(screen.queryByText('No rolls')).toBeNull();
  });

  it('lists only the rolls for the referee’s own characters with the lens off', async () => {
    await yours(false);
    expect(screen.getByText('No rolls')).toBeInTheDocument();
  });
});
