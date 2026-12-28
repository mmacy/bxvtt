/** What the play screen of a game with no referee shows about the friends in it. */
import type { DeclarationsState, FeedEntry, GameEntry, GameState, SystemEntry } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setPageCollapsed, useActionLine, useCombatStage } from '@/app';
import { announceNotice } from '@/app/table/session';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable, type RenderWithTableOptions } from '@/app/testing/renderWithTable';
import { actedFirstText, friendActText } from '@/app/friendActs';
import { useMapFeedback } from '@/features/explore';
import { PlayShell } from '@/features/table';
import { offer } from '@/features/town/testKit';
import { useTownUi } from '@/features/town/townUi';
import { toast } from '@/ui';
import { awayFor, whileAwayText } from './words';

// These outlive a page, as they do while a person plays.
afterEach(() => {
  useMapFeedback.setState({ message: null });
  useActionLine.setState({ notice: null, hint: null, answer: null });
  localStorage.clear();
});

const OSRIC = 'character-0003';
const AT = '2026-12-23T12:00:00Z';
const WALK_ID = '3f0c9a52-6a1e-4b7d-9d55-0c5a2f1e7b10';

/** Sam's game with Ruth, or Sam's alone. Sam plays Brenna and Wren, and Ruth plays Osric and Tamsin. */
function game(mode: 'exploring' | 'town' | 'encounter' = 'exploring', alone = false) {
  const snapshot = fixtureSnapshot(mode, 'player');
  const me = snapshot.user.id;
  const ruth = snapshot.table.members.find((member) => member.user_id !== me)?.user_id ?? '';
  snapshot.table = {
    ...snapshot.table,
    kind: 'no_referee',
    created_by: me,
    invite_code: 'ABCD2345',
    members: snapshot.table.members
      .filter((member) => !alone || member.user_id === me)
      .map((member) => ({ ...member, role: 'player' as const })),
    settings: { ...snapshot.table.settings, party_control: 'anyone', caller_user_id: null },
  };
  snapshot.feed.entries = [];
  return { snapshot, me, ruth };
}

function play(snapshot: Snapshot, options: Omit<RenderWithTableOptions, 'snapshot'> = {}) {
  return renderWithTable(<PlayShell />, { snapshot, ...options });
}

function entry(seq: number, user: string, fields: Partial<GameEntry> = {}): GameEntry {
  return {
    seq,
    created_at: AT,
    user_id: user,
    visibility: 'everyone',
    to: [],
    kind: 'game',
    command_type: 'move_party',
    revision: seq,
    session_id: 'session',
    messages: [],
    events: [],
    ...fields,
  };
}

function door(direction: string, code = 'exploration.door.opened'): GameEntry['events'] {
  return [{ event_type: 'door', code, visibility: 'player', direction }] as unknown as GameEntry['events'];
}

function seats(snapshot: Snapshot, change: (seat: GameState['seats'][number]) => string | null): void {
  const { game: state } = snapshot;
  if (state !== null) state.seats = state.seats.map((seat) => ({ ...seat, user_id: change(seat) }));
}

function statusLine(container: HTMLElement): HTMLElement {
  const line = container.querySelector<HTMLElement>('[data-status-line]');
  if (line === null) throw new Error('No status line.');
  return line;
}

describe('the line beside the actions', () => {
  it('names the friend who acted last, until the viewer acts', () => {
    const { snapshot, me, ruth } = game();
    const { container, store } = play(snapshot);
    const line = statusLine(container);
    expect(line).toHaveAttribute('data-empty');
    const opened = entry(5, ruth, { command_type: 'open_door', events: door('north') });
    act(() => store.setState({ feed: [opened] }));
    expect(statusLine(container)).toBe(line);
    expect(line).toHaveTextContent('Ruth opened the north door.');
    act(() => useMapFeedback.getState().say('No way west.'));
    expect(line).toHaveTextContent('No way west.');
    act(() => useMapFeedback.getState().clear(useMapFeedback.getState().message?.id ?? 0));
    act(() => store.setState({ feed: [opened, entry(6, me)] }));
    expect(line).toHaveAttribute('data-empty');
  });

  describe('while the story is out of sight', () => {
    afterEach(() => {
      setPageCollapsed(false);
      vi.useRealTimers();
    });

    const LONG = 'Wat drinks before he talks. '.repeat(20).trim();

    it('has all that a use by a friend did', () => {
      const { snapshot, ruth } = game();
      const { container, store } = play(snapshot);
      act(() => setPageCollapsed(true));
      const events = [
        { event_type: 'feature_used', code: 'exploration.feature.used', label: 'Ring', narrative: LONG },
        { event_type: 'trap', code: 'exploration.trap.sprung', narrative: 'The floor tips.' },
      ].map((event) => ({ ...event, visibility: 'player' })) as unknown as GameEntry['events'];
      act(() => store.setState({ feed: [entry(5, ruth, { command_type: 'use_feature', events })] }));
      const line = statusLine(container);
      expect(line).toHaveAttribute('data-whole');
      expect(line).toHaveTextContent(`Ruth: ${LONG} The floor tips.`);
      expect(within(line).getByRole('status')).toHaveTextContent('The floor tips.');
    });

    it("has a friend's trap in its author's words, in place of who moved the party", () => {
      const { snapshot, ruth } = game();
      const { container, store } = play(snapshot);
      act(() => setPageCollapsed(true));
      const trap = {
        event_type: 'trap',
        code: 'exploration.trap.sprung',
        visibility: 'player',
        narrative: LONG,
      };
      const events = [trap] as unknown as GameEntry['events'];
      act(() => store.setState({ feed: [entry(5, ruth, { events })] }));
      const line = statusLine(container);
      expect(line).toHaveAttribute('data-whole');
      expect(line).toHaveTextContent(`Ruth: ${LONG}`);
    });

    it('keeps all of a long result after the time to read a short one, until the next act', () => {
      vi.useFakeTimers();
      const { container } = play(game().snapshot);
      act(() => setPageCollapsed(true));
      const line = statusLine(container);
      act(() => useMapFeedback.getState().say(LONG, 'info', true));
      expect(line).toHaveAttribute('data-whole');
      act(() => vi.advanceTimersByTime(60_000));
      expect(line).toHaveTextContent(LONG);
      expect(line).toHaveAttribute('data-whole');
      fireEvent.pointerDown(line);
      expect(line).toHaveTextContent(LONG);
      act(() => useMapFeedback.getState().say('No way west.'));
      expect(line).toHaveTextContent(/^No way west\.$/);
      expect(line).not.toHaveAttribute('data-whole');
    });
  });

  it('says what a friend tried when the game refused it, and which character they gave', () => {
    const { snapshot, me, ruth } = game();
    const { container, store } = play(snapshot);
    const notice = (
      seq: number,
      user: string,
      fields: Pick<SystemEntry, 'code' | 'params'>,
    ): SystemEntry => ({
      seq,
      created_at: AT,
      user_id: user,
      visibility: 'everyone',
      to: [],
      kind: 'system',
      ...fields,
    });
    const refused = (seq: number, user: string) =>
      notice(seq, user, {
        code: 'action_refused',
        params: { command_type: 'open_door', rejection: 'exploration.door.stuck' },
      });
    const moved = entry(5, ruth);
    act(() => store.setState({ feed: [moved, refused(6, ruth)] }));
    expect(statusLine(container)).toHaveTextContent('Ruth tried to open a door.');
    // The viewer's own refusal changed nothing, and has its reason where they tried.
    act(() => store.setState({ feed: [moved, refused(6, me)] }));
    expect(statusLine(container)).toHaveTextContent('Ruth moved the party.');
    const gave = notice(7, ruth, {
      code: 'seat_changed',
      params: { member_id: OSRIC, user_id: me },
    });
    act(() => store.setState({ feed: [moved, gave] }));
    expect(statusLine(container)).toHaveTextContent(/Ruth gave Osric .*to Sam\.$/);
    act(() => store.setState({ feed: [moved, { ...gave, user_id: me }] }));
    expect(statusLine(container)).toHaveAttribute('data-empty');
  });

  it('drops what an act did when a friend changes the game, and keeps a refusal for its reading time', () => {
    vi.useFakeTimers();
    try {
      const { snapshot } = game();
      const { container, store } = play(snapshot);
      const friendActs = () =>
        act(() => {
          const { game: now } = store.getState();
          if (now) store.setState({ game: { ...now, revision: now.revision + 1 } });
        });
      act(() => useMapFeedback.getState().say('Wren finds nothing.', 'info'));
      act(() => void vi.advanceTimersByTime(20_000));
      expect(statusLine(container)).toHaveTextContent('Wren finds nothing.');
      friendActs();
      expect(statusLine(container)).toHaveAttribute('data-empty');
      act(() => useMapFeedback.getState().say('No way west.'));
      friendActs();
      expect(statusLine(container)).toHaveTextContent('No way west.');
      act(() => void vi.advanceTimersByTime(7000));
      expect(statusLine(container)).toHaveAttribute('data-empty');
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a friend's answer until the viewer's own input, whatever else happens", () => {
    vi.useFakeTimers();
    try {
      const { snapshot } = game();
      const { container, store } = play(snapshot);
      act(() => useActionLine.getState().setAnswer('Ruth said not now.'));
      expect(statusLine(container)).toHaveTextContent('Ruth said not now.');
      act(() => void vi.advanceTimersByTime(20_000));
      act(() => {
        const { game: now } = store.getState();
        if (now) store.setState({ game: { ...now, revision: now.revision + 1 } });
      });
      expect(statusLine(container)).toHaveTextContent('Ruth said not now.');
      fireEvent.pointerDown(document.body);
      expect(statusLine(container)).toHaveAttribute('data-empty');
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts empty, whatever the last game left', () => {
    useMapFeedback.getState().say('Wren finds nothing.', 'info');
    const { container } = play(game().snapshot);
    expect(statusLine(container)).toHaveAttribute('data-empty');
  });

  it('waits for a friend to answer, with Cancel, and gives way to what just happened', async () => {
    const { snapshot, me, ruth } = game();
    const api = createFakeApi();
    api.answerOrder.mockResolvedValue({ result: null });
    const { container, store, user } = play(snapshot, { api });
    act(() => useMapFeedback.getState().say('No way west.'));
    act(() =>
      store.setState({
        orderQuestions: [
          {
            id: 'orq_1',
            user_id: me,
            player_id: ruth,
            command: { command_type: 'search', character_id: OSRIC, kind: 'secret_doors' },
            asked_at: AT,
          },
        ],
      }),
    );
    expect(statusLine(container)).toHaveTextContent('Waiting for Ruth to answer.');
    act(() => useMapFeedback.getState().say('No way east.'));
    expect(statusLine(container)).toHaveTextContent('No way east.');
    act(() => useMapFeedback.setState({ message: null }));
    await user.click(within(statusLine(container)).getByRole('button', { name: 'Cancel' }));
    expect(api.answerOrder).toHaveBeenCalledWith(store.getState().tableId, 'orq_1', 'withdraw');
  });

  it("never goes back to an older friend's line when a question ends", () => {
    vi.useFakeTimers();
    try {
      const { snapshot, me, ruth } = game();
      const { container, store } = play(snapshot);
      const line = statusLine(container);
      const old = entry(5, ruth, { command_type: 'open_door', events: door('north') });
      act(() => store.setState({ feed: [old] }));
      expect(line).toHaveTextContent('Ruth opened the north door.');
      const command = { command_type: 'search', character_id: OSRIC, kind: 'secret_doors' } as const;
      const asked_at = '2026-12-23T12:01:00Z';
      act(() =>
        store.setState({
          orderQuestions: [{ id: 'orq_1', user_id: me, player_id: ruth, command, asked_at }],
        }),
      );
      expect(line).toHaveTextContent('Waiting for Ruth to answer.');
      act(() => store.setState({ orderQuestions: [] }));
      expect(line).toHaveAttribute('data-empty');

      // The answer to the question stays until the asker's own input, whatever a friend does to the game.
      const away = 'Ruth is away. Anyone can give orders for Osric.';
      act(() => useActionLine.getState().setAnswer(away));
      act(() => void vi.advanceTimersByTime(60_000));
      const { game: now } = store.getState();
      if (now) act(() => store.setState({ game: { ...now, revision: now.revision + 1 } }));
      expect(line).toHaveTextContent(away);
      fireEvent.keyDown(document.body, { key: 'x' });
      expect(line).toHaveAttribute('data-empty');

      const later = { ...entry(6, ruth), created_at: '2026-12-23T12:02:00Z' };
      act(() => store.setState({ feed: [old, later] }));
      expect(line).toHaveTextContent('Ruth moved the party.');
    } finally {
      vi.useRealTimers();
    }
  });

  describe('for a friend who comes while the party is out of town', () => {
    const WHEN = 'You can add a character only in town.';
    const reasons = (container: HTMLElement) => {
      const bar = container.querySelector<HTMLElement>('[role="toolbar"][aria-label="Party actions"]');
      if (bar === null) throw new Error('No action bar.');
      return within(bar)
        .getAllByRole('button')
        .filter((button) => button.getAttribute('aria-disabled') === 'true')
        .map((button) => document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent);
    };

    it('says once when they can add a character, and gives one reason for every control that is off', () => {
      const { snapshot, ruth } = game();
      seats(snapshot, () => ruth);
      snapshot.feed.entries = [entry(5, ruth)];
      const first = play(snapshot);
      expect(statusLine(first.container)).toHaveTextContent(WHEN);
      const said = reasons(first.container);
      expect(said.length).toBeGreaterThan(3);
      expect(new Set(said)).toEqual(new Set(['You have no character in the party.']));
      // What a friend did before the arrival is old, and what they do after it is news.
      fireEvent.keyDown(document.body, { key: 'x' });
      act(() => useMapFeedback.setState({ message: null }));
      expect(statusLine(first.container)).toHaveAttribute('data-empty');
      act(() => first.store.setState({ feed: [entry(5, ruth), entry(6, ruth)] }));
      expect(statusLine(first.container)).toHaveTextContent('Ruth moved the party.');
      first.unmount();
      expect(statusLine(play(snapshot).container)).toHaveTextContent('Ruth moved the party.');
    });

    /** The reason of every control on the page that is off, by the control's name. */
    const offReasons = () =>
      Object.fromEntries(
        screen
          .getAllByRole('button')
          .filter((button) => button.getAttribute('aria-disabled') === 'true')
          .map((button) => [
            button.textContent,
            document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent,
          ])
          // The message box's button waits for text.
          .filter(([, reason]) => reason !== 'Type a message.'),
      );

    it('gives one reason for every control that is off in an encounter, and says once when they can add one', () => {
      const { snapshot, ruth } = game('encounter');
      seats(snapshot, () => ruth);
      // Osric could turn undead, and the game has a reason why not now.
      const encounter = snapshot.game?.view.encounter;
      if (encounter == null) throw new Error('No encounter.');
      encounter.groups = encounter.groups.map((group) => ({ ...group, categories: ['undead'] }));
      encounter.turn_undead_rejections = {
        [OSRIC]: [{ code: 'magic.turning.no_holy_symbol', params: {} }],
      };
      const { container } = play(snapshot);
      expect(statusLine(container)).toHaveTextContent(WHEN);
      const off = offReasons();
      expect(Object.keys(off).join()).toContain('Turn undead');
      expect(new Set(Object.values(off))).toEqual(new Set(['You have no character in the party.']));
    });

    it('gives the same reason in town, where they can add a character and the line says nothing', () => {
      const { snapshot, ruth } = game('town');
      seats(snapshot, () => ruth);
      const { game: state } = snapshot;
      if (state === null) throw new Error('No game.');
      // The fixture is from before the game had these.
      const listed = (command_type: string, commandClass: string, member_field: string | null) =>
        ({ ...state.commands[0], command_type, kind: 'play', class: commandClass, member_field }) as never;
      state.commands.push(
        listed('exchange_coins', 'member', 'character_id'),
        listed('seek_retainers', 'party', null),
        listed('roll_recruit', 'party', null),
      );
      const { container } = play(snapshot);
      expect(statusLine(container)).toHaveAttribute('data-empty');
      const off = offReasons();
      expect(Object.keys(off).length).toBeGreaterThan(1);
      expect(new Set(Object.values(off))).toEqual(new Set(['You have no character in the party.']));
      // The store has nobody to buy for, and the hiring page nobody to make an offer.
      for (const section of ['outfitter', 'retainers'] as const) {
        act(() => useTownUi.getState().setSection(section));
        // The card that adds one says it, and no place in town does.
        expect(screen.getAllByText('You have no living character in the party.')).toHaveLength(1);
        expect(new Set(Object.values(offReasons()))).toEqual(
          new Set(['You have no character in the party.']),
        );
      }
      act(() => useTownUi.getState().setSection('square'));
    });

    it('keeps the other reason for a person whose characters are all dead', () => {
      const { snapshot, me, ruth } = game();
      seats(snapshot, (seat) => (seat.member_id === OSRIC ? me : ruth));
      if (snapshot.game !== null)
        snapshot.game.view.party = snapshot.game.view.party.map((member) =>
          member.id === OSRIC ? { ...member, conditions: ['dead'] } : member,
        );
      const { container } = play(snapshot);
      expect(statusLine(container)).toHaveAttribute('data-empty');
      expect(new Set(reasons(container))).toEqual(new Set(['You have no living character in the party.']));
    });
  });

  it('keeps the keyboard on the line when a question ends while Cancel has focus', () => {
    const { snapshot, me, ruth } = game();
    const { container, store } = play(snapshot);
    const question = {
      id: 'orq_1',
      user_id: me,
      player_id: ruth,
      command: { command_type: 'search', character_id: OSRIC, kind: 'secret_doors' },
      asked_at: AT,
    } as const;
    act(() => store.setState({ orderQuestions: [question] }));
    act(() => within(statusLine(container)).getByRole('button', { name: 'Cancel' }).focus());
    act(() => store.setState({ orderQuestions: [] }));
    expect(statusLine(container)).toHaveFocus();
    // Nothing takes focus from a person who was somewhere else.
    act(() => store.setState({ orderQuestions: [question] }));
    act(() => (document.activeElement as HTMLElement).blur());
    act(() => store.setState({ orderQuestions: [] }));
    expect(document.body).toHaveFocus();
  });

  it("shows a refusal over a friend's walk, with the walk's Stop beside it", async () => {
    const { snapshot, ruth } = game();
    const { container, store, user } = play(snapshot);
    const stopped: string[] = [];
    act(() =>
      store.setState({
        stopWalk: (id: string, walkId: string) => void stopped.push(id, walkId),
        activities: [
          {
            user_id: ruth,
            activity: {
              kind: 'walk',
              walk_id: WALK_ID,
              dungeon_id: 'priory',
              level_number: 1,
              to: { kind: 'way_out' },
            },
          },
        ],
      }),
    );
    act(() => useMapFeedback.getState().say('No way west.'));
    expect(statusLine(container)).toHaveTextContent('No way west.');
    expect(within(statusLine(container)).getByRole('button', { name: 'Stop' })).toBeInTheDocument();
    act(() => useMapFeedback.setState({ message: null }));
    act(() => useActionLine.getState().setHint('Walk here.'));
    expect(statusLine(container)).toHaveTextContent('Ruth is walking the party to the way back to town.');
    await user.click(within(statusLine(container)).getByRole('button', { name: 'Stop' }));
    expect(stopped).toEqual([ruth, WALK_ID]);
  });

  it('says which place in town a friend has open', () => {
    const { snapshot, ruth } = game('town');
    offer(snapshot, [{ kind: 'outfitter', name: "Pell's counter", description: '' }]);
    const { container, store } = play(snapshot);
    act(() =>
      store.setState({
        activities: [{ user_id: ruth, activity: { kind: 'town_place', place: 'outfitter', service: 0 } }],
      }),
    );
    expect(statusLine(container)).toHaveTextContent("Ruth is in Pell's counter.");
  });

  it('says which friend acted first, and never the nameless sentence after it', () => {
    const { snapshot } = game();
    const { container } = play(snapshot);
    act(() =>
      announceNotice('table_changed', { noReferee: true, actedFirst: 'Ruth moved the party first.' }),
    );
    act(() => announceNotice('table_changed', { noReferee: true }));
    expect(statusLine(container)).toHaveTextContent('Ruth moved the party first.');
  });

  it('gives the same sentence its whole reading time when a second act comes too late', () => {
    vi.useFakeTimers();
    try {
      const { snapshot } = game();
      const { container } = play(snapshot);
      const late = () =>
        announceNotice('table_changed', { noReferee: true, actedFirst: 'Ruth acted first.' });
      act(late);
      act(() => vi.advanceTimersByTime(2500));
      act(late);
      act(() => vi.advanceTimersByTime(2500));
      expect(statusLine(container)).toHaveTextContent('Ruth acted first.');
      act(() => vi.advanceTimersByTime(200));
      expect(statusLine(container)).not.toHaveTextContent('Ruth acted first.');
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds the server's nameless notice for the sentence that names the friend", () => {
    vi.useFakeTimers();
    try {
      vi.advanceTimersByTime(60_000);
      const { snapshot } = game();
      const { container } = play(snapshot);
      act(() => announceNotice('table_changed', { noReferee: true, hold: true }));
      expect(statusLine(container)).toHaveAttribute('data-empty');
      act(() => announceNotice('table_changed', { noReferee: true, actedFirst: 'Ruth acted first.' }));
      expect(statusLine(container)).toHaveTextContent('Ruth acted first.');
      act(() => useActionLine.getState().setNotice(null));
      act(() => vi.advanceTimersByTime(2000));
      expect(statusLine(container)).toHaveAttribute('data-empty');
      // A tab that sent nothing has only the server's notice.
      act(() => announceNotice('table_changed', { noReferee: true, hold: true }));
      act(() => vi.advanceTimersByTime(2000));
      expect(statusLine(container)).not.toHaveAttribute('data-empty');
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a message only while the story is out of sight', () => {
    const { snapshot, ruth } = game();
    const chat: FeedEntry = {
      seq: 9,
      created_at: AT,
      user_id: ruth,
      visibility: 'everyone',
      to: [],
      kind: 'chat',
      text: 'Wait for me',
      in_character_as: null,
    } as unknown as FeedEntry;
    const { container, store } = play(snapshot, { preferences: { pageCollapsed: true } });
    act(() => store.setState({ feed: [chat] }));
    expect(statusLine(container)).toHaveTextContent('Ruth: Wait for me');
  });
});

describe('the result of what a friend did', () => {
  it('is on the line in the story\u2019s words, after the friend\u2019s name, for a search and a flight', () => {
    const { snapshot, ruth } = game();
    const session = snapshot.game?.session_id;
    const did = (seq: number, command: string, event: Record<string, unknown>) =>
      entry(seq, ruth, {
        command_type: command,
        session_id: session,
        events: [{ visibility: 'player', ...event }] as unknown as GameEntry['events'],
      });
    const { container, store } = play(snapshot);
    act(() =>
      store.setState({
        feed: [
          did(1, 'search', {
            event_type: 'search_completed',
            code: 'exploration.search.nothing',
            character_id: 'character-0001',
            kind: 'secret_doors',
            finds: [],
          }),
        ],
      }),
    );
    expect(statusLine(container)).toHaveTextContent(
      'Ruth: Brenna searches for secret doors and finds nothing.',
    );
    act(() =>
      store.setState({
        feed: [did(2, 'evade', { event_type: 'encounter_ended', code: 'x', outcome: 'evaded' })],
      }),
    );
    expect(statusLine(container)).toHaveTextContent('Ruth: The party gets away from the monsters.');
  });

  const happened = (...events: Record<string, unknown>[]) =>
    events.map((event) => ({ visibility: 'player', ...event })) as unknown as GameEntry['events'];
  const moved = { event_type: 'party_moved', code: 'exploration.party.moved', x: 1, y: 1, facing: 'north' };

  it('is what a step, a talk, a rest, and a find caused, and names who acted alone when nothing did', () => {
    const { snapshot, ruth } = game();
    const { container, store } = play(snapshot);
    let seq = 0;
    const reads = (command_type: string, ...events: Record<string, unknown>[]) => {
      seq += 1;
      const did = entry(seq, ruth, {
        command_type,
        session_id: snapshot.game?.session_id,
        clock_rounds: 60 * 6,
        start_hour: 8,
        events: happened(...events),
      } as Partial<GameEntry>);
      act(() => store.setState({ feed: [did] }));
      return statusLine(container).textContent;
    };
    const room = {
      event_type: 'location_entered',
      code: 'exploration.location.entered',
      location_kind: 'area',
      location_id: 'hall',
      display_name: 'Hall',
    };
    const trap = { event_type: 'trap', code: 'exploration.trap.sprung', narrative: 'Roots tear overhead.' };
    expect(reads('move_party', moved, room)).toContain('Ruth moved the party.');
    expect(reads('move_party', moved, room, trap)).toMatch(/Ruth: Roots tear overhead\.$/);
    expect(reads('open_door', ...(door('north') as never as Record<string, unknown>[]), trap)).toMatch(
      /Ruth: Roots tear overhead\.$/,
    );
    const met = {
      event_type: 'encounter_started',
      code: 'encounter.started',
      monster_name: 'goblin',
      monster_name_plural: 'goblins',
      count: 2,
      party_surprised: false,
      monsters_surprised: false,
      group_labels: ['goblin'],
      group_labels_plural: ['goblins'],
      group_counts: [2],
      distance_feet: 50,
    };
    expect(reads('move_party', moved, met)).toMatch(/Ruth: The party meets .*50 feet away\.$/);
    const out = { event_type: 'light', code: 'exploration.light.expired', source: 'torch' };
    expect(reads('move_party', moved, out, met)).toMatch(/Ruth: The party meets .*50 feet away\.$/);
    const rested = { event_type: 'rested', code: 'exploration.rest.completed', kind: 'night' };
    expect(reads('rest', rested)).toMatch(/Ruth: The party rests until Day 1, 09:00\.$/);
    const found = {
      event_type: 'item_acquired',
      code: 'session.items.acquired',
      character_id: 'character-0001',
      item_ids: ['torch'],
      coins: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 },
      coins_gp_value: 0,
      origin: 'treasure',
    };
    expect(reads('take_treasure', found)).toMatch(/Ruth: Brenna takes a torch\.$/);
  });

  it('comes before the place where a friend stands in town, until the reader does something', () => {
    const { snapshot, ruth } = game('town');
    offer(snapshot, [{ kind: 'treasure_buyer', name: 'Widow Marl, gem buyer', description: '' }]);
    const { container, store } = play(snapshot);
    const activities = [
      { user_id: ruth, activity: { kind: 'town_place', place: 'treasure', service: 0 } } as const,
    ];
    act(() => store.setState({ activities }));
    expect(statusLine(container)).toHaveTextContent('Ruth is at Widow Marl, gem buyer.');
    const rested = { event_type: 'rested', code: 'exploration.rest.completed', kind: 'night' };
    const rest = entry(5000, ruth, { command_type: 'rest', events: happened(rested) });
    act(() => store.setState({ feed: [rest] }));
    expect(statusLine(container)).toHaveTextContent(/Ruth: The party rests /);
    fireEvent.keyDown(document.body, { key: 'Tab' });
    expect(statusLine(container)).toHaveTextContent(/Ruth: The party rests /);
    fireEvent.keyDown(document.body, { key: 'a' });
    expect(statusLine(container)).toHaveTextContent('Ruth is at Widow Marl, gem buyer.');
  });

  it("says what the reader's own member paid for a friend", () => {
    const { snapshot, me, ruth } = game('town');
    seats(snapshot, (seat) => (seat.member_id === OSRIC ? me : ruth));
    const { container, store } = play(snapshot);
    const NO_COINS = { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 };
    const bought = {
      event_type: 'item_acquired',
      code: 'session.items.acquired',
      character_id: 'character-0001',
      item_ids: ['long_bow'],
      coins: NO_COINS,
      coins_gp_value: 0,
      origin: 'purchase',
      payers: [OSRIC],
      payments_gp: [27],
    };
    const session_id = snapshot.game?.session_id;
    const buy = entry(5000, ruth, { command_type: 'purchase', session_id, events: happened(bought) });
    act(() => store.setState({ feed: [buy] }));
    expect(statusLine(container)).toHaveTextContent(/Ruth: Brenna buys a long bow\. Osric pays 27 gp\.$/);
    const price = {
      event_type: 'items_removed',
      code: 'session.items.removed',
      character_id: OSRIC,
      item_ids: [],
      coins: { ...NO_COINS, sp: 5 },
      coins_gp_value: 0,
    };
    const used = {
      event_type: 'feature_used',
      code: 'exploration.feature.used',
      character_id: 'character-0001',
      label: 'Buy a drink',
      narrative: 'He points north.',
    };
    const use = entry(5001, ruth, { command_type: 'use_feature', session_id, events: happened(price, used) });
    act(() => store.setState({ feed: [use] }));
    expect(statusLine(container)).toHaveTextContent(/Ruth: Osric pays 5 silver pieces\. He points north\.$/);
  });

  it('is what a use did, and not what it cost them', () => {
    const { snapshot, me, ruth } = game();
    seats(snapshot, (seat) => (seat.member_id === OSRIC ? me : ruth));
    const { container, store } = play(snapshot);
    const events = [
      {
        event_type: 'items_removed',
        code: 'session.items.removed',
        visibility: 'player',
        character_id: 'character-0001',
        item_ids: ['rations_standard'],
        coins: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 },
        coins_gp_value: 0,
      },
      {
        event_type: 'feature_used',
        code: 'exploration.feature.used',
        visibility: 'player',
        character_id: 'character-0001',
        label: 'Trade a loaf',
        narrative: 'He points north.',
      },
    ] as unknown as GameEntry['events'];
    const use = entry(1, ruth, {
      command_type: 'use_feature',
      session_id: snapshot.game?.session_id,
      events,
    });
    act(() => store.setState({ feed: [use] }));
    expect(statusLine(container)).toHaveTextContent('Ruth: He points north.');
  });
});

describe('what a friend did', () => {
  const ctx = emptyContext();
  it('has a sentence for each act for the party, and none for another', () => {
    const say = (command: string, fields: Partial<GameEntry> = {}) =>
      friendActText(entry(1, 'u', { command_type: command, ...fields }), 'Cy', ctx);
    expect(say('move_party')).toBe('Cy moved the party.');
    expect(say('close_door', { events: door('east', 'exploration.door.closed') })).toBe(
      'Cy closed the east door.',
    );
    // The door stayed shut, so nobody opened it.
    expect(say('open_door')).toBeNull();
    expect(say('evade')).toBe('Cy had the party flee.');
    const chase = [{ event_type: 'pursuit', code: 'encounter.pursuit.round', round: 2, gap_feet: 20 }];
    expect(say('wait', { events: chase as never })).toBe('Cy had the party flee.');
    expect(say('end_tactical_turn')).toBe("Cy ended the party's turn.");
    expect(
      say('enter_dungeon', {
        events: [
          {
            event_type: 'location_entered',
            code: 'x',
            visibility: 'player',
            location_kind: 'dungeon',
            location_id: 'priory',
            display_name: 'The priory',
          },
        ] as unknown as GameEntry['events'],
      }),
    ).toBe('Cy set out for the priory.');
    expect(say('cast_spell')).toBeNull();
  });

  it('names who acted first', () => {
    const { snapshot, ruth } = game();
    const { table } = snapshot;
    const first = { user_id: ruth, seq: 4 };
    expect(actedFirstText(table, [entry(4, ruth)], first, ctx)).toBe('Ruth moved the party first.');
    expect(actedFirstText(table, [], first, ctx)).toBe('Ruth acted first.');
    expect(actedFirstText(table, [], { user_id: 'gone', seq: 4 }, ctx)).toBeNull();
  });
});

describe('the people', () => {
  it('lists who plays whom, who is away and for how long, and lets the starter remove a friend', async () => {
    const { snapshot, me, ruth } = game();
    const { user, api, store } = play(snapshot, {
      data: {
        away: [
          {
            user_id: ruth,
            since: new Date(Date.now() - 5 * 60_000 - 1000).toISOString(),
            stepped_away: true,
          },
        ],
      },
    });
    act(() => store.setState({ serverTimeOffsetMs: 0 }));
    await user.click(screen.getByRole('button', { name: 'Friends' }));
    const list = await screen.findByRole('dialog', { name: 'Friends' });
    const [mine, hers] = within(list)
      .getAllByRole('listitem')
      .sort((a, b) => Number(b.textContent.includes('Sam')) - Number(a.textContent.includes('Sam')));
    expect(mine).toHaveTextContent('Brenna and Wren');
    expect(within(mine as HTMLElement).getByRole('button', { name: 'Step away' })).toBeInTheDocument();
    expect(hers).toHaveTextContent('Osric and Tamsin');
    expect(hers).toHaveTextContent('Away');
    expect(hers).toHaveTextContent('for 5 minutes');
    await user.click(within(list).getByRole('button', { name: 'More actions for Ruth' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Remove from game' }));
    const question = await screen.findByRole('alertdialog', { name: 'Remove Ruth from the game?' });
    api.removeMember.mockResolvedValue({
      ...snapshot.table,
      members: snapshot.table.members.filter((member) => member.user_id === me),
    });
    await user.click(within(question).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(api.removeMember).toHaveBeenCalledWith(snapshot.table.id, ruth));
    // Nobody else is left, so the list goes.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Friends' })).toBeNull());
  });

  it('gives nobody but the starter a way to remove a friend', async () => {
    const { snapshot, ruth } = game();
    snapshot.table.created_by = ruth;
    const { user } = play(snapshot);
    await user.click(screen.getByRole('button', { name: 'Friends' }));
    await screen.findByRole('dialog', { name: 'Friends' });
    expect(screen.queryByRole('button', { name: 'More actions for Ruth' })).toBeNull();
  });

  it('opens the invite link from the game menu, for a person alone too', async () => {
    const { snapshot } = game('exploring', true);
    const { user } = play(snapshot);
    expect(screen.queryByRole('button', { name: 'Friends' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Game menu' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Invite friends' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite friends' });
    expect(within(dialog).getByText('Anyone with this link can join.')).toBeInTheDocument();
  });
});

describe('a person who is away', () => {
  it('has a bar across the screen after they step away, and comes back from it', async () => {
    const { snapshot, me } = game();
    const { user, api } = play(snapshot, {
      data: { away: [{ user_id: me, since: AT, stepped_away: true }] },
    });
    expect(
      screen.getByText('You stepped away, and your friends can give orders for your characters.'),
    ).toBeInTheDocument();
    api.setAway.mockResolvedValue({ online: [me], away: [] } as never);
    await user.click(screen.getByRole('button', { name: "I'm back" }));
    expect(api.setAway).toHaveBeenCalledWith(snapshot.table.id, false);
  });

  it('is named to the others once, with the characters that anyone can order', () => {
    const { snapshot, ruth } = game();
    const { store } = play(snapshot, { data: { status: 'open' } });
    const away: FeedEntry = {
      seq: 3,
      created_at: AT,
      user_id: null,
      visibility: 'everyone',
      to: [],
      kind: 'system',
      code: 'member_away',
      params: { user_id: ruth, characters: 'Osric and Tamsin' },
    };
    act(() => store.setState({ feed: [away], away: [{ user_id: ruth, since: AT, stepped_away: false }] }));
    const notices = screen.getByRole('region', { name: 'Notifications' });
    expect(notices).toHaveTextContent('Ruth is away. Anyone can give orders for Osric and Tamsin.');
    act(() => store.setState({ feed: [away, entry(4, ruth)] }));
    expect(within(notices).getAllByRole('listitem')).toHaveLength(1);
  });

  it('hears who gave orders for their characters, but not about a round that waited while they were here', () => {
    const { snapshot, me, ruth } = game();
    const { store } = play(snapshot, { data: { status: 'open', away: [] } });
    const order = (seq: number) =>
      entry(seq, ruth, { command_type: 'cast_spell', actor_id: 'character-0002', for_user_id: me });
    const notices = () => screen.getByRole('region', { name: 'Notifications' });
    act(() => store.setState({ feed: [order(3)] }));
    expect(notices()).not.toHaveTextContent('While you were away');
    act(() => store.setState({ away: [{ user_id: me, since: AT, stepped_away: false }] }));
    act(() => store.setState({ feed: [order(3), order(4)] }));
    expect(notices()).not.toHaveTextContent('While you were away');
    act(() => store.setState({ away: [] }));
    expect(notices()).toHaveTextContent('While you were away, Ruth gave orders for Wren.');
  });

  it('hears of an order in a round that is not over, once', () => {
    const { snapshot, me, ruth } = game();
    const { store } = play(snapshot, { data: { status: 'open', away: [] } });
    const notices = () => screen.getByRole('region', { name: 'Notifications' });
    const declared = {
      active: true,
      declared_by: { 'character-0002': ruth },
      declared_for: { 'character-0002': me },
    } as unknown as DeclarationsState;
    act(() => store.setState({ feed: [entry(3, ruth)] }));
    act(() => store.setState({ away: [{ user_id: me, since: AT, stepped_away: false }] }));
    act(() => store.setState({ declarations: declared }));
    expect(notices()).not.toHaveTextContent('While you were away');
    act(() => store.setState({ away: [] }));
    expect(notices()).toHaveTextContent('While you were away, Ruth gave orders for Wren.');
    // The next absence in the same round has nothing new.
    const info = vi.spyOn(toast, 'info');
    act(() => store.setState({ away: [{ user_id: me, since: AT, stepped_away: false }] }));
    act(() => store.setState({ away: [] }));
    expect(info).not.toHaveBeenCalled();
    // Nor has the end of that round, but an order in the next round has.
    const ended = entry(4, ruth, {
      command_type: 'resolve_battle_round',
      stood_in: [{ member_id: 'character-0002', user_id: ruth, for_user_id: me }],
    });
    act(() => store.setState({ away: [{ user_id: me, since: AT, stepped_away: false }] }));
    act(() => store.setState((state) => ({ declarations: null, feed: [...state.feed, ended] })));
    act(() => store.setState({ away: [] }));
    expect(info).not.toHaveBeenCalled();
    act(() => store.setState({ away: [{ user_id: me, since: AT, stepped_away: false }] }));
    act(() => store.setState({ declarations: declared }));
    act(() => store.setState({ away: [] }));
    expect(info).toHaveBeenCalledTimes(1);
    info.mockRestore();
  });

  it('hears what left a pack', () => {
    const gave = entry(4, 'ruth', {
      command_type: 'give_items',
      actor_id: 'character-0002',
      for_user_id: 'sam',
      names: {
        members: { 'character-0002': 'Wren', [OSRIC]: 'Osric' },
        groups: {},
        monsters: {},
        items: {},
      },
      events: [
        {
          event_type: 'items_given',
          code: 'x',
          visibility: 'player',
          character_id: 'character-0002',
          recipient_id: OSRIC,
          item_ids: [],
          coins: { pp: 0, gp: 3, ep: 0, sp: 0, cp: 0 },
          coins_gp_value: 3,
        },
      ] as unknown as GameEntry['events'],
    });
    expect(whileAwayText([gave], [], 'sam', () => 'Ruth', emptyContext())).toBe(
      'While you were away, Ruth gave orders for Wren. Wren gave away 3 gold pieces.',
    );
    expect(whileAwayText([gave], [], 'ruth', () => 'Ruth', emptyContext())).toBeNull();
  });

  it('has been away for a time in whole minutes and hours', () => {
    const now = Date.parse(AT);
    const ago = (ms: number) => awayFor(new Date(now - ms).toISOString(), now);
    expect(ago(30_000)).toBeNull();
    expect(ago(60_000)).toBe('for 1 minute');
    expect(ago(59 * 60_000)).toBe('for 59 minutes');
    expect(ago(2 * 3_600_000)).toBe('for 2 hours');
  });
});

describe('who plays a character', () => {
  it('gives a friend with no character one of the viewer’s', async () => {
    const { snapshot, me, ruth } = game();
    seats(snapshot, () => me);
    const { user, api } = play(snapshot);
    expect(screen.getByText('Ruth has no character in the party.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Give a character' }));
    api.setSeat.mockResolvedValue({ seats: [] } as never);
    await user.click(await screen.findByRole('menuitem', { name: 'Osric' }));
    const ask = async () => screen.findByRole('alertdialog', { name: 'Give Osric to Ruth?' });
    expect(await ask()).toHaveAccessibleDescription("Ruth gives Osric's orders from then on.");
    await user.click(within(await ask()).getByRole('button', { name: 'Cancel' }));
    expect(api.setSeat).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Give a character' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Osric' }));
    await user.click(within(await ask()).getByRole('button', { name: 'Give Osric' }));
    expect(api.setSeat).toHaveBeenCalledWith(snapshot.table.id, OSRIC, ruth);
  });

  it('tells of a death and offers a character only once the board has played it', () => {
    const { snapshot, me, ruth } = game();
    seats(snapshot, (seat) => (seat.member_id === OSRIC ? ruth : me));
    const { store } = play(snapshot);
    act(() => useCombatStage.getState().setPlaying(true));
    act(() =>
      store.setState((state) => ({
        game: state.game && {
          ...state.game,
          view: {
            ...state.game.view,
            party: state.game.view.party.map((member) =>
              member.id === OSRIC ? { ...member, current_hp: 0, conditions: ['dead'] } : member,
            ),
          },
        },
      })),
    );
    expect(screen.queryByText('Ruth has no living character in the party.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Give a character' })).not.toBeInTheDocument();
    act(() => useCombatStage.getState().setPlaying(false));
    expect(screen.getByText('Ruth has no living character in the party.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Give a character' })).toBeInTheDocument();
  });

  it('says that a friend whose character died has no living one', () => {
    const { snapshot, me, ruth } = game();
    seats(snapshot, (seat) => (seat.member_id === OSRIC ? ruth : me));
    const osric = snapshot.game?.view.party.find((member) => member.id === OSRIC);
    osric?.conditions.push('dead');
    play(snapshot);
    expect(screen.getByText('Ruth has no living character in the party.')).toBeInTheDocument();
  });

  it('takes a character that nobody plays', async () => {
    const { snapshot, me, ruth } = game();
    seats(snapshot, (seat) => (seat.member_id === OSRIC ? null : seat.user_id === me ? me : ruth));
    const { user, api } = play(snapshot);
    api.setSeat.mockResolvedValue({ seats: [] } as never);
    await user.click(screen.getByRole('button', { name: 'Play this character, Osric' }));
    expect(api.setSeat).toHaveBeenCalledWith(snapshot.table.id, OSRIC, me);
  });

  it('offers a person with no character a new one in town, and says when anywhere else', () => {
    const town = game('town');
    seats(town.snapshot, () => town.ruth);
    const { unmount } = play(town.snapshot);
    expect(screen.getByRole('region', { name: 'Your characters' })).toHaveTextContent(
      'You have no living character in the party.',
    );
    expect(screen.getByRole('button', { name: 'Add a character' })).toBeInTheDocument();
    unmount();

    const dungeon = game();
    seats(dungeon.snapshot, () => dungeon.ruth);
    play(dungeon.snapshot);
    expect(screen.getByRole('region', { name: 'Your characters' })).toHaveTextContent(
      'You can add a character only in town.',
    );
    expect(screen.queryByRole('button', { name: 'Add a character' })).toBeNull();
  });
});

it('shows a person alone nothing about anyone', () => {
  const { snapshot, me } = game('exploring', true);
  seats(snapshot, () => me);
  snapshot.feed.entries = [entry(3, 'someone-who-left')];
  const { container } = play(snapshot);
  expect(screen.queryByRole('button', { name: /Friends|Play this character|Step away/ })).toBeNull();
  expect(screen.queryByText(/has no character|No player|Sam/)).toBeNull();
  expect(statusLine(container)).toHaveAttribute('data-empty');
});
