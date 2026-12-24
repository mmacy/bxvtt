/** An encounter and a battle for a person alone: focus, one place for each fact, and what the end of a game takes away. */
import type { GameEntry } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { ShortcutLayer } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { useCombatStage } from '@/app/combatStage';
import { ActionBar } from '@/ui';
import { BattleBoard } from './BattleBoard';
import { CombatActions } from './CombatActions';
import { MeetingAnnouncer } from './encounterEnd';
import { EncounterPanel } from './EncounterPanel';
import { acceptAll } from './judge.fixtures';
import { resetJudgements } from './judge';
import { resetCombatMemory } from './memory';
import { afterTheMove } from './model';
import { resetQuickActions } from './quick';
import { resetCombatUi } from './state';
import { openingFrom } from './useEncounterCommands';

function alone(name: 'battle' | 'encounter'): Snapshot {
  const snapshot = fixtureSnapshot(name, 'player');
  const { table, game } = snapshot;
  if (!table || !game) throw new Error('The fixture has no game.');
  table.kind = 'no_referee';
  table.settings.party_control = 'anyone';
  table.members = table.members.filter((member) => member.user_id === snapshot.user?.id);
  game.seats = game.seats.map((seat) => ({ ...seat, user_id: snapshot.user?.id ?? null }));
  return snapshot;
}

function fakeApi() {
  const api = createFakeApi();
  api.previewCandidates.mockImplementation(async (_tableId, candidates) => acceptAll(candidates));
  api.checkDeclaration.mockResolvedValue({ revision: 0, accepted: true, unavailable: false });
  api.rules.mockResolvedValue({ abilities: [] } as never);
  return api;
}

/** An entry with no events that follows the fixture's feed. */
function entryAfter(snapshot: Snapshot, over: Partial<GameEntry> = {}): GameEntry {
  return {
    kind: 'game',
    seq: (snapshot.feed.entries.at(-1)?.seq ?? 0) + 1,
    created_at: '2026-12-23T08:00:00Z',
    user_id: snapshot.user?.id ?? null,
    visibility: 'everyone',
    to: [],
    command_type: 'wait',
    revision: (snapshot.game?.revision ?? 0) + 1,
    session_id: snapshot.game?.session_id ?? '',
    events: [],
    messages: [],
    ...over,
  };
}

beforeEach(() => {
  resetCombatMemory();
  resetCombatUi();
  resetJudgements();
  resetQuickActions();
  useCombatStage.getState().reset?.();
});

describe('declaring from the keyboard', () => {
  it('opens the first member’s choices on one that works, with A or with Shift+A', async () => {
    for (const keys of ['a', '{Shift>}A{/Shift}']) {
      const { user, unmount } = renderWithTable(
        <>
          <BattleBoard />
          <ActionBar aria-label="Party actions">
            <CombatActions />
          </ActionBar>
          <ShortcutLayer />
        </>,
        { snapshot: alone('battle'), api: fakeApi() },
      );
      await user.keyboard(keys);
      const choices = await screen.findByRole('region', { name: /^Declare for / });
      await waitFor(() => {
        const active = document.activeElement;
        expect(choices).toContainElement(active as HTMLElement);
        expect(active?.tagName).toBe('BUTTON');
        expect(active).not.toHaveAttribute('aria-disabled', 'true');
      });
      unmount();
      resetCombatUi();
    }
  });
});

describe('a result beside the story', () => {
  it('is only read out, and has no strip', async () => {
    const snapshot = alone('encounter');
    const { store } = renderWithTable(<EncounterPanel docked />, { snapshot, api: fakeApi() });
    act(() => {
      store.getState().receive({ type: 'feed', entry: entryAfter(snapshot) });
    });
    await waitFor(() =>
      expect(screen.getAllByRole('status').map((node) => node.textContent)).not.toEqual(['']),
    );
    expect(screen.queryByRole('button', { name: /^(Replay|Skip|Pause)/ })).not.toBeInTheDocument();
  });
});

describe('a chase', () => {
  function chase(): Snapshot {
    const snapshot = alone('encounter');
    const encounter = snapshot.game?.view.encounter;
    const [group] = encounter?.groups ?? [];
    if (!encounter || !group) throw new Error('The fixture has no encounter.');
    encounter.pursuit_gap_feet = 40;
    group.pursuing = true;
    group.distance_feet = 40;
    return snapshot;
  }

  it('states the distance once and has one main button', () => {
    renderWithTable(<EncounterPanel docked />, { snapshot: chase(), api: fakeApi() });
    const panel = screen.getByRole('region', { name: 'Encounter' });
    expect(within(panel).getAllByText(/\b40 feet\b/)).toHaveLength(1);
    expect(within(panel).getByRole('button', { name: /^Keep running/ }).className).toMatch(/primary/);
    expect(within(panel).getByRole('button', { name: 'Turn and fight' }).className).not.toMatch(/primary/);
  });
});

describe('the opening of an encounter', () => {
  it('has the surprise until a round has passed', () => {
    const snapshot = alone('encounter');
    const met = entryAfter(snapshot, {
      clock_rounds: 40,
      events: [
        { event_type: 'encounter_started', monsters_surprised: true, party_surprised: false },
      ] as never,
    });
    expect(openingFrom([met]).monstersSurprised).toBe(true);
    const next = { ...entryAfter(snapshot), seq: met.seq + 1, revision: met.revision + 1 };
    expect(openingFrom([met, { ...next, clock_rounds: 40 }]).monstersSurprised).toBe(true);
    const after = { ...next, clock_rounds: 41 };
    expect(openingFrom([met, after]).monstersSurprised).toBe(false);
  });
});

describe('the meeting, read out', () => {
  it('waits for no game state, and goes when the encounter is over', () => {
    const snapshot = alone('encounter');
    const met = snapshot.game;
    const exploring = fixtureSnapshot('exploring', 'player').game;
    if (!met || !exploring) throw new Error('The fixture has no game.');
    snapshot.game = { ...exploring, session_id: met.session_id };
    const { store, container } = renderWithTable(<MeetingAnnouncer />, { snapshot, api: fakeApi() });
    const entry = entryAfter(snapshot, {
      events: [
        { event_type: 'encounter_started', code: 'encounter.started', monster_name: 'goblin', count: 2 },
      ] as never,
    });
    const read = () => container.querySelector('[aria-live="polite"]')?.textContent ?? '';
    const receive = (message: Parameters<ReturnType<typeof store.getState>['receive']>[0]) =>
      act(() => store.getState().receive(message));
    receive({ type: 'feed', entry });
    // Another entry, such as an autosave's, can come before the game that has the encounter.
    receive({ type: 'feed', entry: { ...entryAfter(snapshot), seq: entry.seq + 1 } });
    expect(read()).toMatch(/goblin/);
    receive({ type: 'game', game: { ...met, revision: entry.revision + 1 } });
    expect(read()).toMatch(/goblin/);
    receive({
      type: 'game',
      game: { ...exploring, session_id: met.session_id, revision: entry.revision + 2 },
    });
    expect(read()).toBe('');
  });
});

describe('a target out of reach', () => {
  const reach = 'The goblins are 35 feet away.';
  const refusal = (code: string) => ({ code, params: { distance_feet: 35 } });
  const tooFar = refusal('combat.attack.out_of_reach');
  it('says that the distance is the one after the move, only for a member who closes in', () => {
    expect(afterTheMove(tooFar, reach, { move: 'close' }, 55)).toBe(
      'After closing in, the goblins are 35 feet away.',
    );
    expect(afterTheMove(tooFar, reach, { move: null }, 35)).toBe(reach);
    expect(afterTheMove(refusal('combat.attack.reload'), reach, { move: 'close' }, 55)).toBe(reach);
  });

  it('says it of a thrown weapon that is out of range too', () => {
    const range = 'Corwin is 35 feet from the target, out of range for that weapon.';
    const outOfRange = refusal('combat.attack.out_of_range');
    expect(afterTheMove(outOfRange, range, { move: 'close' }, 80)).toBe(`After closing in, ${range}`);
    expect(afterTheMove(outOfRange, range, { move: null }, 80)).toBe(range);
  });

  it('leaves the move out for a member who gets no closer, and where the refusal or the view has no distance', () => {
    expect(afterTheMove(tooFar, reach, { move: 'close' }, null)).toBe(reach);
    expect(afterTheMove(tooFar, reach, { move: 'close' }, 35)).toBe(reach);
    expect(afterTheMove(refusal('combat.attack.out_of_range'), reach, { move: 'close' }, 35)).toBe(reach);
    const bare = { code: 'combat.attack.out_of_range', params: {} };
    expect(afterTheMove(bare, 'The target is out of range.', { move: 'close' }, 80)).toBe(
      'The target is out of range.',
    );
  });
});

describe('a battle whose game gives way to a restored save', () => {
  it('keeps the entries of the game left behind out of the next encounter’s end', () => {
    const snapshot = alone('encounter');
    const { game } = snapshot;
    const exploring = fixtureSnapshot('exploring', 'player').game;
    if (!game || !exploring) throw new Error('The fixture has no game.');
    // The feed has the first game's entries, with higher revisions than the restored game has reached.
    game.session_id = 'restored-game';
    game.revision = 2;
    const { store, unmount } = renderWithTable(<EncounterPanel />, { snapshot, api: fakeApi() });
    act(() =>
      store
        .getState()
        .receive({ type: 'game', game: { ...exploring, session_id: 'restored-game', revision: 3 } }),
    );
    act(() => unmount());
    expect(useCombatStage.getState().aftermath).toBeNull();
    act(() =>
      store.getState().receive({
        type: 'feed',
        entry: entryAfter(snapshot, {
          revision: 3,
          session_id: 'restored-game',
          events: [{ event_type: 'encounter_ended', code: 'encounter.ended', outcome: 'parley' }] as never,
        }),
      }),
    );
    expect(useCombatStage.getState().aftermath).toBeNull();
  });

  it('opens no summary, so nothing covers the map', () => {
    const snapshot = alone('battle');
    const exploring = fixtureSnapshot('exploring', 'player').game;
    if (!exploring) throw new Error('The fixture has no game.');
    for (const [session, opens] of [
      ['another-game', false],
      [snapshot.game?.session_id ?? '', true],
    ] as const) {
      const { store, unmount } = renderWithTable(<BattleBoard />, { snapshot, api: fakeApi() });
      // A restored game counts its revisions from 0.
      const revision = opens ? (snapshot.game?.revision ?? 0) + 1 : 0;
      act(() => {
        store.getState().receive({ type: 'game', game: { ...exploring, session_id: session, revision } });
        if (opens)
          store.getState().receive({
            type: 'feed',
            entry: entryAfter(snapshot, {
              events: [{ event_type: 'battle_ended', code: 'battle.ended.victory' }] as never,
            }),
          });
      });
      act(() => unmount());
      expect(useCombatStage.getState().aftermath !== null).toBe(opens);
      act(() => useCombatStage.setState({ aftermath: null }));
    }
  });
});
