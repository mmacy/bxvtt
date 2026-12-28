import type { FeedEntry } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useCombatStage } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { onHex, travelView } from '@/app/testing/views';
import { BATTLE_END_WAIT_MS, RestoreAftermath } from './Aftermath';
import { recordSnapshot, resetCombatMemory } from './memory';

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

/** A game entry with these events, after the snapshot's newest entry. */
function gameEntry(snapshot: Snapshot, revision: number, events: Array<Record<string, unknown>>): FeedEntry {
  return {
    seq: (snapshot.feed.entries.at(-1)?.seq ?? 0) + 1,
    created_at: '2026-11-28T05:20:00Z',
    user_id: null,
    visibility: 'everyone',
    to: [],
    kind: 'game',
    command_type: null,
    revision,
    session_id: snapshot.game?.session_id ?? '',
    messages: [],
    events: events.map((event) => ({ code: 'test', visibility: 'player', ...event })) as never,
  };
}

/** The exploring snapshot after an encounter whose battle opened with `opening` and that the referee broke off. */
function brokenOff(opening: Array<Record<string, unknown>>): Snapshot {
  const snapshot = fixtureSnapshot('exploring', 'player');
  const revision = snapshot.game?.revision ?? 0;
  snapshot.feed.entries.push(gameEntry(snapshot, revision - 2, [{ event_type: 'encounter_started' }]));
  snapshot.feed.entries.push(
    gameEntry(snapshot, revision - 1, [{ event_type: 'battle_started' }, ...opening]),
  );
  snapshot.feed.entries.push(
    gameEntry(snapshot, revision, [
      { event_type: 'battle_ended', code: 'battle.ended.fled' },
      { event_type: 'encounter_ended', outcome: 'departed' },
    ]),
  );
  return snapshot;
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

  it.each([
    ['a battle', 'evaded', true],
    ['a chase', 'escaped', false],
  ])(
    'after an escape from %s, it shows the rounds and the board only when they are of the escape',
    async (_what, outcome, shown) => {
      const snapshot = fixtureSnapshot('exploring', 'player');
      const revision = snapshot.game?.revision ?? 0;
      // The browser saw the battle, so the board can draw where the monsters stood.
      const battle = fixtureSnapshot('battle', 'player').game?.view;
      recordSnapshot({
        sessionId: snapshot.game?.session_id ?? '',
        revision: revision - 1,
        encounter: battle?.encounter ?? null,
        party: battle?.party ?? [],
        referee: null,
      });
      snapshot.feed.entries.push(gameEntry(snapshot, revision - 1, [{ event_type: 'encounter_started' }]));
      snapshot.feed.entries.push(
        gameEntry(snapshot, revision, [
          { event_type: 'battle_round', code: 'battle.round.started', round: 2 },
          {
            event_type: 'group_moved',
            code: 'battle.group.moved',
            group_id: 'group-0001',
            label: 'skeleton',
            label_plural: 'skeletons',
            count: 2,
            distance_feet: 30,
          },
          { event_type: 'battle_ended', code: 'battle.ended.fled' },
          { event_type: 'encounter_ended', code: 'encounter.ended', outcome },
        ]),
      );
      renderWithTable(
        <>
          <RestoreAftermath />
          <Slot />
        </>,
        { snapshot },
      );
      const summary = within(await screen.findByRole('region', { name: 'The party escapes' }));
      expect(summary.queryAllByText('2 rounds')).toHaveLength(shown ? 1 : 0);
      expect(summary.queryAllByText('Party line')).toHaveLength(shown ? 1 : 0);
      const replay = shown ? 'Replay last round' : 'Replay the chase';
      expect(summary.getByRole('button', { name: /^Replay/ })).toHaveTextContent(replay);
    },
  );

  it('stays while the party stands on the hex where it fought, and closes when the party marches on', async () => {
    const snapshot = onHex(fixtureSnapshot('exploring', 'player'), '0405');
    snapshot.feed.entries.push(lastRound(snapshot, snapshot.game?.revision ?? 0));
    const { store } = renderWithTable(
      <>
        <RestoreAftermath />
        <Slot />
      </>,
      { snapshot },
    );
    const summary = () => screen.queryByRole('region', { name: 'The goblin is beaten' });
    await waitFor(() => expect(summary()).toBeInTheDocument());
    const standOn = (at: string) =>
      act(() => {
        const { game } = store.getState();
        if (game === null) throw new Error('No game.');
        store.setState({ game: { ...game, view: { ...game.view, travel: travelView(at) } } });
      });
    standOn('0405');
    expect(summary()).toBeInTheDocument();
    standOn('0406');
    expect(summary()).not.toBeInTheDocument();
  });

  it('lists who deserted, who joined, and who left, each in a row', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const round = lastRound(snapshot, snapshot.game?.revision ?? 0);
    if (round.kind !== 'game') throw new Error('Not a game entry.');
    const person = (event_type: string, id: string, name: string, fields: Record<string, unknown>) => ({
      event_type,
      code: `session.party.${event_type}`,
      visibility: 'player',
      character_id: id,
      name,
      kind: 'retainer',
      ...fields,
    });
    round.events = [
      ...round.events,
      person('member_removed', 'character-0005', 'Hild', { reason: 'deserted', removed_with: null }),
      person('member_removed', 'character-0006', 'Mirel', {
        kind: 'companion',
        reason: 'removed',
        removed_with: null,
      }),
      person('member_added', 'character-0007', 'Garrick', {
        kind: 'companion',
        class_id: 'fighter',
        shown_class_id: null,
        level: 1,
        from_id: null,
        controller_id: null,
      }),
    ] as never;
    snapshot.feed.entries.push(round);
    renderWithTable(
      <>
        <RestoreAftermath />
        <Slot />
      </>,
      { snapshot },
    );
    const summary = await screen.findByRole('region', { name: 'The goblin is beaten' });
    const facts = within(summary)
      .getAllByRole('term')
      .map((term) => [term.textContent, term.nextElementSibling?.textContent]);
    expect(facts).toEqual(
      expect.arrayContaining([
        ['Deserted', 'Hild'],
        ['Joined', 'Garrick'],
        ['Left', 'Mirel'],
      ]),
    );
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
              companions: [],
              marching_order: battle.party.map((member) => member.id),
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

  it('shows nothing for a battle the referee broke off before a round resolved', () => {
    const api = createFakeApi();
    renderWithTable(
      <>
        <RestoreAftermath />
        <Slot />
      </>,
      { snapshot: brokenOff([]), api },
    );
    expect(api.getBattleEnd).not.toHaveBeenCalled();
    expect(useCombatStage.getState().aftermath).toBeNull();
  });

  it('shows the summary of a battle broken off after the monsters struck in their free round', async () => {
    const struck = [
      { event_type: 'attack_rolled', attacker_id: 'monster-0001', defender_id: 'character-0001' },
    ];
    renderWithTable(
      <>
        <RestoreAftermath />
        <Slot />
      </>,
      { snapshot: brokenOff(struck) },
    );
    await waitFor(() => expect(useCombatStage.getState().aftermath).not.toBeNull());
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
