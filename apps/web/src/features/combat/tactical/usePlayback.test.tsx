import type { FeedEntry, GameState } from '@bxvtt/shared/protocol';
import { act, waitFor } from '@testing-library/react';
import { useEffect, useMemo, useRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { storyFeed, useCombatStage, useGame, useStoryHold } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import type { Board } from './board';
import { resetFrame, useFrame } from './frame';
import {
  useLatestTacticalView,
  useShownFighters,
  useTacticalSelection,
  useTacticalSlice,
  useTacticalView,
} from './hooks';
import { resetTacticalUi, useTacticalUi } from './state';
import { HOLD_GRACE_MS, useTacticalPlayback, type Scene, type TacticalPlayback } from './usePlayback';
import { markOpeningPlayed } from './playbackOpening';
import { openingEntry } from './playbackOpening.fixtures';

/** A board whose animations wait until the test lets them finish, and that finishes them all when it is rushed. */
function gatedBoard() {
  const waiting: { name: string; done: () => void }[] = [];
  let rushing = false;
  const hold = (name: string) =>
    rushing
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          waiting.push({ name, done: resolve });
        });
  const calls: string[] = [];
  const board = {
    tokens: new Map(),
    show: () => undefined,
    startTurn: () => undefined,
    hasToken: () => true,
    addToken: () => undefined,
    addBody: () => undefined,
    patchToken: () => undefined,
    // As the board does, a walk of no squares is over at once.
    walk: (id: string, path: readonly unknown[]) => {
      if (path.length === 0) return Promise.resolve();
      calls.push(`walk ${id}`);
      return hold('walk');
    },
    strike: () => hold('strike'),
    flinch: () => hold('flinch'),
    remove: async () => undefined,
    floater: () => undefined,
    flare: () => undefined,
    pause: async () => undefined,
    rush: vi.fn(() => {
      rushing = true;
      for (const entry of waiting.splice(0)) entry.done();
    }),
    endRush: vi.fn(() => {
      rushing = false;
    }),
  };
  return {
    board: board as unknown as Board,
    calls,
    /** What the board is animating now, or `null`. */
    current: () => waiting[0]?.name ?? null,
    /** Finishes the animation that is running. */
    finish: () => act(() => waiting.shift()?.done()),
  };
}

const seen: { current: { playback: TacticalPlayback; latest: Scene | null } | null } = { current: null };

/** What the panel and the action bar read, once for each render, so a render that runs ahead shows. */
const panel: {
  revision: number | null;
  square: readonly number[] | undefined;
  hp: number | undefined;
  fresh: boolean;
  held: boolean;
  acting: readonly string[] | undefined;
}[] = [];

function Panel() {
  const view = useTacticalView();
  const { state, fresh, held } = useTacticalSlice();
  const sheet = useShownFighters()[0]?.sheet;
  panel.push({
    revision: state?.revision ?? null,
    square: view?.combatants.at(-1)?.square,
    hp: sheet?.current_hp,
    fresh,
    held,
    acting: view?.acting,
  });
  return null;
}

function Harness({ board }: { board: Board }) {
  const game = useGame();
  const view = useLatestTacticalView();
  const party = game?.view.party;
  const latest = useMemo<Scene | null>(
    () => (view === null || party === undefined ? null : { view, party, groups: undefined, referee: null }),
    [view, party],
  );
  const boardRef = useRef<Board | null>(board);
  const playback = useTacticalPlayback({ latest, boardRef });
  useTacticalSelection();
  useEffect(() => {
    seen.current = { playback, latest };
  });
  return null;
}

function moved(id: string, path: [number, number][]) {
  return {
    visibility: 'player',
    code: 'tactical.combatant.moved',
    event_type: 'combatant_moved',
    combatant_id: id,
    path,
  };
}

/** The game one revision on, with the first monster a square closer, as a round's entry leaves it. */
function advance(game: GameState): GameState {
  const view = game.view.encounter?.tactical;
  if (!game.view.encounter || !view) throw new Error('The fixture has no battle on the grid.');
  return {
    ...game,
    revision: game.revision + 1,
    view: {
      ...game.view,
      encounter: {
        ...game.view.encounter,
        tactical: {
          ...view,
          combatants: view.combatants.map((combatant, index) =>
            index === view.combatants.length - 1
              ? { ...combatant, square: [combatant.square[0], combatant.square[1] + 1] as [number, number] }
              : combatant,
          ),
        },
      },
    },
  };
}

/** The game after the battle ends: exploring, with no battle on the grid. */
function ended(game: GameState): GameState {
  return {
    ...game,
    revision: game.revision + 1,
    mode: 'exploring',
    view: { ...game.view, encounter: null },
  } as unknown as GameState;
}

let nextSeq = 1000;
function entryAt(game: GameState, events: unknown[]) {
  return {
    kind: 'game',
    seq: ++nextSeq,
    ts: '2026-01-01T00:00:00Z',
    command_type: null,
    revision: game.revision,
    session_id: game.session_id,
    events,
    messages: [],
  };
}

function mount(
  board: Board,
  { acting, motion = 'full' }: { acting?: string[]; motion?: 'full' | 'reduce' } = {},
) {
  const snapshot = fixtureSnapshot('tactical-round', 'player');
  const tactical = snapshot.game?.view.encounter?.tactical;
  if (tactical && acting) tactical.acting = acting;
  const screen = renderWithTable(
    <>
      <Panel />
      <Harness board={board} />
    </>,
    { snapshot, preferences: { motion } },
  );
  const game = screen.store.getState().game as GameState;
  const send = (entry: ReturnType<typeof entryAt>) =>
    act(() => screen.store.getState().receive({ type: 'feed', entry } as never));
  const receive = (next: GameState) => act(() => screen.store.getState().receiveGame(next));
  /** The tactical state of a revision, which arrives in a frame of its own after the game. */
  const receiveTactical = (revision: number) =>
    act(() => {
      const { tactical, receiveTactical: take } = screen.store.getState();
      if (tactical) take({ ...tactical, revision });
    });
  return { ...screen, game, send, receive, receiveTactical };
}

const held = () => seen.current?.playback.scene !== seen.current?.latest;

beforeEach(() => {
  resetTacticalUi();
  resetFrame();
  useCombatStage.getState().reset();
  seen.current = null;
  panel.length = 0;
});

describe('tactical playback', () => {
  it('plays an entry that arrives before its game state, holding the old scene until it ends', async () => {
    const { board, finish, current } = gatedBoard();
    const { game, send, receive } = mount(board);
    const next = advance(game);
    const before = seen.current?.playback.scene;
    send(
      entryAt(next, [
        moved('monster-0001', [
          [16, 18],
          [16, 19],
        ]),
      ]),
    );
    await waitFor(() => expect(current()).toBe('walk'));
    expect(seen.current?.playback.playing).toBe(true);
    expect(useCombatStage.getState().playing).toBe(true);
    receive(next);
    expect(seen.current?.playback.scene).toBe(before);
    expect(held()).toBe(true);
    finish();
    await waitFor(() => expect(seen.current?.playback.playing).toBe(false));
    expect(held()).toBe(false);
    expect(useCombatStage.getState().playing).toBe(false);
  });

  it('gives the story each event once the board has shown it', async () => {
    const { board, finish, current } = gatedBoard();
    const { game, send, receive, store } = mount(board);
    const next = advance(game);
    const [first, second] = [
      moved('monster-0001', [
        [16, 18],
        [16, 19],
      ]),
      moved('monster-0002', [
        [17, 18],
        [17, 19],
      ]),
    ];
    const entry = entryAt(next, [first, second]);
    /** How many of the entry's events the story has, or `null` while it has none of the entry. */
    const told = () => {
      const { entries } = storyFeed(store.getState().feed, useStoryHold.getState().hold);
      const shown = entries.find((candidate) => candidate.seq === entry.seq);
      return shown?.kind === 'game' ? shown.events.length : null;
    };
    send(entry);
    receive(next);
    expect(told()).toBeNull();
    await waitFor(() => expect(current()).toBe('walk'));
    finish();
    await waitFor(() => expect(told()).toBe(1));
    finish();
    await waitFor(() => expect(told()).toBe(2));
    await waitFor(() => expect(seen.current?.playback.playing).toBe(false));
    expect(useStoryHold.getState().hold?.done).toBe(entry.seq);
  });

  it('plays an entry that arrives after its game state, as the sender gets it', async () => {
    const { board, finish, current } = gatedBoard();
    const { game, send, receive } = mount(board);
    const next = advance(game);
    const before = seen.current?.playback.scene;
    receive(next);
    expect(seen.current?.playback.scene).toBe(before);
    send(
      entryAt(next, [
        moved('monster-0001', [
          [16, 18],
          [16, 19],
        ]),
      ]),
    );
    await waitFor(() => expect(current()).toBe('walk'));
    expect(held()).toBe(true);
    finish();
    await waitFor(() => expect(held()).toBe(false));
  });

  it('lets go of the old scene after a short wait when no entry comes', async () => {
    const { board } = gatedBoard();
    const { game, receive } = mount(board);
    receive(advance(game));
    expect(held()).toBe(true);
    await waitFor(() => expect(held()).toBe(false), { timeout: HOLD_GRACE_MS + 1500 });
  });

  it('finishes everything at once on Skip, and plays the entries that come after it the same way', async () => {
    const { board, calls, current } = gatedBoard();
    const { game, send, receive } = mount(board);
    const first = advance(game);
    send(
      entryAt(first, [
        moved('monster-0001', [
          [16, 18],
          [16, 19],
        ]),
        moved('monster-0002', [
          [16, 19],
          [16, 20],
        ]),
      ]),
    );
    await waitFor(() => expect(current()).toBe('walk'));
    act(() => seen.current?.playback.skip());
    const second = advance(first);
    send(
      entryAt(second, [
        moved('monster-0001', [
          [16, 19],
          [16, 20],
        ]),
      ]),
    );
    receive(first);
    receive(second);
    await waitFor(() => expect(seen.current?.playback.playing).toBe(false));
    expect(calls).toEqual(['walk monster-0001', 'walk monster-0002', 'walk monster-0001']);
    expect(held()).toBe(false);
  });

  it('plays an entry that arrives while another plays, after it, and holds until both end', async () => {
    const { board, calls, finish, current } = gatedBoard();
    const { game, send, receive } = mount(board);
    const first = advance(game);
    const second = advance(first);
    send(
      entryAt(first, [
        moved('monster-0001', [
          [16, 18],
          [16, 19],
        ]),
      ]),
    );
    await waitFor(() => expect(current()).toBe('walk'));
    receive(first);
    send(
      entryAt(second, [
        moved('monster-0002', [
          [16, 19],
          [16, 20],
        ]),
      ]),
    );
    receive(second);
    finish();
    await waitFor(() => expect(calls).toEqual(['walk monster-0001', 'walk monster-0002']));
    expect(seen.current?.playback.playing).toBe(true);
    expect(held()).toBe(true);
    finish();
    await waitFor(() => expect(held()).toBe(false));
    expect(seen.current?.playback.playing).toBe(false);
  });

  it('replays nothing for the entries a late join finds in the feed', async () => {
    const { board, calls } = gatedBoard();
    mount(board);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls).toEqual([]);
    expect(seen.current?.playback.playing).toBe(false);
  });

  it('keeps the board on screen while the round that ends the battle plays, and after', async () => {
    const { board, finish, current } = gatedBoard();
    const { game, send, receive } = mount(board);
    const last = ended(game);
    const before = seen.current?.playback.scene;
    send(
      entryAt(last, [
        moved('monster-0001', [
          [16, 18],
          [16, 19],
        ]),
      ]),
    );
    await waitFor(() => expect(current()).toBe('walk'));
    receive(last);
    expect(seen.current?.latest).toBeNull();
    expect(seen.current?.playback.scene).toBe(before);
    finish();
    await waitFor(() => expect(seen.current?.playback.playing).toBe(false));
    expect(seen.current?.playback.scene).toBe(before);
  });

  it('says the monsters are acting from their first event to the next party turn, and reports each beat', async () => {
    const { board, finish, current } = gatedBoard();
    const { game, send } = mount(board);
    const next = advance(game);
    const acting = () => useTacticalUi.getState().monstersActing;
    send(
      entryAt(next, [
        moved('monster-0001', [
          [16, 18],
          [16, 19],
        ]),
        {
          visibility: 'player',
          code: '',
          event_type: 'damage_dealt',
          target_id: 'character-0001',
          amount: 1,
        },
        { visibility: 'player', code: '', event_type: 'tactical_turn', combatant_id: 'character-0001' },
        moved('character-0001', [
          [16, 24],
          [16, 23],
        ]),
      ]),
    );
    await waitFor(() => expect(current()).toBe('walk'));
    expect(acting()).toBe(true);
    const beat = useCombatStage.getState().beat;
    expect(beat).not.toBeNull();
    finish();
    await waitFor(() => expect(current()).toBe('flinch'));
    expect(acting()).toBe(true);
    expect(useCombatStage.getState().beat).not.toBe(beat);
    finish();
    await waitFor(() => expect(current()).toBe('walk'));
    expect(acting()).toBe(false);
    finish();
    await waitFor(() => expect(seen.current?.playback.playing).toBe(false));
    expect(acting()).toBe(false);
    expect(useCombatStage.getState().beat).toBeNull();
  });

  it("announces a confused member's turn and marks it on the screen until it ends", async () => {
    const { board, finish, current } = gatedBoard();
    const { game, send } = mount(board);
    const turn = (code: string) => ({
      visibility: 'player',
      code: `tactical.turn.${code}`,
      event_type: 'tactical_turn',
      combatant_id: 'character-0002',
    });
    const events = [
      turn('started'),
      moved('character-0002', [
        [16, 24],
        [16, 23],
      ]),
      turn('ended'),
      moved('monster-0001', [
        [16, 18],
        [16, 19],
      ]),
    ];
    send({ ...entryAt(advance(game), events), confused_turns: ['character-0002'] } as never);
    await waitFor(() => expect(current()).toBe('walk'));
    expect(useTacticalUi.getState().announcement?.text).toBe('Wren acts in confusion.');
    expect(useFrame.getState().confusedTurn?.id).toBe('character-0002');
    finish();
    await waitFor(() => expect(useTacticalUi.getState().monstersActing).toBe(true));
    expect(useFrame.getState().confusedTurn).toBeNull();
    finish();
    await waitFor(() => expect(seen.current?.playback.playing).toBe(false));
  });

  describe('the panel while the board plays', () => {
    const step = (id: string) =>
      moved(id, [
        [16, 18],
        [16, 19],
      ]);
    const monsters = [step('character-0001'), step('monster-0001')];
    const party = [step('character-0001')];
    const turn = (id: string, code: string) => ({
      visibility: 'player',
      code: `tactical.turn.${code}`,
      event_type: 'tactical_turn',
      combatant_id: id,
    });
    /** The next game, in which the first member has also lost a hit point. */
    const hurt = (game: GameState): GameState => {
      const next = advance(game);
      const members = next.view.party.map((member, index) =>
        index === 0 ? { ...member, current_hp: member.current_hp - 1 } : member,
      );
      return { ...next, view: { ...next.view, party: members } };
    };

    it('shows the game from before a command with a monster turn, which takes no command, until all of it has played', async () => {
      const { board, finish, current } = gatedBoard();
      const { game, send, receive, receiveTactical } = mount(board);
      const before = panel.at(-1);
      expect(before).toMatchObject({ fresh: true, held: false });
      const next = hurt(game);
      send(entryAt(next, monsters));
      panel.length = 0;
      receive(next);
      receiveTactical(next.revision);
      await waitFor(() => expect(current()).toBe('walk'));
      finish();
      await waitFor(() => expect(current()).toBe('walk'));
      // No render runs ahead of the board, not even the first one with the new game.
      expect(panel.length).toBeGreaterThan(0);
      for (const shown of panel) expect(shown).toEqual({ ...before, fresh: false, held: true });
      finish();
      await waitFor(() => expect(panel.at(-1)?.held).toBe(false));
      expect(panel.at(-1)).toMatchObject({
        revision: next.revision,
        hp: (before?.hp ?? 0) - 1,
        fresh: true,
      });
      expect(panel.at(-1)?.square).not.toEqual(before?.square);
    });

    it('goes back to that game when the entry arrives after its game', async () => {
      const { board, current } = gatedBoard();
      const { game, send, receive, receiveTactical } = mount(board);
      const before = panel.at(-1);
      const next = hurt(game);
      receive(next);
      receiveTactical(next.revision);
      send(entryAt(next, monsters));
      await waitFor(() => expect(current()).toBe('walk'));
      expect(panel.at(-1)).toEqual({ ...before, fresh: false, held: true });
    });

    it.each([
      ['an NPC adventurer', [step('npc-0001')], undefined],
      [
        'a confused member',
        [turn('character-0002', 'started'), step('character-0002'), turn('character-0002', 'ended')],
        ['character-0002'],
      ],
    ])('holds for the turn of %s', async (_, events, confused) => {
      const { board, finish, current } = gatedBoard();
      const { game, send, receive, receiveTactical } = mount(board);
      const next = advance(game);
      send({ ...entryAt(next, events), ...(confused && { confused_turns: confused }) } as never);
      receive(next);
      receiveTactical(next.revision);
      await waitFor(() => expect(current()).toBe('walk'));
      expect(panel.at(-1)).toMatchObject({ fresh: false, held: true });
      finish();
      await waitFor(() => expect(panel.at(-1)).toMatchObject({ fresh: true, held: false }));
    });

    it.each(['before', 'after'])(
      "follows the game at once when a command has the party's actions alone, with its entry %s its game",
      async (order) => {
        const { board, current } = gatedBoard();
        const { game, send, receive, receiveTactical } = mount(board);
        const next = hurt(game);
        const hp = (panel.at(-1)?.hp ?? 0) - 1;
        if (order === 'before') send(entryAt(next, party));
        receive(next);
        receiveTactical(next.revision);
        if (order === 'after') send(entryAt(next, party));
        await waitFor(() => expect(current()).toBe('walk'));
        // The board still plays the move, on the scene from before it.
        expect(held()).toBe(true);
        expect(panel.at(-1)).toMatchObject({ revision: next.revision, hp, fresh: true, held: false });
        expect(panel.some((shown) => shown.held)).toBe(false);
      },
    );

    it('never holds for a command with no entry', () => {
      const { board } = gatedBoard();
      const { game, receive, receiveTactical } = mount(board);
      const next = advance(game);
      receive(next);
      receiveTactical(next.revision);
      expect(panel.at(-1)).toMatchObject({ revision: next.revision, fresh: true, held: false });
      expect(panel.some((shown) => shown.held)).toBe(false);
    });

    it("holds until the last monster turn that waits has played, and not for the party's action after it", async () => {
      const { board, finish, current, calls } = gatedBoard();
      const { game, send, receive, receiveTactical } = mount(board);
      const first = advance(game);
      const second = advance(first);
      const third = advance(second);
      send(entryAt(first, party));
      receive(first);
      receiveTactical(first.revision);
      expect(panel.at(-1)).toMatchObject({ revision: first.revision, fresh: true });
      send(entryAt(second, [step('monster-0001')]));
      receive(second);
      send(entryAt(third, [step('character-0002')]));
      receive(third);
      receiveTactical(third.revision);
      await waitFor(() => expect(current()).toBe('walk'));
      // The party's first move still plays, and the panel shows the game from before the monster's command.
      expect(panel.at(-1)).toMatchObject({ revision: first.revision, held: true });
      finish();
      await waitFor(() => expect(calls).toHaveLength(2));
      expect(panel.at(-1)).toMatchObject({ revision: first.revision, held: true });
      finish();
      await waitFor(() => expect(calls).toHaveLength(3));
      expect(panel.at(-1)).toMatchObject({ revision: third.revision, fresh: true, held: false });
    });

    it('moves on at once on Skip', async () => {
      const { board, current } = gatedBoard();
      const { game, send, receive, receiveTactical } = mount(board);
      const next = advance(game);
      send(entryAt(next, monsters));
      receive(next);
      receiveTactical(next.revision);
      await waitFor(() => expect(current()).toBe('walk'));
      expect(panel.at(-1)?.held).toBe(true);
      act(() => seen.current?.playback.skip());
      await waitFor(() => expect(panel.at(-1)).toMatchObject({ fresh: true, held: false }));
    });

    /** The next game, in which it's the turn of the members named, and nobody else's. */
    const turnOf = (game: GameState, ...acting: string[]): GameState => {
      const next = advance(game);
      const { encounter } = next.view;
      if (!encounter?.tactical) throw new Error('The fixture has no battle on the grid.');
      const tactical = { ...encounter.tactical, acting };
      return { ...next, view: { ...next.view, encounter: { ...encounter, tactical } } };
    };
    const passed = [...party, turn('character-0001', 'ended'), turn('character-0002', 'started')];

    it.each(['before', 'after'])(
      'holds until the board reaches the next member, with the entry %s its game',
      async (order) => {
        const { board, finish, current } = gatedBoard();
        const { game, send, receive, receiveTactical } = mount(board, { acting: ['character-0001'] });
        const mine = seen.current?.latest;
        const first = panel.at(-1);
        const next = turnOf(game, 'character-0002');
        panel.length = 0;
        if (order === 'before') send(entryAt(next, passed));
        receive(next);
        receiveTactical(next.revision);
        if (order === 'after') send(entryAt(next, passed));
        await waitFor(() => expect(current()).toBe('walk'));
        expect(panel.length).toBeGreaterThan(0);
        // No render runs ahead of the board, and the board's scene is still the one before.
        for (const shown of panel) expect(shown).toMatchObject({ square: first?.square, fresh: false });
        expect(panel.at(-1)?.held).toBe(true);
        expect(seen.current?.playback.scene).toBe(mine);
        finish();
        await waitFor(() => expect(panel.at(-1)).toMatchObject({ fresh: true, held: false }));
        expect(held()).toBe(false);
      },
    );

    it("leaves a person's own turn alone while a friend's turn in the same phase ends on the board", async () => {
      const { board, current } = gatedBoard();
      const { game, send, receive, receiveTactical } = mount(board, {
        acting: ['character-0001', 'character-0002'],
      });
      useTacticalUi.setState({ selected: 'character-0001' });
      const next = turnOf(game, 'character-0001');
      panel.length = 0;
      send(entryAt(next, [step('character-0002'), turn('character-0002', 'ended')]));
      receive(next);
      receiveTactical(next.revision);
      await waitFor(() => expect(current()).toBe('walk'));
      expect(panel.at(-1)).toMatchObject({ revision: next.revision, fresh: true, held: false });
      expect(panel.some((shown) => shown.held)).toBe(false);
    });

    it.each(['before', 'after'])(
      'names whoever acts in each turn when two turns come in one game, with the entries %s it',
      async (order) => {
        const { board, finish, current } = gatedBoard();
        const { game, send, receive, receiveTactical } = mount(board, { acting: ['character-0001'] });
        const middle = turnOf(game, 'character-0002');
        const next = turnOf(middle, 'character-0001');
        const [first = '', second = ''] = ['character-0001', 'character-0002'];
        useTacticalUi.setState({ selected: first });
        const entries = [
          entryAt(middle, [step(first), turn(first, 'ended'), turn(second, 'started')]),
          entryAt(next, [step(second), turn(second, 'ended'), turn(first, 'started')]),
        ];
        const games = () => {
          receive(next);
          receiveTactical(next.revision);
        };
        if (order === 'after') games();
        entries.forEach(send);
        if (order === 'before') games();
        await waitFor(() => expect(current()).toBe('walk'));
        expect(panel.at(-1)?.acting).toEqual([first]);
        finish();
        await waitFor(() => expect(current()).toBe('walk'));
        expect(panel.at(-1)).toMatchObject({ acting: [second], fresh: false });
        expect(useTacticalUi.getState().selected).toBe(second);
        finish();
        await waitFor(() => expect(panel.at(-1)).toMatchObject({ acting: [first], fresh: true }));
        await waitFor(() => expect(useTacticalUi.getState().selected).toBe(first));
      },
    );

    it("holds nothing when a member who acts already starts, as with side initiative's first move", async () => {
      const { board, current } = gatedBoard();
      const { game, send, receive, receiveTactical } = mount(board, {
        acting: ['character-0001', 'character-0002'],
      });
      useTacticalUi.setState({ selected: 'character-0001' });
      const next = turnOf(game, 'character-0001', 'character-0002');
      panel.length = 0;
      send(entryAt(next, [turn('character-0001', 'started'), step('character-0001')]));
      receive(next);
      receiveTactical(next.revision);
      await waitFor(() => expect(current()).toBe('walk'));
      expect(panel.at(-1)).toMatchObject({ revision: next.revision, fresh: true, held: false });
      expect(panel.some((shown) => shown.held)).toBe(false);
    });

    it('never waits with reduced motion', () => {
      const { board } = gatedBoard();
      const { game, receive, receiveTactical } = mount(board, {
        acting: ['character-0001'],
        motion: 'reduce',
      });
      const next = turnOf(game, 'character-0002');
      panel.length = 0;
      receive(next);
      receiveTactical(next.revision);
      expect(panel.at(-1)).toMatchObject({ revision: next.revision, fresh: true, held: false });
      expect(panel.some((shown) => shown.held)).toBe(false);
    });

    it('lets go after a short wait when the entry of a turn never comes', async () => {
      const { board } = gatedBoard();
      const { game, receive, receiveTactical } = mount(board, { acting: ['character-0001'] });
      const next = turnOf(game, 'character-0002');
      receive(next);
      receiveTactical(next.revision);
      expect(panel.at(-1)?.held).toBe(true);
      await waitFor(() => expect(panel.at(-1)).toMatchObject({ fresh: true, held: false }), {
        timeout: HOLD_GRACE_MS + 1000,
      });
      // The scene has a timer of its own, as long as the panel's.
      await waitFor(() => expect(held()).toBe(false));
    });

    it('plays the rest and lets go when the board fails', async () => {
      const { board } = gatedBoard();
      const report = vi.fn();
      vi.stubGlobal('reportError', report);
      const failing = { ...board, walk: vi.fn(() => Promise.reject(new Error('No figure.'))) };
      const { game, send, receive, receiveTactical } = mount(failing as unknown as Board);
      const first = turnOf(game, 'character-0001');
      const next = turnOf(first, 'character-0002');
      send(entryAt(first, passed));
      send(entryAt(next, passed));
      receive(first);
      receive(next);
      receiveTactical(next.revision);
      await waitFor(() => expect(panel.at(-1)).toMatchObject({ fresh: true, held: false }));
      expect(failing.walk).toHaveBeenCalledTimes(2);
      expect(report).toHaveBeenCalledTimes(2);
      vi.unstubAllGlobals();
      expect(seen.current?.playback.playing).toBe(false);
      expect(held()).toBe(false);
    });

    it('stays while a monster turn that ends the battle plays, and leaves with it', async () => {
      const { board, finish, current } = gatedBoard();
      const { game, send, receive } = mount(board);
      const before = panel.at(-1);
      const last = ended(game);
      send(entryAt(last, [step('monster-0001')]));
      receive(last);
      await waitFor(() => expect(current()).toBe('walk'));
      expect(panel.at(-1)).toEqual({ ...before, fresh: false, held: true });
      finish();
      await waitFor(() => expect(panel.at(-1)).toMatchObject({ square: undefined, held: false }));
    });
  });

  describe('a battle that opens with the monsters already acting', () => {
    const declare = fixtureSnapshot('tactical-declare', 'player');
    const game = declare.game as GameState;
    const feed = declare.feed.entries as FeedEntry[];
    const seq = (feed.at(-1)?.seq ?? 0) + 1;
    const square = (id: string) =>
      seen.current?.playback.scene?.view.combatants.find((combatant) => combatant.id === id)?.square;

    function mountWith(entries: FeedEntry[], board: Board, fromRange = false) {
      const screen = renderWithTable(<Harness board={board} />, {
        snapshot: declare,
        data: {
          feed: entries,
          modeLeft: fromRange
            ? { mode: 'battle', session_id: game.session_id, revision: game.revision - 1 }
            : null,
        },
      });
      const send = (entry: FeedEntry) =>
        act(() => screen.store.getState().receive({ type: 'feed', entry } as never));
      return { ...screen, send };
    }

    beforeEach(() => sessionStorage.clear());

    it('plays only the monster turn after the field opens, from placement and the last reported hit points', async () => {
      const { board, calls, current, finish } = gatedBoard();
      const entry = openingEntry(game, seq);
      entry.mode_change = { from: 'battle', to: 'tactical' };
      entry.events = [
        ...entry.events.filter((e) => e.event_type === 'attack_rolled'),
        {
          event_type: 'hit_points_reported',
          target_id: 'character-0001',
          current_hp: 4,
          max_hp: 8,
          visibility: 'player',
        },
        {
          event_type: 'battlefield_set',
          code: 'tactical.field.open',
          visibility: 'player',
          width: 37,
          height: 25,
        },
        ...entry.events.slice(2),
      ] as typeof entry.events;
      const { store } = mountWith([...feed, entry], board, true);
      const told = () => {
        const shown = storyFeed(store.getState().feed, useStoryHold.getState().hold).entries.at(-1);
        return shown?.kind === 'game' && shown.seq === seq ? shown.events : [];
      };
      expect(square('monster-0001')).toEqual([16, 12]);
      expect(seen.current?.playback.scene?.party.find((m) => m.id === 'character-0001')?.current_hp).toBe(4);
      await waitFor(() => expect(current()).toBe('walk'));
      expect(calls).toEqual(['walk monster-0001']);
      const walk = entry.events.findIndex((e) => e.event_type === 'combatant_moved');
      expect(told()).toEqual(entry.events.slice(0, walk));
      finish();
      await waitFor(() => expect(current()).toBe('strike'));
      expect(told()).toEqual(entry.events.slice(0, walk + 1));
      finish();
      await waitFor(() => expect(current()).toBe('flinch'));
      finish();
      await waitFor(() => expect(seen.current?.playback.playing).toBe(false));
      expect(told()).toEqual(entry.events);
    });

    it('plays the free round once, from where the monsters stood, and then shows the scene after it', async () => {
      const { board, calls, finish, current } = gatedBoard();
      const entry = openingEntry(game, seq);
      mountWith([...feed, entry], board);
      expect(square('monster-0001')).toEqual([16, 12]);
      await waitFor(() => expect(current()).toBe('walk'));
      expect(calls).toEqual(['walk monster-0001']);
      expect(seen.current?.playback.opening).toBe(entry);
      finish();
      await waitFor(() => expect(current()).toBe('strike'));
      finish();
      await waitFor(() => expect(current()).toBe('flinch'));
      finish();
      await waitFor(() => expect(seen.current?.playback.playing).toBe(false));
      expect(held()).toBe(false);
      expect(square('monster-0001')).toEqual([16, 18]);
    });

    it('plays nothing on a reload of the tab that played it', async () => {
      const { board, calls } = gatedBoard();
      const entry = openingEntry(game, seq);
      markOpeningPlayed(entry);
      mountWith([...feed, entry], board);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(calls).toEqual([]);
      expect(held()).toBe(false);
      expect(seen.current?.playback.opening).toBeNull();
    });

    it('plays nothing once the battle has moved on, as for a person who joins in a later round', async () => {
      const { board, calls } = gatedBoard();
      const entry = openingEntry({ ...game, revision: game.revision - 1 }, seq);
      mountWith([...feed, entry], board);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(calls).toEqual([]);
      expect(held()).toBe(false);
    });

    it('goes back to where the monsters stood when the entry arrives after the game state that opened the battle', async () => {
      const { board, finish, current } = gatedBoard();
      const { send } = mountWith(feed, board);
      expect(square('monster-0001')).toEqual([16, 18]);
      send(openingEntry(game, seq));
      await waitFor(() => expect(current()).toBe('walk'));
      expect(held()).toBe(true);
      expect(square('monster-0001')).toEqual([16, 12]);
      for (const step of ['strike', 'flinch']) {
        finish();
        await waitFor(() => expect(current()).toBe(step));
      }
      finish();
      await waitFor(() => expect(held()).toBe(false));
    });
  });
});
