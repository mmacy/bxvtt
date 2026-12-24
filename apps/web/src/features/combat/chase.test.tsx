/** A chase in one input: the flight sends both commands, and the panel plays the rounds that come back. */
import { COMMAND_TIME_LIMIT_MS } from '@bxvtt/shared/protocol';
import type { CommandResult, GameEntry, GameState } from '@bxvtt/shared/protocol';
import { act, screen, waitFor } from '@testing-library/react';
import { useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ShownGameProvider,
  ShownModeProvider,
  useGameMode,
  useHeldMode,
  usePartyLight,
  useShownGame,
} from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable, type FakeApi } from '@/app/testing/renderWithTable';
import { useCombatStage } from '@/app/combatStage';
import { memberEffect } from '@/app/testing/views';
import { EncounterPanel } from './EncounterPanel';
import { resetCombatMemory } from './memory';
import { buildBeats, firstOfRun, gapAtBeat, PACE, type AnyEvent } from './playback';
import { contextFromPlayerView } from '@bxvtt/shared/text';
import { resetCombatUi } from './state';

const RUN_ON = { command_type: 'wait', until_pursuit_ends: true };

/** One round of a chase that goes on. */
const round = (number: number, gap = 20): AnyEvent =>
  ({
    event_type: 'pursuit',
    code: 'encounter.pursuit.round',
    visibility: 'player',
    round: number,
    gap_feet: gap,
  }) as unknown as AnyEvent;

const escaped = (number: number): AnyEvent[] =>
  [
    {
      event_type: 'pursuit',
      code: 'encounter.pursuit.escaped',
      visibility: 'player',
      round: number,
      gap_feet: 20,
    },
    { event_type: 'encounter_ended', code: 'encounter.ended', visibility: 'player', outcome: 'escaped' },
  ] as unknown as AnyEvent[];

function met(gap: number | null = null): { snapshot: Snapshot; game: GameState } {
  const snapshot = fixtureSnapshot('encounter', 'player');
  const { table, game } = snapshot;
  if (!table || !game?.view.encounter) throw new Error('The fixture has no encounter.');
  table.kind = 'no_referee';
  table.settings.party_control = 'anyone';
  Object.assign(game.view.encounter, { pursuit_gap_feet: gap, evade_rejections: {} });
  return { snapshot, game };
}

/** The game after a command: still in a chase with this gap, or out of the encounter. */
function after(game: GameState, steps: number, gap: number | null): GameState {
  const { encounter } = game.view;
  if (!encounter) throw new Error('No encounter.');
  return {
    ...game,
    revision: game.revision + steps,
    mode: gap === null ? 'exploring' : 'encounter',
    view: { ...game.view, encounter: gap === null ? null : { ...encounter, pursuit_gap_feet: gap } },
  };
}

const answer = (game: GameState, refusal?: string): CommandResult => ({
  accepted: refusal === undefined,
  rejections: refusal === undefined ? [] : [{ code: refusal, params: {} }],
  events: [],
  messages: [],
  mode: game.mode,
  ended: false,
  revision: game.revision,
  game,
});

const entry = (
  snapshot: Snapshot,
  game: GameState,
  step: number,
  command: string,
  events: AnyEvent[],
): GameEntry =>
  ({
    kind: 'game',
    seq: (snapshot.feed.entries.at(-1)?.seq ?? 0) + step,
    created_at: '2026-12-24T08:00:00Z',
    user_id: null,
    visibility: 'everyone',
    to: [],
    command_type: command,
    revision: game.revision + step,
    session_id: game.session_id,
    events,
    messages: [],
  }) as unknown as GameEntry;

const sent = (api: FakeApi) => api.sendCommand.mock.calls.map((call) => call[1]);
const choices = () => screen.queryByRole('list', { name: 'Encounter actions' });

function Light() {
  return <p data-testid="light">{usePartyLight().text}</p>;
}

/** The panel as the stage shows it, for as long as the shown mode is the encounter. */
function Host({ beside }: { beside?: ReactNode }) {
  const mode = useHeldMode();
  return (
    <ShownModeProvider mode={mode}>
      <ShownGameProvider>
        <p data-testid="modes">{`${useGameMode()} ${mode}`}</p>
        <Light />
        {beside}
        {mode === 'encounter' && <EncounterPanel />}
      </ShownGameProvider>
    </ShownModeProvider>
  );
}

async function run(api: FakeApi, snapshot: Snapshot) {
  const rendered = renderWithTable(<EncounterPanel />, { snapshot, api });
  await rendered.user.click(screen.getByRole('button', { name: 'Flee' }));
  await rendered.user.click(await screen.findByRole('option', { name: 'Run' }));
  return rendered;
}

beforeEach(() => {
  resetCombatMemory();
  resetCombatUi();
  useCombatStage.getState().reset?.();
});

describe('a flight', () => {
  it('flees, and runs on at the revision the flight left when a chase is on', async () => {
    const { snapshot, game } = met();
    const api = createFakeApi();
    api.sendCommand
      .mockResolvedValueOnce(answer(after(game, 1, 20)))
      .mockResolvedValueOnce(answer(after(game, 2, null)));
    await run(api, snapshot);
    await waitFor(() => expect(sent(api)).toEqual([{ command_type: 'evade', drop: 'none' }, RUN_ON]));
    expect(api.sendCommand.mock.calls[1]?.[2]).toBe(game.revision + 1);
  });

  it('sends nothing more when nobody follows', async () => {
    const { snapshot, game } = met();
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(answer(after(game, 1, null)));
    await run(api, snapshot);
    await act(async () => {});
    expect(sent(api)).toHaveLength(1);
  });

  it('sends nothing more after a refusal, and the choices stay', async () => {
    const { snapshot, game } = met();
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(answer(game, 'encounter.evade.no_food'));
    await run(api, snapshot);
    await waitFor(() => expect(choices()).toBeInTheDocument());
    expect(sent(api)).toHaveLength(1);
  });

  it.each([
    ['a friend has run on', (chased: GameState) => after(chased, 1, 40)],
    [
      'a save is back',
      (chased: GameState) => ({
        ...chased,
        session_id: 'ses_restored',
        game_number: (chased.game_number ?? 0) + 1,
      }),
    ],
  ])('sends nothing more once %s, and the choices are back', async (_what, next) => {
    const { snapshot, game } = met();
    const chased = after(game, 1, 20);
    const api = createFakeApi();
    let arrive: (result: CommandResult) => void = () => {};
    api.sendCommand.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
    const { store } = await run(api, snapshot);
    // The change comes on the table's connection before the answer to the flight does.
    act(() => store.getState().receiveGame(next(chased)));
    await act(async () => arrive(answer(chased)));
    expect(await screen.findByRole('button', { name: 'Keep running' })).toBeInTheDocument();
    expect(sent(api)).toHaveLength(1);
  });

  it.each([
    ['fails', () => Promise.reject(new Error('The server is gone.'))],
    ['is refused', (game: GameState) => Promise.resolve(answer(game, 'encounter.wait.no_pursuit'))],
  ])('gives the choices back when the second command %s', async (_how, second) => {
    const { snapshot, game } = met();
    const chased = after(game, 1, 20);
    const api = createFakeApi();
    api.sendCommand
      .mockResolvedValueOnce(answer(chased))
      .mockImplementationOnce(() => second(chased) as Promise<CommandResult>);
    const { store, user } = await run(api, snapshot);
    act(() => store.getState().receiveGame(chased));
    await waitFor(() => expect(sent(api)).toHaveLength(2));
    const keep = await screen.findByRole('button', { name: 'Keep running' });
    expect(screen.getByRole('button', { name: 'Turn and fight' })).toBeInTheDocument();
    // One press runs the rest.
    api.sendCommand.mockResolvedValueOnce(answer(after(game, 2, null)));
    await user.click(keep);
    await waitFor(() => expect(sent(api)[2]).toEqual(RUN_ON));
  });
});

describe('a command of a flight that gets no answer', () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());

  it.each([['the flight'], ['the running']])('gives the choices back when %s hangs', async (which) => {
    const { snapshot, game } = met();
    const chased = after(game, 1, 20);
    const api = createFakeApi();
    if (which === 'the running') api.sendCommand.mockResolvedValueOnce(answer(chased));
    api.sendCommand.mockReturnValueOnce(new Promise(() => {}));
    await run(api, snapshot);
    await waitFor(() => expect(sent(api)).toHaveLength(which === 'the running' ? 2 : 1));
    await act(() => vi.advanceTimersByTimeAsync(COMMAND_TIME_LIMIT_MS - 2000));
    expect(choices()).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(choices()).toBeInTheDocument();
    expect(await screen.findByText("The bxvtt server isn't responding")).toBeInTheDocument();
  });

  it.each([['the flight'], ['the running']])(
    'does nothing with an answer to %s that comes late',
    async (which) => {
      const { snapshot, game } = met();
      const chased = after(game, 1, 20);
      const api = createFakeApi();
      const running = which === 'the running';
      if (running) api.sendCommand.mockResolvedValueOnce(answer(chased));
      let arrive: (result: CommandResult) => void = () => {};
      api.sendCommand.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
      const { store } = await run(api, snapshot);
      await waitFor(() => expect(sent(api)).toHaveLength(running ? 2 : 1));
      await act(() => vi.advanceTimersByTimeAsync(COMMAND_TIME_LIMIT_MS));
      expect(choices()).toBeInTheDocument();
      // The server did apply it. The table's connection has the new game, and then the answer comes too.
      const next = running ? after(game, 2, 40) : chased;
      act(() => store.getState().receiveGame(next));
      expect(screen.queryByRole('button', { name: 'Flee' })).toBeNull();
      const before = store.getState();
      await act(async () => arrive(answer(next)));
      await act(() => vi.advanceTimersByTimeAsync(2000));
      expect(sent(api)).toHaveLength(running ? 2 : 1);
      expect(store.getState().game).toBe(before.game);
      expect(store.getState().feed).toBe(before.feed);
      expect(await screen.findAllByRole('button', { name: 'Keep running' })).toHaveLength(1);
    },
  );
});

describe('waiting', () => {
  it('lets one round pass outside a chase', async () => {
    const { snapshot, game } = met();
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(answer(after(game, 1, null)));
    const { user } = renderWithTable(<EncounterPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Wait' }));
    expect(sent(api)).toEqual([{ command_type: 'wait' }]);
  });
});

describe('the playback of a chase', () => {
  const rounds = (count: number) => Array.from({ length: count }, (_, i) => round(i + 2));

  it('has one short beat for each round', () => {
    const { game } = met(20);
    const beats = buildBeats([...rounds(4), round(6, 40), ...escaped(7)], contextFromPlayerView(game.view), {
      includeReferee: false,
      lookup: () => null,
    });
    expect(beats.slice(0, 5).map((beat) => beat.events)).toEqual([
      ...rounds(4).map((event) => [event]),
      [round(6, 40)],
    ]);
    expect(beats.slice(1, 5).map((beat) => beat.durationMs)).toEqual([
      PACE.chaseMs.same,
      PACE.chaseMs.same,
      PACE.chaseMs.same,
      PACE.chaseMs.changed,
    ]);
    // The rounds that say the same thing are read out once, and the distance is the beat's.
    expect([0, 1, 2, 3, 4].map((index) => firstOfRun(beats, index))).toEqual([0, 0, 0, 0, 4]);
    expect([0, 3, 4].map((index) => gapAtBeat(beats, index))).toEqual([20, 20, 40]);
  });

  function arrive(gap: number | null, events: AnyEvent[]) {
    const { snapshot, game } = met(20);
    const rendered = renderWithTable(<Host />, { snapshot, api: createFakeApi() });
    act(() => {
      rendered.store.getState().receiveGame(after(game, 1, gap));
      rendered.store.getState().receive({ type: 'feed', entry: entry(snapshot, game, 1, 'wait', events) });
    });
    return { ...rendered, snapshot, game };
  }

  it('keeps the encounter on screen, with no choices, until the viewer skips', async () => {
    const { user } = arrive(null, [...rounds(20), ...escaped(22)]);
    const skip = await screen.findByRole('button', { name: 'Skip' });
    expect(screen.getByTestId('modes')).toHaveTextContent('exploring encounter');
    expect(choices()).toBeNull();
    expect(screen.queryByText(/gets away from/)).toBeNull();
    await user.click(skip);
    await waitFor(() => expect(screen.getByTestId('modes')).toHaveTextContent('exploring exploring'));
  });

  it('keeps a torch that burns out in the chase alight until the chase has played', async () => {
    const { snapshot, game } = met(20);
    const { store, user } = renderWithTable(<Host />, { snapshot, api: createFakeApi() });
    const torch = memberEffect({
      character_id: game.view.party[0]?.id ?? '',
      kind: 'light',
      light_source: 'torch',
      remaining_rounds: 5,
    });
    const lit = { ...game, view: { ...game.view, effects: [torch] } };
    act(() => store.getState().receiveGame({ ...lit, revision: game.revision + 1 }));
    expect(screen.getByTestId('light')).toHaveTextContent('torch');
    const over = after(lit, 2, null);
    act(() => {
      const events = [...rounds(20), ...escaped(22)];
      store.getState().receive({ type: 'feed', entry: entry(snapshot, game, 2, 'wait', events) });
      store.getState().receiveGame({ ...over, view: { ...over.view, effects: [] } });
    });
    const skip = await screen.findByRole('button', { name: 'Skip' });
    expect(screen.getByTestId('light')).toHaveTextContent('torch');
    await user.click(skip);
    await waitFor(() => expect(screen.getByTestId('light')).toHaveTextContent('The party has no light.'));
  });

  it('never takes the Exhausted badge away once the chase has shown it', async () => {
    const { snapshot, game } = met(20);
    const shown: boolean[] = [];
    function Watch() {
      const { view } = useShownGame();
      const exhausted = view?.party[0]?.conditions.includes('exhausted') ?? false;
      useLayoutEffect(() => {
        shown.push(exhausted);
      });
      return null;
    }
    const { store } = renderWithTable(<Host beside={<Watch />} />, { snapshot, api: createFakeApi() });
    const over = after(game, 1, null);
    const tired = game.view.party.map((member) => ({
      ...member,
      conditions: [...member.conditions, 'exhausted'],
    })) as typeof game.view.party;
    const gained = game.view.party.map((member) => ({
      event_type: 'condition_gained',
      code: 'combat.condition.gained',
      visibility: 'player',
      target_id: member.id,
      condition: 'exhausted',
    })) as unknown as AnyEvent[];
    act(() => {
      store.getState().receiveGame({ ...over, view: { ...over.view, party: tired } });
      const events = [...rounds(3), ...gained, ...escaped(5)];
      store.getState().receive({ type: 'feed', entry: entry(snapshot, game, 1, 'wait', events) });
    });
    await screen.findByRole('button', { name: 'Skip' });
    await waitFor(() => expect(screen.getByTestId('modes')).toHaveTextContent('exploring exploring'), {
      timeout: 10_000,
    });
    expect(shown[0]).toBe(false);
    expect(shown.slice(shown.indexOf(true))).not.toContain(false);
    expect(shown.at(-1)).toBe(true);
  }, 15_000);

  it('gives the choices back when the chase stops early', async () => {
    const { user } = arrive(40, [...rounds(3), round(5, 40)]);
    const skip = await screen.findByRole('button', { name: 'Skip' });
    expect(choices()).toBeNull();
    await user.click(skip);
    expect(screen.getByRole('button', { name: 'Keep running' })).toBeInTheDocument();
    expect(screen.getByText('The pursuers are 40 feet behind')).toBeInTheDocument();
  });

  it('shows the number of a round and leaves its distance to the line above it', async () => {
    arrive(null, [...rounds(20), ...escaped(22)]);
    expect(await screen.findByText(/^Chase round \d+\.$/)).toBeInTheDocument();
    expect(screen.getByText(/^The pursuers are \d+ feet behind$/)).toBeInTheDocument();
    // A screen reader hears the round's sentence once, because it doesn't hear the line above change.
    expect(screen.getByText(/^The chase goes on/)).toHaveClass('visually-hidden');
  });

  it('ends when another game takes its place, as after a restore', async () => {
    const { store, game } = arrive(null, [...rounds(20), ...escaped(22)]);
    await screen.findByRole('button', { name: 'Skip' });
    act(() =>
      store.getState().receiveGame({ ...after(game, 0, null), session_id: 'ses_restored', revision: 1 }),
    );
    expect(screen.getByTestId('modes')).toHaveTextContent('exploring exploring');
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
  });
});
