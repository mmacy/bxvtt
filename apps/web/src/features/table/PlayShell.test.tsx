import type { FeedEntry } from '@bxvtt/shared/protocol';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { isValidElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  END_GRACE_MS,
  END_STALL_MS,
  ShortcutLayer,
  useCombatStage,
  useMapBus,
  usePreferences,
  useRefereePerson,
  useRegisteredShortcuts,
  useTableUi,
} from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { onHex } from '@/app/testing/views';
import type { AftermathProps } from '@/features/combat/Aftermath';
import { PlayShell } from './PlayShell';

/** What the shortcuts list says of the key of the page column, and of the key of the room in it. */
function PageKeys() {
  const keys = useRegisteredShortcuts();
  const labelOf = (id: string) => keys.find((each) => each.id === id)?.label;
  return (
    <>
      <p data-testid="page-key">{labelOf('table.page')}</p>
      <p data-testid="room-key">{labelOf('explore.scene')}</p>
    </>
  );
}

describe('PlayShell', () => {
  it("shows the mode, the clock, and the caller in a player's exploring game", () => {
    renderWithTable(<PlayShell />, { snapshot: fixtureSnapshot('exploring', 'player') });
    const name = screen.getByRole('heading', { name: 'Thursday at the Drowned Bell' });
    const topBar = name.closest('header');
    if (topBar === null) throw new Error('The table name is outside the top bar.');
    expect(within(topBar).getByText('Exploring')).toBeInTheDocument();
    expect(within(topBar).getByText('30 minutes in')).toBeInTheDocument();
    expect(screen.getByText('You are the caller.')).toBeInTheDocument();
    expect(screen.getByRole('toolbar', { name: 'Map tools' })).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Referee lens' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Referee/ })).not.toBeInTheDocument();
  });

  describe('the end of the game behind the drawer of a phone', () => {
    const phone = () =>
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query.includes('max-width'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
    afterEach(() => vi.unstubAllGlobals());

    /** Opens the drawer, focuses something in it, and wins the game. */
    async function win(prepare: (drawer: HTMLElement) => void | Promise<void>) {
      phone();
      const snapshot = fixtureSnapshot('town', 'player');
      const rendered = renderWithTable(<PlayShell />, { snapshot, preferences: { dockTab: 'story' } });
      await rendered.user.click(screen.getByRole('button', { name: 'Open table panels' }));
      await prepare(await screen.findByRole('dialog', { name: 'Table panels' }));
      const { game } = rendered.store.getState();
      if (game === null) throw new Error('The fixture has no game.');
      act(() =>
        rendered.store.setState({
          game: { ...game, mode: 'victory', view: { ...game.view, mode: 'victory' } },
        }),
      );
      return rendered;
    }

    it('closes the drawer and puts focus on the result', async () => {
      await win(() => {});
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Table panels' })).toBeNull());
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Victory' })).toHaveFocus());
    });

    it('stays out of the way of someone who is writing', async () => {
      await win((drawer) => {
        const field = within(drawer).getByRole('textbox');
        field.focus();
        fireEvent.change(field, { target: { value: 'Well played' } });
      });
      expect(screen.getByRole('dialog', { name: 'Table panels' })).toBeInTheDocument();
      expect(document.activeElement).toHaveValue('Well played');
    });
  });

  it('shows the town stage without map tools in town', () => {
    renderWithTable(<PlayShell />, { snapshot: fixtureSnapshot('town', 'player') });
    expect(screen.getByText('In town')).toBeInTheDocument();
    expect(screen.queryByRole('toolbar', { name: 'Map tools' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rules reference' })).toBeInTheDocument();
  });

  it('has a plain stage for a party on its way back to an adventure', () => {
    const snapshot = onHex(fixtureSnapshot('town', 'player'), '0404');
    if (snapshot.game === null) throw new Error('The fixture has no game.');
    snapshot.game.mode = 'returning';
    snapshot.game.view.mode = 'returning';
    renderWithTable(<PlayShell />, { snapshot });
    expect(within(screen.getByRole('main')).getByText('Resuming')).toBeInTheDocument();
    expect(screen.queryByRole('toolbar', { name: 'Map tools' })).not.toBeInTheDocument();
  });

  it.each(['traveling', 'encounter'] as const)(
    'has the map of the country outdoors, with its two tools, in the mode %s',
    async (mode) => {
      const snapshot = onHex(fixtureSnapshot('town', 'referee'), '0404');
      if (snapshot.game === null) throw new Error('The fixture has no game.');
      snapshot.game.mode = mode;
      snapshot.game.view.mode = mode;
      renderWithTable(<PlayShell />, { snapshot });
      act(() => useMapBus.getState().setTool('draw'));
      expect(await screen.findByRole('application', { name: 'Map of The marsh' })).toBeInTheDocument();
      const tools = within(screen.getByRole('toolbar', { name: 'Map tools' }));
      expect(tools.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual([
        'Select',
        'Pan the map',
        'Rules reference',
      ]);
      // A tool from the dungeon has no button here, so it's put away.
      expect(useMapBus.getState().tool).toBe('select');
      expect(screen.queryByRole('button', { name: 'Set out' })).not.toBeInTheDocument();
    },
  );

  it('shows an encounter in the page column, and a battle on the stage', () => {
    const { unmount } = renderWithTable(<PlayShell />, { snapshot: fixtureSnapshot('encounter', 'player') });
    expect(screen.getByRole('region', { name: 'Encounter' }).closest('aside, main')?.tagName).toBe('ASIDE');
    unmount();
    renderWithTable(<PlayShell />, { snapshot: fixtureSnapshot('battle', 'player') });
    expect(screen.getByRole('region', { name: /^Battle, round/ })).toBeInTheDocument();
  });

  it.each([
    ['town', () => screen.getByRole('heading', { name: 'Town services' })],
    ['encounter', () => screen.getByRole('region', { name: 'Encounter' })],
    ['battle', () => screen.getByRole('region', { name: /^Battle, round/ })],
  ] as const)('starts the stage again when someone restores a save: %s', (stage, part) => {
    const { store } = renderWithTable(<PlayShell />, { snapshot: fixtureSnapshot(stage, 'player') });
    const before = part();
    const { game } = store.getState();
    if (game === null) throw new Error('The fixture has no game.');
    act(() => store.setState({ game: { ...game, revision: game.revision + 1 } }));
    expect(part()).toBe(before);
    act(() => store.setState({ game: { ...game, session_id: 'restored' } }));
    expect(part()).not.toBe(before);
  });

  it('has the encounter on a card over the map while the page column is folded', async () => {
    const encounter = () => screen.getByRole('region', { name: 'Encounter' }).closest('aside, main')?.tagName;
    const { user } = renderWithTable(<PlayShell />, {
      snapshot: fixtureSnapshot('encounter', 'player'),
      preferences: { pageCollapsed: true },
    });
    // An encounter opens the column, and leaves the stored fold alone.
    expect(encounter()).toBe('ASIDE');
    expect(usePreferences.getState().pageCollapsed).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Collapse the room and story' }));
    expect(encounter()).toBe('MAIN');
    await user.click(screen.getByRole('button', { name: 'Expand the room and story' }));
    expect(encounter()).toBe('ASIDE');
  });

  it('names the key of the page column by what it does next, and the key of the room by where it goes', async () => {
    const { user } = renderWithTable(
      <>
        <PlayShell />
        <ShortcutLayer />
        <PageKeys />
      </>,
      { snapshot: fixtureSnapshot('exploring', 'player') },
    );
    const label = () => screen.getByTestId('page-key').textContent;
    const room = () => screen.getByTestId('room-key').textContent;
    expect(label()).toBe('Collapse the room and story');
    expect(room()).toBe('Room and story');
    await user.keyboard('{Alt>}2{/Alt}');
    expect(label()).toBe('Expand the room and story');
    expect(room()).toBe('Room and story');
  });

  it('reads a new room out from the stage while the page column has the room', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const { store, container } = renderWithTable(<PlayShell />, { snapshot });
    const game = structuredClone(snapshot.game);
    if (game?.view.location.kind !== 'dungeon') throw new Error('The party is outside the dungeon.');
    const room = game.view.explored[0]?.areas.find((area) => area.id === 'gatehouse_stair');
    if (room === undefined) throw new Error('The fixture has no gatehouse stair.');
    // Off every room, and back into the room for what the game says is the first time.
    const walk = (position: [number, number], areaId: string | null, revision: number) => {
      const next = structuredClone(game);
      if (next.view.location.kind !== 'dungeon') return;
      next.view.location.position = position;
      next.revision = revision;
      const arrival = { dungeon: null, level: null, area_id: areaId };
      act(() => {
        store.getState().receive({
          type: 'feed',
          entry: {
            seq: (store.getState().feed.at(-1)?.seq ?? 0) + 1,
            created_at: '2026-11-28T05:20:00Z',
            user_id: snapshot.user.id,
            visibility: 'everyone',
            to: [],
            kind: 'game',
            command_type: 'move_party',
            revision,
            session_id: game.session_id,
            messages: [],
            events: [],
            arrival,
          },
        });
        store.getState().receive({ type: 'game', game: { ...next, arrival } });
      });
    };
    const home = game.view.location.position as [number, number];
    walk([30, 30], null, game.revision + 1);
    walk(home, room.id, game.revision + 2);
    const opening = room.description.trim().slice(0, 30);
    const heard = () =>
      [...container.querySelectorAll('[aria-live="polite"]')].filter(
        (region) => region.closest('[hidden]') === null && region.textContent.includes(opening),
      );
    await waitFor(() => expect(heard()).toHaveLength(1));
  });

  it('hides referee tools when the referee turns the lens off', async () => {
    const { user } = renderWithTable(<PlayShell />, { snapshot: fixtureSnapshot('exploring', 'referee') });
    expect(screen.getByRole('tab', { name: /Referee/ })).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Referee lens' }));
    expect(screen.queryByRole('tab', { name: /Referee/ })).not.toBeInTheDocument();
  });

  it('shows the referee panel when a screen asks it to open a person, and only with the lens on', () => {
    renderWithTable(<PlayShell />, {
      snapshot: fixtureSnapshot('exploring', 'referee'),
      preferences: { dockTab: 'party', dockCollapsed: true },
    });
    act(() => useRefereePerson.getState().show('character-0001'));
    expect(screen.getByRole('tab', { name: /Referee/ })).toHaveAttribute('aria-selected', 'true');
    act(() => usePreferences.setState({ refereeLens: false, dockTab: 'journal' }));
    act(() => useRefereePerson.getState().show('character-0001'));
    expect(screen.getByRole('tab', { name: /Journal/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('offers "Delete table" in the table menu to a referee and not to a player', async () => {
    const player = renderWithTable(<PlayShell />, { snapshot: fixtureSnapshot('town', 'player') });
    await player.user.click(screen.getByRole('button', { name: 'Table menu' }));
    expect(await screen.findByRole('menuitem', { name: 'Leave table' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Delete table' })).not.toBeInTheDocument();
    player.unmount();

    const referee = renderWithTable(<PlayShell />, { snapshot: fixtureSnapshot('town', 'referee') });
    await referee.user.click(screen.getByRole('button', { name: 'Table menu' }));
    await referee.user.click(await screen.findByRole('menuitem', { name: 'Delete table' }));
    expect(screen.getByRole('alertdialog', { name: 'Delete table?' })).toBeInTheDocument();
  });

  it('gives a player the table settings to read, and a referee the invite link, the settings, and seats', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    const tableRules = snapshot.table.settings.ruleset;
    // The referee changed a rule for the next game. The game keeps the rules it started with.
    const playerSnapshot = {
      ...snapshot,
      table: {
        ...snapshot.table,
        settings: {
          ...snapshot.table.settings,
          ruleset: { ...tableRules, xp_award_timing: 'immediate' as const },
        },
      },
      game:
        snapshot.game === null
          ? null
          : { ...snapshot.game, ruleset: { ...tableRules, xp_award_timing: 'on_return' as const } },
    };
    const player = renderWithTable(<PlayShell />, { snapshot: playerSnapshot });
    await player.user.click(screen.getByRole('button', { name: 'Table menu' }));
    expect(screen.queryByRole('menuitem', { name: 'Copy invite link' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Seats' })).not.toBeInTheDocument();
    await player.user.click(await screen.findByRole('menuitem', { name: 'Table settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Table settings' });
    expect(dialog).toHaveAccessibleDescription('Only a referee can change these settings.');
    expect(within(dialog).getByText('Ability scores')).toBeInTheDocument();
    const playing = within(within(dialog).getByRole('region', { name: 'Rules of play' }));
    expect(playing.getByText('The rules this game started with.')).toBeInTheDocument();
    expect(playing.getByText('Experience awards').nextSibling).toHaveTextContent('On return to town');
    expect(within(dialog).queryByRole('switch')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('tab')).not.toBeInTheDocument();
    player.unmount();

    const referee = renderWithTable(<PlayShell />, { snapshot: fixtureSnapshot('town', 'referee') });
    await referee.user.click(screen.getByRole('button', { name: 'Table menu' }));
    expect(await screen.findByRole('menuitem', { name: 'Copy invite link' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Seats' })).toBeInTheDocument();
    await referee.user.click(screen.getByRole('menuitem', { name: 'Table settings' }));
    const settings = await screen.findByRole('dialog', { name: 'Table settings' });
    expect(within(settings).getByRole('tab', { name: 'Running the table' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    // During play, the lobby's sentence about the first character's owner would be wrong.
    const caller = within(settings).getByRole('combobox', { name: 'Caller' });
    expect(caller).not.toHaveAccessibleDescription();
    expect(within(settings).getByRole('button', { name: 'Save to file' })).toBeInTheDocument();
    expect(within(settings).getByRole('button', { name: 'Load from file' })).toBeInTheDocument();
  });

  it('says so when the connection drops, without unmounting the table', () => {
    renderWithTable(<PlayShell />, { data: { status: 'reconnecting' } });
    expect(screen.getByText('Reconnecting')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Thursday at the Drowned Bell' })).toBeInTheDocument();
  });
});

describe('PlayShell overlays', () => {
  it('closes the open rules reference with B', () => {
    renderWithTable(
      <>
        <PlayShell />
        <ShortcutLayer />
      </>,
    );
    act(() => useTableUi.getState().openCompendium({ kind: 'spells', id: 'sleep' }));
    fireEvent.keyDown(document.body, { key: 'b', code: 'KeyB' });
    expect(useTableUi.getState()).toMatchObject({ compendiumOpen: false, compendiumEntry: null });
    fireEvent.keyDown(document.body, { key: 'b', code: 'KeyB' });
    expect(useTableUi.getState()).toMatchObject({ compendiumOpen: true, compendiumEntry: null });
  });

  it('shows the after-fight slot after a fight and clears it when the next one starts', () => {
    renderWithTable(<PlayShell />, { snapshot: fixtureSnapshot('exploring', 'player') });
    act(() => useCombatStage.getState().showAftermath(<p>The goblins are beaten.</p>));
    expect(screen.getByText('The goblins are beaten.')).toBeInTheDocument();
    act(() => useCombatStage.getState().closeAftermath());
    expect(screen.queryByText('The goblins are beaten.')).not.toBeInTheDocument();
  });

  it('empties the after-fight slot when a fight is on', () => {
    useCombatStage.getState().showAftermath(<p>The goblins are beaten.</p>);
    renderWithTable(<PlayShell />, { snapshot: fixtureSnapshot('encounter', 'player') });
    expect(screen.queryByText('The goblins are beaten.')).not.toBeInTheDocument();
    expect(useCombatStage.getState().aftermath).toBeNull();
  });
});

describe('PlayShell at the end of a game', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function endTheGame() {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const result = renderWithTable(<PlayShell />, { snapshot: fixtureSnapshot('battle', 'player') });
    const game = result.store.getState().game;
    if (!game) throw new Error('The fixture has no game.');
    return {
      ...result,
      // The round that ends the game comes at the next revision, with its own entry.
      end: () =>
        act(() =>
          result.store.setState({
            game: {
              ...game,
              mode: 'game_over',
              revision: game.revision + 1,
              view: { ...game.view, party_fallen: true },
            },
          }),
        ),
    };
  }

  it('waits briefly for the last round to play before it shows the end screen', () => {
    const { end } = endTheGame();
    end();
    expect(screen.getByRole('region', { name: /^Battle, round/ })).toBeInTheDocument();
    expect(screen.queryByText('The party has fallen')).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(END_GRACE_MS));
    expect(screen.getByText('The party has fallen')).toBeInTheDocument();
  });

  it('moves focus to the result when the board a keyboard user was on goes (N-4)', () => {
    const { end } = endTheGame();
    // A keyboard user is on a control in the board when the last round ends the game.
    const board = screen.getByRole('region', { name: /^Battle, round/ });
    within(board).getAllByRole('button')[0]?.focus();
    expect(document.activeElement).not.toBe(document.body);
    end();
    act(() => vi.advanceTimersByTime(END_GRACE_MS));
    expect(screen.getByRole('heading', { name: 'The party has fallen' })).toHaveFocus();
  });

  it('holds the end screen while combat playback runs, and shows it when playback stops', () => {
    const { end } = endTheGame();
    act(() => useCombatStage.getState().setPlaying(true));
    end();
    act(() => vi.advanceTimersByTime(END_GRACE_MS * 3));
    expect(screen.queryByText('The party has fallen')).not.toBeInTheDocument();
    act(() => useCombatStage.getState().setPlaying(false));
    act(() => vi.advanceTimersByTime(0));
    expect(screen.getByText('The party has fallen')).toBeInTheDocument();
  });

  it('shows the end screen when a running playback stops reporting new beats', () => {
    const { end } = endTheGame();
    act(() => useCombatStage.getState().setPlaying(true));
    end();
    act(() => vi.advanceTimersByTime(END_STALL_MS));
    expect(screen.getByText('The party has fallen')).toBeInTheDocument();
  });

  it('holds the end screen as long as new beats arrive, past the limit in all', () => {
    const { end } = endTheGame();
    act(() => useCombatStage.getState().setPlaying(true));
    end();
    for (let beat = 0; beat < 4; beat += 1) {
      act(() => useCombatStage.getState().setProgress(`12-${beat}`, false));
      act(() => vi.advanceTimersByTime(END_STALL_MS - 1000));
    }
    expect(screen.queryByText('The party has fallen')).not.toBeInTheDocument();
    act(() => useCombatStage.getState().setPlaying(false));
    act(() => vi.advanceTimersByTime(0));
    expect(screen.getByText('The party has fallen')).toBeInTheDocument();
  });

  it('holds the end screen while the viewer is paused on the last round, until they skip', () => {
    const { end } = endTheGame();
    act(() => useCombatStage.getState().setPlaying(true));
    act(() => useCombatStage.getState().setProgress('12-2', true));
    end();
    act(() => vi.advanceTimersByTime(END_STALL_MS * 10));
    expect(screen.queryByText('The party has fallen')).not.toBeInTheDocument();
    // Skipping ends the playback, and the end screen follows.
    act(() => useCombatStage.getState().setPlaying(false));
    act(() => vi.advanceTimersByTime(0));
    expect(screen.getByText('The party has fallen')).toBeInTheDocument();
  });
});

describe('PlayShell at the end of a battle', () => {
  afterEach(() => {
    vi.useRealTimers();
    current = null;
    act(() => useCombatStage.getState().reset());
  });

  /** A battle that ends with the party exploring again, at the revision after the fixture's. */
  function endTheBattle() {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const result = renderWithTable(<PlayShell />, { snapshot: fixtureSnapshot('battle', 'player') });
    const game = result.store.getState().game;
    if (!game) throw new Error('The fixture has no game.');
    const ended = {
      ...game,
      mode: 'exploring',
      revision: game.revision + 1,
      view: { ...game.view, encounter: null },
    };
    return {
      ...result,
      end: () => act(() => result.store.setState({ game: ended })),
      actAgain: () => act(() => result.store.setState({ game: { ...ended, revision: ended.revision + 1 } })),
    };
  }

  const topBarMode = () => {
    const name = screen.getByRole('heading', { name: 'Thursday at the Drowned Bell' });
    const topBar = name.closest('header');
    if (topBar === null) throw new Error('The table name is outside the top bar.');
    return topBar;
  };

  it('keeps the battle on screen while the last round plays, with only Skip playback in the action bar', () => {
    const { end } = endTheBattle();
    act(() => useCombatStage.getState().setPlaying(true));
    end();
    act(() => vi.advanceTimersByTime(END_GRACE_MS * 3));
    expect(screen.getByRole('region', { name: /^Battle, round/ })).toBeInTheDocument();
    expect(within(topBarMode()).queryByText('Exploring')).not.toBeInTheDocument();
    const bar = screen.getByRole('toolbar', { name: 'Party actions' });
    expect(within(bar).queryByRole('button', { name: /Search/ })).not.toBeInTheDocument();
    // When the playback reaches rest, the screen shows the game as it is.
    act(() => useCombatStage.getState().setPlaying(false));
    act(() => vi.advanceTimersByTime(0));
    expect(screen.queryByRole('region', { name: /^Battle, round/ })).not.toBeInTheDocument();
    expect(within(topBarMode()).getByText('Exploring')).toBeInTheDocument();
  });

  it('keeps the room as it was before the last round until that round has played', () => {
    const { store, container } = endTheBattle();
    act(() => useCombatStage.getState().setPlaying(true));
    const room = container.querySelector('[data-room]');
    const before = room?.textContent;
    expect(before).not.toBe('');
    const game = store.getState().game;
    if (!game) throw new Error('The fixture has no game.');
    // The party has fled to town, which the last round shows only at its end.
    const town = fixtureSnapshot('town', 'player').game;
    if (!town) throw new Error('The fixture has no game.');
    act(() =>
      store.setState({
        game: {
          ...game,
          mode: 'exploring',
          revision: game.revision + 1,
          view: { ...town.view, encounter: null },
        },
      }),
    );
    expect(room?.textContent).toBe(before);
    act(() => useCombatStage.getState().setPlaying(false));
    act(() => vi.advanceTimersByTime(0));
    expect(container.querySelector('[data-room]')).toHaveTextContent(town.view.town_name);
  });

  it('never keeps a viewer whose playback never starts in a battle that has ended', () => {
    const { end } = endTheBattle();
    end();
    expect(screen.getByRole('region', { name: /^Battle, round/ })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(END_GRACE_MS));
    expect(screen.queryByRole('region', { name: /^Battle, round/ })).not.toBeInTheDocument();
  });

  it('lets go of the battle at once when anyone acts after it ended, even while this viewer is paused', () => {
    const { end, actAgain } = endTheBattle();
    act(() => useCombatStage.getState().setPlaying(true));
    act(() => useCombatStage.getState().setProgress('12-0', true));
    end();
    act(() => vi.advanceTimersByTime(END_STALL_MS * 10));
    expect(screen.getByRole('region', { name: /^Battle, round/ })).toBeInTheDocument();
    actAgain();
    expect(screen.queryByRole('region', { name: /^Battle, round/ })).not.toBeInTheDocument();
  });

  /** The feed entry a command produced at `revision`, with the given events. */
  function entryAt(revision: number, events: string[]): FeedEntry {
    const game = store().getState().game;
    const feed = store().getState().feed;
    return {
      seq: (feed.at(-1)?.seq ?? 0) + 1,
      created_at: '2026-11-28T05:20:00Z',
      user_id: null,
      visibility: 'everyone',
      to: [],
      kind: 'game',
      command_type: 'resolve_battle_round',
      revision,
      session_id: game?.session_id ?? '',
      messages: [],
      events: events.map((event_type) => ({ event_type, code: event_type, visibility: 'player' })) as never,
    };
  }
  let current: ReturnType<typeof endTheBattle> | null = null;
  const store = () => {
    if (current === null) throw new Error('No table is open.');
    return current.store;
  };
  const pausedOnARound = () => {
    act(() => useCombatStage.getState().setPlaying(true));
    act(() => useCombatStage.getState().setProgress('12-0', true));
  };

  it('holds nothing while paused when the referee ends the encounter, because no round ended the battle', () => {
    current = endTheBattle();
    pausedOnARound();
    current.end();
    const revision = store().getState().game?.revision ?? 0;
    act(() =>
      store().setState({ feed: [...store().getState().feed, entryAt(revision, ['encounter_ended'])] }),
    );
    expect(screen.queryByRole('region', { name: /^Battle, round/ })).not.toBeInTheDocument();
    expect(within(topBarMode()).getByText('Exploring')).toBeInTheDocument();
  });

  it('keeps holding while paused when the round that ended the battle arrives', () => {
    current = endTheBattle();
    pausedOnARound();
    current.end();
    const revision = store().getState().game?.revision ?? 0;
    act(() =>
      store().setState({
        feed: [...store().getState().feed, entryAt(revision, ['battle_round', 'battle_ended'])],
      }),
    );
    act(() => vi.advanceTimersByTime(END_STALL_MS * 2));
    expect(screen.getByRole('region', { name: /^Battle, round/ })).toBeInTheDocument();
  });

  it('holds nothing when a restored save replaces the game, even while paused', () => {
    current = endTheBattle();
    pausedOnARound();
    const game = store().getState().game;
    if (!game) throw new Error('The fixture has no game.');
    act(() =>
      store().setState({
        game: {
          ...game,
          session_id: 'session-restored',
          mode: 'exploring',
          view: { ...game.view, encounter: null },
        },
      }),
    );
    expect(screen.queryByRole('region', { name: /^Battle, round/ })).not.toBeInTheDocument();
    expect(within(topBarMode()).getByText('Exploring')).toBeInTheDocument();
  });

  it('sums up the battle, not the command someone sent while this viewer still watched', () => {
    current = endTheBattle();
    // A round resolved in the battle, so it has a summary.
    const before = store().getState().game?.revision ?? 0;
    act(() => store().setState({ feed: [...store().getState().feed, entryAt(before, ['battle_round'])] }));
    pausedOnARound();
    current.end();
    const ended = store().getState().game?.revision ?? 0;
    current.actAgain();
    const aftermath = useCombatStage.getState().aftermath;
    expect(isValidElement<AftermathProps>(aftermath) && aftermath.props.endRevision).toBe(ended);
  });

  it('shows a browser that opens the table after a battle ended the game as it is, with no hold', () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    renderWithTable(<PlayShell />, { snapshot });
    expect(screen.queryByRole('region', { name: /^Battle, round/ })).not.toBeInTheDocument();
    expect(within(topBarMode()).getByText('Exploring')).toBeInTheDocument();
  });
});

describe('PlayShell sheet', () => {
  it('opens a member sheet at the tab the caller names', async () => {
    const { snapshot } = renderWithTable(<PlayShell />, { snapshot: fixtureSnapshot('exploring', 'player') });
    const member = snapshot.game?.view.party[0];
    if (!member) throw new Error('The fixture has no party.');
    act(() => useTableUi.getState().openCharacterSheet(member.id, 'inventory'));
    expect(await screen.findByRole('tab', { name: 'Inventory' })).toHaveAttribute('aria-selected', 'true');
  });
});
