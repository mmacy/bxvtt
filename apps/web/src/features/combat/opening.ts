/**
 * The battle without a grid that opens with the monsters' turns already played. The game resolves their free round inside
 * the command that starts the battle, so the board has no view from before it. This module rebuilds one from the entry,
 * and the board then plays the free round as it plays any other.
 */
import type { GameEntry, GameState } from '@bxvtt/shared/protocol';
import { useLayoutEffect, useState } from 'react';
import { markOpeningPlayed, useFeed, useGame, useTableId } from '@/app';
import { recordSnapshot, useCombatMemory, type CombatSnapshot } from './memory';
import type { AnyEvent } from './playback';
import { openingToPlay } from './tactical/playbackOpening';

/** Whether an entry's events open a battle and go on with what the monsters did: closing in, or attacking. */
export function opensWithFreeRound(events: readonly { event_type: string }[]): boolean {
  const start = events.findIndex((event) => event.event_type === 'battle_started');
  return (
    start !== -1 &&
    events
      .slice(start + 1)
      .some((event) => event.event_type === 'group_moved' || event.event_type === 'attack_rolled')
  );
}

/**
 * The party from before an entry that opened a battle, with no encounter, because the entry's own events state it. The
 * entry records the hit points of everyone whose sheet the players see. A companion's come from the referee's state, as
 * what is left plus the damage in the entry, no more than the maximum.
 */
export function snapshotBeforeOpening(tableId: string, entry: GameEntry, game: GameState): CombatSnapshot {
  const gained = new Map<string, Set<string>>();
  const died = new Set<string>();
  const damage = new Map<string, number>();
  for (const event of entry.events as readonly AnyEvent[]) {
    const id = typeof event.target_id === 'string' ? event.target_id : null;
    if (id === null) continue;
    if (event.event_type === 'condition_gained' && typeof event.condition === 'string')
      gained.set(id, (gained.get(id) ?? new Set()).add(event.condition));
    else if (event.event_type === 'death') died.add(id);
    else if (event.event_type === 'damage_dealt' && typeof event.amount === 'number')
      damage.set(id, (damage.get(id) ?? 0) + event.amount);
  }
  const without = (id: string, conditions: readonly string[]) =>
    conditions.filter(
      (condition) => gained.get(id)?.has(condition) !== true && !(condition === 'dead' && died.has(id)),
    );
  const { view, referee } = game;
  return {
    tableId,
    revision: entry.revision - 1,
    encounter: null,
    party: view.party.map((member) => ({
      ...member,
      ...entry.hit_points_before?.[member.id],
      conditions: without(member.id, member.conditions),
    })),
    companions: (view.companions ?? []).map((companion) => ({
      ...companion,
      conditions: without(companion.id, companion.conditions),
      dead: companion.dead && !died.has(companion.id),
    })),
    marching_order: view.marching_order,
    referee: referee
      ? {
          ...referee,
          party: {
            ...referee.party,
            members: referee.party.members.map((member) => {
              const lost = damage.get(member.id ?? '');
              return lost === undefined
                ? member
                : { ...member, current_hp: Math.min(member.max_hp, member.current_hp + lost) };
            }),
          },
        }
      : null,
  };
}

/** The newest game entry of the session, when it opened the battle that the game is in and nothing has happened since. */
function openingNow(feed: ReturnType<typeof useFeed>, game: GameState | null): GameEntry | null {
  const newest = feed.findLast((entry): entry is GameEntry => entry.kind === 'game');
  if (game === null || newest === undefined) return null;
  if (newest.session_id !== game.session_id || newest.revision !== game.revision) return null;
  return newest.events.some((event) => event.event_type === 'battle_started') ? newest : null;
}

/**
 * Lets the board play a battle's opening, whether the entry or the board comes first. This browser tab plays an opening
 * once, so a reload shows the battle as it stands.
 *
 * @returns The `seq` to play after when the board mounts with an opening to play, or `undefined`.
 */
export function useOpening(): number | undefined {
  const tableId = useTableId();
  const feed = useFeed();
  const game = useGame();
  const [afterSeq] = useState(() => {
    const entry = openingToPlay(
      feed,
      game?.session_id ?? null,
      game?.revision ?? null,
      (candidate) => candidate.events,
      opensWithFreeRound,
    );
    return entry === null ? undefined : entry.seq - 1;
  });
  const opening = openingNow(feed, game);
  useLayoutEffect(() => {
    if (opening === null || game === null) return;
    markOpeningPlayed(opening);
    // An encounter's panel has recorded the view from before a battle that began from an encounter.
    const known = useCombatMemory
      .getState()
      .snapshots.some((snap) => snap.tableId === tableId && snap.revision === opening.revision - 1);
    if (!known && opensWithFreeRound(opening.events))
      recordSnapshot(snapshotBeforeOpening(tableId, opening, game));
  }, [opening, game, tableId]);
  return afterSeq;
}
