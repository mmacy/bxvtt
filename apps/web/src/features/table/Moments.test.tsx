import type { FeedEntry, GameEntry } from '@bxvtt/shared/protocol';
import { act, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCombatStage, type TableStore } from '@/app';
import { fixtureSnapshot, restored } from '@/app/testing/fixtures';
import { renderWithTable, type RenderWithTableOptions } from '@/app/testing/renderWithTable';
import type * as FeedModule from '@/features/feed';
import { PlayShell } from './PlayShell';

const playSound = vi.hoisted(() => vi.fn());
vi.mock('@/features/feed', async (importOriginal) => ({
  ...(await importOriginal<typeof FeedModule>()),
  useSound: () => playSound,
}));

afterEach(() => {
  playSound.mockClear();
  act(() => useCombatStage.getState().setPlaying(false));
});

/** Adds a game entry with some events to the feed, as the server's feed frame does. */
const RUTH = 'usr_TiMm-VfZAE76oq3tfbEp1w';

function arrive(
  store: TableStore,
  commandType: string,
  events: Array<Record<string, unknown>>,
  userId: string | null = RUTH,
): void {
  const state = store.getState();
  const entry: FeedEntry = {
    seq: (state.feed.at(-1)?.seq ?? 0) + 1,
    created_at: '2026-12-18T20:00:00Z',
    user_id: userId,
    visibility: 'everyone',
    to: [],
    kind: 'game',
    command_type: commandType,
    revision: (state.game?.revision ?? 0) + 1,
    session_id: state.game?.session_id ?? '',
    messages: events.map(() => ''),
    events: events as GameEntry['events'],
  };
  act(() => store.setState({ feed: [...state.feed, entry] }));
}

const wrenLevels = {
  event_type: 'leveled_up',
  code: 'session.level.gained',
  visibility: 'player',
  character_id: 'character-0002',
  level_before: 1,
  level_after: 2,
  hp_gained: 5,
  hp_roll: 5,
  con_applied: false,
  title: 'Warrior',
};

const journal = {
  event_type: 'journal_entry_added',
  code: 'session.journal.entry_added',
  visibility: 'player',
  rounds: 300,
  text: 'The lantern gutters, and the stair below goes quiet.',
  speaker: 'The ferryman',
};

/** Raises a party member's level in the game state, as the player view states it after the award. */
function raise(store: TableStore, memberId: string, level: number): void {
  const game = store.getState().game;
  if (game === null) throw new Error('No game.');
  const party = game.view.party.map((member) => (member.id === memberId ? { ...member, level } : member));
  act(() => store.setState({ game: { ...game, view: { ...game.view, party } } }));
}

/** The play screen with the room and the story folded away, where a journal entry gets a card over the stage. */
function renderFolded(options: RenderWithTableOptions) {
  return renderWithTable(<PlayShell />, {
    ...options,
    preferences: { ...options.preferences, pageCollapsed: true },
  });
}

describe('the top of the stage', () => {
  it('shows a level gained and a journal entry that arrive after the page loads, until the viewer closes each', async () => {
    const { store, user } = renderFolded({
      snapshot: fixtureSnapshot('exploring', 'player'),
    });
    expect(screen.queryByRole('region', { name: 'Level gained' })).not.toBeInTheDocument();

    arrive(store, 'award_xp', [wrenLevels]);
    arrive(store, 'move_party', [journal]);

    const card = screen.getByRole('region', { name: 'Level gained' });
    expect(within(card).getByText('Wren reaches level 2')).toBeInTheDocument();
    expect(within(card).getByText('Gains 5 hit points and the title Warrior.')).toBeInTheDocument();
    const note = screen.getByRole('region', { name: 'Journal entry' });
    expect(within(note).getByText('From The ferryman')).toBeInTheDocument();
    expect(within(note).getByText(/the stair below goes quiet/)).toBeInTheDocument();
    // The stage reads the feed's sentence for the level once, in its polite region.
    const read = screen
      .getAllByText('Wren reaches level 2 and gains 5 hit points. Wren earns the title Warrior.')
      .filter((element) => element.getAttribute('aria-live') === 'polite');
    expect(read).toHaveLength(1);
    expect(screen.getByRole('tab', { name: /^Journal.*1 new/ })).toBeInTheDocument();

    await user.click(within(card).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: 'Level gained' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Journal entry' })).toBeInTheDocument();
    await user.click(within(note).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: 'Journal entry' })).not.toBeInTheDocument();
  });

  it('drops the old journal note on restore and shows the next entry on its own', () => {
    const { store } = renderFolded({ snapshot: fixtureSnapshot('exploring', 'player') });
    const game = store.getState().game;
    if (!game) throw new Error('No game.');
    arrive(store, 'move_party', [journal]);
    expect(screen.getByRole('region', { name: 'Journal entry' })).toHaveTextContent(journal.text);

    act(() => store.getState().receive({ type: 'game', game: restored(game) }));
    expect(screen.queryByRole('region', { name: 'Journal entry' })).not.toBeInTheDocument();
    arrive(store, 'move_party', [{ ...journal, text: 'A bell rings below.' }]);
    expect(screen.getByRole('region', { name: 'Journal entry' })).toHaveTextContent('A bell rings below.');
  });

  it('puts a journal note away when its reader walks the party on, and not when someone else does', () => {
    const { store } = renderFolded({ snapshot: fixtureSnapshot('exploring', 'player') });
    const moved = { event_type: 'party_moved', code: 'exploration.party.moved', visibility: 'player' };
    arrive(store, 'move_party', [{ ...moved, x: 1, y: 0, facing: 'east' }, journal]);
    expect(screen.getByRole('region', { name: 'Journal entry' })).toBeInTheDocument();
    arrive(store, 'move_party', [{ ...moved, x: 1, y: 1, facing: 'south' }]);
    expect(screen.getByRole('region', { name: 'Journal entry' })).toBeInTheDocument();
    const me = store.getState().user?.id ?? null;
    expect(me).not.toBe(RUTH);
    arrive(store, 'light_source', [], me);
    expect(screen.getByRole('region', { name: 'Journal entry' })).toBeInTheDocument();
    arrive(store, 'move_party', [{ ...moved, x: 2, y: 0, facing: 'east' }], me);
    expect(screen.queryByRole('region', { name: 'Journal entry' })?.hasAttribute('inert') ?? true).toBe(true);
  });

  it('chimes once for each batch of levels, when the card opens and when a level joins it', () => {
    const { store } = renderFolded({ snapshot: fixtureSnapshot('exploring', 'player') });
    arrive(store, 'award_xp', [wrenLevels]);
    expect(screen.getByRole('region', { name: 'Level gained' })).toBeInTheDocument();
    expect(playSound.mock.calls).toEqual([['level']]);

    arrive(store, 'award_xp', [
      { ...wrenLevels, character_id: 'character-0003', level_after: 2 },
      { ...wrenLevels, character_id: 'character-0001', level_after: 2 },
    ]);
    expect(
      within(screen.getByRole('region', { name: 'Level gained' })).getAllByRole('listitem'),
    ).toHaveLength(3);
    expect(playSound.mock.calls).toEqual([['level'], ['level']]);
  });

  it('puts an open journal note away while the battle board is open, and shows it once the board collapses', async () => {
    const { container, store } = renderFolded({
      snapshot: fixtureSnapshot('exploring', 'player'),
    });
    const read = () =>
      [...container.querySelectorAll('[aria-live="polite"]')].filter((region) =>
        region.textContent.includes('Journal entry. The lantern gutters'),
      );
    arrive(store, 'move_party', [journal]);
    expect(screen.getByRole('region', { name: 'Journal entry' })).toBeInTheDocument();
    expect(read()).toHaveLength(1);
    const { game, declarations } = fixtureSnapshot('battle', 'player');
    act(() => store.setState({ game, declarations }));
    expect(screen.queryByRole('region', { name: 'Journal entry' })).not.toBeInTheDocument();
    expect(read()).toHaveLength(0);
    act(() => screen.getByRole('button', { name: 'Collapse the battle board' }).click());
    expect(await screen.findByRole('region', { name: 'Journal entry' })).toBeInTheDocument();
    // The entry was read when it arrived, so the note comes back without reading it again.
    expect(read()).toHaveLength(0);
  });

  it('keeps the journal note away under the summary of a fight, and reads what was added once it closes', async () => {
    const { container, store } = renderFolded({
      snapshot: fixtureSnapshot('exploring', 'player'),
    });
    const read = (text: string) =>
      [...container.querySelectorAll('[aria-live="polite"]')].filter((region) =>
        region.textContent.includes(text),
      );
    arrive(store, 'move_party', [journal]);
    act(() => useCombatStage.getState().showAftermath(<p>The goblins are beaten</p>));
    expect(screen.queryByRole('region', { name: 'Journal entry' })).not.toBeInTheDocument();
    arrive(store, 'add_journal_entry', [{ ...journal, text: 'A bell rings below.' }]);
    expect(screen.queryByRole('region', { name: /^Journal entr/ })).not.toBeInTheDocument();
    expect(read('A bell rings below.')).toHaveLength(0);

    act(() => useCombatStage.getState().closeAftermath());
    const note = await screen.findByRole('region', { name: 'Journal entries' });
    expect(within(note).getAllByText(/the stair below goes quiet|A bell rings below/)).toHaveLength(2);
    expect(read('A bell rings below.')).toHaveLength(1);
    expect(read('the stair below goes quiet')).toHaveLength(0);
  });

  it('puts the journal note away for the whole of a battle on the grid', () => {
    const { store } = renderFolded({ snapshot: fixtureSnapshot('exploring', 'player') });
    arrive(store, 'move_party', [journal]);
    expect(screen.getByRole('region', { name: 'Journal entry' })).toBeInTheDocument();
    const { game, tactical } = fixtureSnapshot('tactical-round', 'player');
    act(() => store.setState({ game, tactical }));
    expect(screen.queryByRole('region', { name: 'Journal entry' })).not.toBeInTheDocument();
  });

  it('counts a journal entry as unread when it is the first entry in the feed', () => {
    const loaded = fixtureSnapshot('exploring', 'player');
    // A table of its own, so no read mark from another test applies.
    const snapshot = {
      ...loaded,
      table: { ...loaded.table, id: 'tbl_emptyfeedemptyfeedempt' },
      feed: { entries: [], has_more: false },
    };
    const { store } = renderFolded({ snapshot });
    expect(screen.getByRole('tab', { name: /^Journal/ })).not.toHaveAccessibleName(/new/);

    arrive(store, 'move_party', [journal]);

    expect(screen.getByRole('tab', { name: /^Journal.*1 new/ })).toBeInTheDocument();
  });

  it("marks the player's own character with a new level until they open the sheet", async () => {
    const { store, user } = renderFolded({
      snapshot: fixtureSnapshot('exploring', 'player'),
    });
    const party = screen.getByRole('list', { name: 'Marching order' });
    expect(within(party).queryByText('New level')).not.toBeInTheDocument();

    raise(store, 'character-0002', 2);
    raise(store, 'character-0003', 2);
    // Wren is Sam's, and Osric is another player's, so only Wren's row shows the badge.
    expect(within(party).getAllByText('New level')).toHaveLength(1);

    await user.click(within(party).getByRole('button', { name: 'Wren' }));
    const sheet = await screen.findByRole('dialog', { name: 'Wren' });
    expect(within(sheet).getByText('New level')).toBeInTheDocument();
    expect(within(party).queryByText('New level')).not.toBeInTheDocument();
  });

  it('waits to mark a new level until the fight has played back', () => {
    const { store } = renderFolded({ snapshot: fixtureSnapshot('exploring', 'player') });
    const party = screen.getByRole('list', { name: 'Marching order' });
    act(() => useCombatStage.getState().setPlaying(true));
    raise(store, 'character-0002', 2);
    expect(within(party).queryByText('New level')).not.toBeInTheDocument();
    act(() => useCombatStage.getState().setPlaying(false));
    expect(within(party).getByText('New level')).toBeInTheDocument();
  });

  it.each(['encounter', 'battle'] as const)('closes the level card when the party meets an %s', (mode) => {
    const { store } = renderFolded({ snapshot: fixtureSnapshot('exploring', 'player') });
    const party = () => screen.getByRole('list', { name: 'Marching order' });
    raise(store, 'character-0002', 2);
    arrive(store, 'award_xp', [wrenLevels]);
    expect(screen.getByRole('region', { name: 'Level gained' })).toBeInTheDocument();
    const { game } = fixtureSnapshot(mode, 'player');
    if (game === null) throw new Error('No game.');
    const view = {
      ...game.view,
      party: game.view.party.map((member) =>
        member.id === 'character-0002' ? { ...member, level: 2 } : member,
      ),
    };
    act(() =>
      store.setState({ game: { ...game, view, session_id: store.getState().game?.session_id ?? '' } }),
    );
    expect(screen.queryByRole('region', { name: 'Level gained' })).not.toBeInTheDocument();
    expect(within(party()).getByText('New level')).toBeInTheDocument();
  });

  it('marks a level regained after a level lost', async () => {
    const { store, user } = renderFolded({
      snapshot: fixtureSnapshot('exploring', 'player'),
    });
    const party = screen.getByRole('list', { name: 'Marching order' });
    raise(store, 'character-0002', 3);
    await user.click(within(party).getByRole('button', { name: 'Wren' }));
    await screen.findByRole('dialog', { name: 'Wren' });
    await user.keyboard('{Escape}');
    expect(within(party).queryByText('New level')).not.toBeInTheDocument();

    raise(store, 'character-0002', 2);
    expect(within(party).queryByText('New level')).not.toBeInTheDocument();
    raise(store, 'character-0002', 3);
    expect(within(party).getByText('New level')).toBeInTheDocument();
  });

  it('shows no card for a journal entry while the story is in view, and reads it once', () => {
    const { container, store } = renderWithTable(<PlayShell />, {
      snapshot: fixtureSnapshot('exploring', 'player'),
    });
    arrive(store, 'add_journal_entry', [
      {
        event_type: 'journal_entry_added',
        code: 'session.journal.entry_added',
        visibility: 'player',
        rounds: 0,
        text: 'The bell tolls once.',
        speaker: '',
      },
    ]);
    expect(screen.queryByRole('region', { name: 'Journal entry' })).toBeNull();
    const heard = [...container.querySelectorAll('[aria-live], [role="status"]')].filter((region) =>
      region.textContent?.includes('The bell tolls once.'),
    );
    expect(heard).toHaveLength(1);
  });
});
