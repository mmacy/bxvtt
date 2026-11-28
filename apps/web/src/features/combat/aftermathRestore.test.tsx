import type { FeedEntry } from '@bxvtt/shared/protocol';
import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useCombatStage } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { BATTLE_END_WAIT_MS, RestoreAftermath } from './Aftermath';
import { resetCombatMemory } from './memory';

/** The entry of a battle's last round, which the party won, at the given revision. */
function lastRound(snapshot: Snapshot, revision: number): FeedEntry {
  const last = snapshot.feed.entries.at(-1)?.seq ?? 0;
  const player = 'player' as const;
  return {
    seq: last + 1,
    created_at: '2026-11-28T05:20:00Z',
    user_id: null,
    visibility: 'everyone',
    to: [],
    kind: 'game',
    command_type: 'resolve_battle_round',
    revision,
    session_id: snapshot.game?.session_id ?? '',
    messages: [],
    events: [
      { event_type: 'battle_round', code: 'battle.round.started', visibility: player, round: 3 },
      { event_type: 'death', code: 'combat.death.died', visibility: player, target_id: 'monster-0002' },
      { event_type: 'battle_ended', code: 'battle.ended.victory', visibility: player },
      {
        event_type: 'monster_defeated',
        code: 'battle.monster.defeated',
        visibility: player,
        monster_id: 'monster-0002',
        template_id: 'goblin',
        outcome: 'slain',
        xp: 5,
      },
      { event_type: 'encounter_ended', code: 'encounter.ended', visibility: player, outcome: 'victory' },
    ] as never,
  };
}

function Slot() {
  return <>{useCombatStage((s) => s.aftermath)}</>;
}

describe('the summary of a battle that ended before this browser opened the table', () => {
  afterEach(() => {
    useCombatStage.getState().reset();
    resetCombatMemory();
  });

  it('shows at rest, with the last round ready to replay', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    snapshot.feed.entries.push(lastRound(snapshot, snapshot.game?.revision ?? 0));
    renderWithTable(
      <>
        <RestoreAftermath />
        <Slot />
      </>,
      { snapshot },
    );
    expect(await screen.findByRole('region', { name: 'The goblin is beaten' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Replay last round' })).toBeInTheDocument();
    // It doesn't play the round by itself, because a reload can't tell whether the viewer watched it.
    expect(screen.queryByRole('button', { name: 'Play' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument();
  });

  it('draws the range track from the battle as the server kept it, and none when the server has nothing', async () => {
    const battle = fixtureSnapshot('battle', 'player').game?.view;
    if (!battle?.encounter) throw new Error('The fixture has no battle.');
    for (const kept of [true, false]) {
      resetCombatMemory();
      const snapshot = fixtureSnapshot('exploring', 'player');
      const revision = snapshot.game?.revision ?? 0;
      snapshot.feed.entries.push(lastRound(snapshot, revision));
      const api = createFakeApi();
      api.getBattleEnd.mockResolvedValue(
        kept
          ? {
              end_revision: revision,
              revision: revision - 1,
              encounter: battle.encounter,
              party: battle.party,
            }
          : null,
      );
      const { unmount } = renderWithTable(
        <>
          <RestoreAftermath />
          <Slot />
        </>,
        { snapshot, api },
      );
      const summary = await screen.findByRole('region', { name: 'The goblin is beaten' });
      expect(within(summary).queryAllByRole('figure', { name: /^Battlefield/ })).toHaveLength(kept ? 1 : 0);
      unmount();
      useCombatStage.getState().reset();
    }
  });

  it('shows the summary without a track when the battle-end request hangs', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    snapshot.feed.entries.push(lastRound(snapshot, snapshot.game?.revision ?? 0));
    const api = createFakeApi();
    api.getBattleEnd.mockReturnValue(new Promise(() => {}));
    renderWithTable(
      <>
        <RestoreAftermath />
        <Slot />
      </>,
      { snapshot, api },
    );
    const summary = await screen.findByRole(
      'region',
      { name: 'The goblin is beaten' },
      { timeout: BATTLE_END_WAIT_MS + 1000 },
    );
    expect(within(summary).queryByRole('figure', { name: /^Battlefield/ })).toBeNull();
    expect(within(summary).getByRole('button', { name: 'Replay last round' })).toBeInTheDocument();
  });

  it('shows nothing once anyone has acted since the battle ended', () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    snapshot.feed.entries.push(lastRound(snapshot, (snapshot.game?.revision ?? 0) - 1));
    renderWithTable(
      <>
        <RestoreAftermath />
        <Slot />
      </>,
      { snapshot },
    );
    expect(useCombatStage.getState().aftermath).toBeNull();
  });
});
