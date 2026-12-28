/** The end of a game with no referee, the question about restoring a save, and the screen for a game that can't be loaded. */
import type { RestoreQuestion, SaveEntry } from '@bxvtt/shared/protocol';
import { act, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useTableUi } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { SavesDialog } from '@/features/referee';
import { EndScreen } from './EndScreen';
import { GameLost } from './GameLost';
import { RejoinPrompt } from './RejoinPrompt';

afterEach(() => useTableUi.getState().reset());

const save = (id: string, label: string, autosave = false): SaveEntry => ({
  id,
  session_id: 'ses',
  label,
  autosave,
  mode: 'exploring',
  clock: { rounds: 4320, turns: 72, days: 0 },
  start_hour: 8,
  adventure_name: 'The Drowned Bell',
  created_by: autosave ? null : 'usr_ben',
  created_at: new Date(Date.now() - 120_000).toISOString(),
});
const SAVES = [save('s1', 'Autosave: Entered the priory', true), save('s2', 'At the font')];

/** A game with no referee, for the reader alone or with Ben in it. */
function game({ alone = true, mode = 'exploring', finished = false } = {}): Snapshot {
  const snapshot = fixtureSnapshot('exploring', 'player');
  const [me] = snapshot.table.members.filter((member) => member.user_id === snapshot.user.id);
  if (me === undefined || snapshot.game === null) throw new Error('The fixture has no game.');
  snapshot.table = {
    ...snapshot.table,
    kind: 'no_referee',
    name: 'The Drowned Bell',
    phase: finished ? 'finished' : 'playing',
    campaign: {
      game_number: snapshot.game.game_number ?? 1,
      lasting: false,
      visit: null,
      going_on: null,
      may_ask: true,
      asker: null,
      act: null,
      carry_on:
        mode === 'game_over'
          ? { status: 'nobody', revision: snapshot.game.revision, looking: false, groups: [], leaving: [] }
          : null,
      question: null,
      adventures: [],
    },
    members: alone ? [me] : [me, { ...me, user_id: 'usr_ben', name: 'Ben' }],
  };
  snapshot.game.mode = mode as typeof snapshot.game.mode;
  return snapshot;
}

function question(snapshot: Snapshot, over: Partial<RestoreQuestion>): RestoreQuestion {
  return {
    id: 'q1',
    save: save('s1', 'Autosave: Entered the priory', true),
    user_id: 'usr_ben',
    asked_at: new Date().toISOString(),
    ends_at: new Date(Date.now() + 60_000).toISOString(),
    waiting: [snapshot.user.id],
    agreed: [],
    ...over,
  };
}

function api() {
  const fake = createFakeApi();
  fake.listSaves.mockResolvedValue({ items: SAVES });
  fake.askToRestore.mockResolvedValue({ game: null, question: null });
  return fake;
}

describe('the end of a game with no referee', () => {
  it('offers a lost party another start and its saves, and restores one after a confirmation with no warning', async () => {
    const fake = api();
    const snapshot = game({ mode: 'game_over', finished: true });
    const { user, store } = renderWithTable(<EndScreen />, { snapshot, api: fake });
    expect(screen.getByRole('button', { name: 'Start again' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/');
    expect(screen.queryByText(/referee/i)).toBeNull();
    // The party panel has the party, and nothing says that there is nothing to say.
    expect(screen.queryByRole('list', { name: 'The party' })).toBeNull();
    expect(screen.queryByText(/^(None|Nobody)$/)).toBeNull();
    const saves = screen.getByRole('region', { name: 'Restore a save' });
    await user.click(await within(saves).findByRole('button', { name: /^Restore.*Entered the priory/ }));
    const confirm = screen.getByRole('alertdialog', { name: 'Restore “Entered the priory”?' });
    expect(within(confirm).queryByText(/moment/)).toBeNull();
    await user.click(within(confirm).getByRole('button', { name: 'Restore' }));
    expect(fake.askToRestore).toHaveBeenCalledWith(store.getState().tableId, 's1');
  });

  it("offers a friend's new game in place of another one", () => {
    const snapshot = game({ alone: false, mode: 'game_over', finished: true });
    snapshot.table.next_game = { table_id: 'tbl_next', user_id: 'usr_ben' };
    renderWithTable(<EndScreen />, { snapshot, api: api() });
    expect(screen.getByText('Ben starts The Drowned Bell again.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Join' })).toHaveAttribute('href', '/tables/tbl_next');
    expect(screen.queryByRole('button', { name: 'Start again' })).toBeNull();
  });

  it('says that a party left the adventure, which is neither won nor lost', () => {
    renderWithTable(<EndScreen />, { snapshot: game({ mode: 'left', finished: true }), api: api() });
    expect(screen.getByRole('heading', { name: 'The party has left the adventure' })).toBeInTheDocument();
    expect(screen.queryByText(/victory|fallen/i)).toBeNull();
  });

  it('offers the adventures and the journal when a victorious party has no destination', async () => {
    const snapshot = game({ mode: 'victory', finished: true });
    const { user } = renderWithTable(<EndScreen />, { snapshot, api: api() });
    expect(screen.getByRole('link', { name: 'Choose another adventure' })).toHaveAttribute(
      'href',
      '/#adventures',
    );
    expect(screen.queryByRole('region', { name: 'Restore a save' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Read the journal' }));
    expect(useTableUi.getState().journalAsked).toBe(1);
  });
});

describe('the end of a game with a referee', () => {
  const ended = (role: 'referee' | 'player', mode: 'game_over' | 'victory') => {
    const snapshot = fixtureSnapshot('exploring', role);
    if (snapshot.game === null) throw new Error('The fixture has no game.');
    snapshot.game.mode = mode;
    return { snapshot, game: snapshot.game };
  };

  it('tells the dead from those turned to stone', () => {
    const { snapshot, game: over } = ended('player', 'game_over');
    const [brenna, wren] = over.view.party;
    if (brenna === undefined || wren === undefined) throw new Error('The fixture has no party.');
    for (const member of over.view.party) member.conditions = [];
    brenna.conditions = ['petrified'];
    const first = renderWithTable(<EndScreen />, { snapshot, api: api() });
    const fact = (term: string) => screen.queryByText(term, { selector: 'dt' })?.nextSibling;
    expect(fact('Dead')).toHaveTextContent('Nobody');
    expect(fact('Turned to stone')).toHaveTextContent(brenna.name);
    first.unmount();
    wren.conditions = ['petrified', 'dead'];
    renderWithTable(<EndScreen />, { snapshot, api: api() });
    expect(fact('Dead')).toHaveTextContent(wren.name);
    expect(fact('Turned to stone')).toHaveTextContent(new RegExp(`^${brenna.name}$`));
  });

  it('lets the referee place a fallen party in town with no warning, and only a fallen one', async () => {
    const fake = api();
    const { snapshot, game: over } = ended('referee', 'game_over');
    fake.sendCommand.mockResolvedValue({
      accepted: true,
      rejections: [],
      events: [],
      messages: [],
      mode: 'town',
      ended: false,
      revision: over.revision + 1,
      game: { ...over, mode: 'town', revision: over.revision + 1 },
    });
    const name = 'Place in town';
    const first = renderWithTable(<EndScreen />, { snapshot, api: fake });
    await first.user.click(screen.getByRole('button', { name }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(fake.sendCommand.mock.calls[0]?.[1]).toEqual({
      command_type: 'place_party',
      location: { kind: 'town' },
    });
    first.unmount();
    const second = renderWithTable(<EndScreen />, {
      snapshot: ended('referee', 'game_over').snapshot,
      api: api(),
      preferences: { refereeLens: false },
    });
    expect(screen.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true');
    second.unmount();
    renderWithTable(<EndScreen />, { snapshot: ended('referee', 'victory').snapshot, api: api() });
    expect(screen.queryByRole('button', { name })).toBeNull();
  });
});

describe('restoring a save during a game with no referee', () => {
  it('confirms with a person alone, and asks friends without a confirmation', async () => {
    const alone = api();
    const first = renderWithTable(<SavesDialog open onOpenChange={() => {}} />, {
      snapshot: game(),
      api: alone,
    });
    await first.user.click(await screen.findByRole('button', { name: /^Restore.*At the font/ }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('The game saves this moment first.');
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(alone.askToRestore).not.toHaveBeenCalled();
    first.unmount();

    const friends = api();
    const second = renderWithTable(<SavesDialog open onOpenChange={() => {}} />, {
      snapshot: game({ alone: false }),
      api: friends,
    });
    await second.user.click(await screen.findByRole('button', { name: /^Restore.*At the font/ }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(friends.askToRestore).toHaveBeenCalledWith(second.store.getState().tableId, 's2');
  });

  it('confirms when the only friend is away', async () => {
    const { user } = renderWithTable(<SavesDialog open onOpenChange={() => {}} />, {
      snapshot: game({ alone: false }),
      data: { away: [{ user_id: 'usr_ben', since: new Date().toISOString(), stepped_away: false }] },
      api: api(),
    });
    await user.click(await screen.findByRole('button', { name: /^Restore.*At the font/ }));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  it('says who has already asked on each button', async () => {
    const snapshot = game({ alone: false });
    renderWithTable(<SavesDialog open onOpenChange={() => {}} />, {
      snapshot,
      data: { restoreQuestion: question(snapshot, {}) },
      api: api(),
    });
    expect(await screen.findByRole('button', { name: /^Restore.*At the font/ })).toHaveAccessibleDescription(
      'Ben has already asked to restore a save.',
    );
  });

  it('asks a friend, and sends the answer', async () => {
    const fake = api();
    fake.answerRestore.mockResolvedValue({ question: null });
    const snapshot = game({ alone: false });
    const { user, store } = renderWithTable(<RejoinPrompt />, {
      snapshot,
      data: { restoreQuestion: question(snapshot, {}) },
      api: fake,
    });
    expect(
      screen.getByText('Ben wants to restore “Entered the priory”, saved at Day 1, 20:00.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep playing' }));
    expect(fake.answerRestore).toHaveBeenCalledWith(store.getState().tableId, 'q1', 'refuse');
    // Whoever agreed waits for the rest, with nothing to press.
    act(() =>
      store.setState({
        restoreQuestion: question(snapshot, { waiting: ['usr_cy'], agreed: [snapshot.user.id] }),
      }),
    );
    expect(screen.queryByRole('button')).toBeNull();
    // Someone who stepped away has no say.
    act(() => store.setState({ restoreQuestion: question(snapshot, { waiting: ['usr_cy'] }) }));
    expect(screen.queryByText(/wants to restore/)).toBeNull();
  });

  it('lets the person who asked take it back', async () => {
    const fake = api();
    fake.answerRestore.mockResolvedValue({ question: null });
    const snapshot = game({ alone: false });
    const { user, store } = renderWithTable(<RejoinPrompt />, {
      snapshot,
      data: {
        restoreQuestion: question(snapshot, { user_id: snapshot.user.id, waiting: ['usr_ben'] }),
      },
      api: fake,
    });
    expect(screen.getByText('Waiting for Ben to agree.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(fake.answerRestore).toHaveBeenCalledWith(store.getState().tableId, 'q1', 'withdraw');
  });

  it('shows one question at a time: the answer a restore needs, then a friend who comes back, then the wait', () => {
    const snapshot = game({ alone: false });
    const { store } = renderWithTable(<RejoinPrompt />, {
      snapshot,
      data: {
        restoreQuestion: question(snapshot, {}),
        rejoinRequests: [
          { id: 'rj', user_id: 'usr_cy', name: 'Cy', created_at: new Date().toISOString() } as never,
        ],
      },
      api: api(),
    });
    expect(screen.getByText(/^Ben wants to restore/)).toBeInTheDocument();
    expect(screen.queryByText('Someone wants to come back as Cy.')).toBeNull();
    const waits = question(snapshot, { user_id: snapshot.user.id, waiting: ['usr_ben'] });
    act(() => store.setState({ restoreQuestion: waits }));
    expect(screen.getByText('Someone wants to come back as Cy.')).toBeInTheDocument();
    expect(screen.queryByText('Waiting for Ben to agree.')).toBeNull();
    act(() => store.setState({ rejoinRequests: [] }));
    expect(screen.getByText('Waiting for Ben to agree.')).toBeInTheDocument();
  });
});

describe("a game with no referee that can't be loaded", () => {
  it('says why, and opens the saves', async () => {
    const snapshot = game();
    const { table } = snapshot;
    if (table.game === null) throw new Error('The fixture has no game.');
    const lost = { ...table, game: { ...table.game, missing: true } };
    const { user, store, rerender } = renderWithTable(<GameLost table={lost} />, {
      snapshot: { ...snapshot, table: lost, game: null },
      api: api(),
    });
    expect(screen.getByRole('heading', { name: "The Drowned Bell can't be loaded" })).toBeInTheDocument();
    expect(screen.getByText(/no longer has this game/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Restore a save' }));
    await user.click(await screen.findByRole('button', { name: /^Restore.*At the font/ }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent("The game can't save this moment first.");
    expect(store.getState().game).toBeNull();
    rerender(<GameLost table={{ ...table, game: { ...table.game, unreadable: true } }} />);
    expect(screen.getByText(/can't read this game/)).toBeInTheDocument();
  });

  it('lets a person who stepped away come back', () => {
    const snapshot = game({ alone: false });
    const { table, user } = snapshot;
    renderWithTable(<GameLost table={table} />, {
      snapshot: { ...snapshot, game: null },
      data: { away: [{ user_id: user.id, since: new Date().toISOString(), stepped_away: true }] },
      api: api(),
    });
    expect(screen.getByRole('button', { name: "I'm back" })).toBeInTheDocument();
  });
});
