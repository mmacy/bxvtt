import { describe, expect, it } from 'vitest';
import {
  advanceGroupCounts,
  describeGameEntry,
  emptyContext,
  entryGroupCounts,
  type GameEntryLike,
} from './index';

const goblins = { label: 'goblin', label_plural: 'goblins' };

/** A player event as bxapi sends it. */
function event(event_type: string, code: string, fields: Record<string, unknown> = {}) {
  return { event_type, code, visibility: 'player', ...fields };
}

/** The player's lines for a battle round entry. */
function texts(entry: GameEntryLike): string[] {
  return describeGameEntry(entry, emptyContext(), { only: 'player' }).map((line) => line.text);
}

const members = { 'character-0001': 'Fighter 1', 'character-0002': 'Fighter 2' };

/**
 * Builds the round entries from the seeds the play test reproduced on builtin-barrow: the group's counts before
 * and after the round, and whether each monster carries its group.
 */
function round(
  events: GameEntryLike['events'],
  counts: { before?: number; after?: number; size: number },
): GameEntryLike {
  const group = {
    ...goblins,
    ...(counts.after === undefined ? {} : { count: counts.after }),
    size: counts.size,
    ...(counts.before === undefined ? {} : { count_before: counts.before }),
  };
  const monster = (name: string) => ({
    ...goblins,
    name,
    ...(counts.before === undefined ? {} : { group_id: 'group-0001' }),
  });
  return {
    command_type: 'resolve_battle_round',
    events,
    names: {
      members,
      groups: { 'group-0001': group },
      monsters: { 'monster-0001': monster('Goblin 1'), 'monster-0002': monster('Goblin 2') },
      items: {},
    },
  };
}

// Seed 13, round 1: both goblins close to 10', and Goblin 1 dies later in the round.
const closeThenDeath = [
  event('group_moved', 'battle.group.moved', { group_id: 'group-0001', distance_feet: 10 }),
  event('member_moved', 'battle.member.moved', {
    character_id: 'character-0001',
    move: 'close',
    group_id: 'group-0001',
    distance_feet: 5,
  }),
  event('death', 'combat.death.died', { target_id: 'monster-0001' }),
  event('member_moved', 'battle.member.moved', {
    character_id: 'character-0002',
    move: 'close',
    group_id: 'group-0001',
    distance_feet: 5,
  }),
];

// Seed 6, round 3: Goblin 1 died in an earlier round, Goblin 2 runs, and the fighters slay it.
const loneGoblinRuns = [
  event('monster_fled', 'battle.side.fled', { group_id: 'group-0001' }),
  event('group_moved', 'battle.group.moved', { group_id: 'group-0001', distance_feet: 80 }),
  event('death', 'combat.death.died', { target_id: 'monster-0002' }),
];

// Seed 1, the last round: Goblin 2, the one left, gets away.
const loneGoblinEscapes = [
  event('group_moved', 'battle.group.moved', { group_id: 'group-0001', distance_feet: 125 }),
  event('monster_escaped', 'battle.side.escaped', { group_id: 'group-0001' }),
  event('monster_defeated', 'battle.monster.defeated', {
    monster_id: 'monster-0002',
    template_id: 'goblin',
    outcome: 'routed',
    xp: 5,
  }),
];

describe('group counts through a round', () => {
  it('names two goblins as two until one of them dies', () => {
    expect(texts(round(closeThenDeath, { before: 2, after: 1, size: 2 }))).toEqual([
      'The goblins are now 10 feet away.',
      'Fighter 1 closes in to 5 feet from the goblins.',
      'Goblin 1 dies.',
      'Fighter 2 closes in to 5 feet from the goblin.',
    ]);
  });

  it('names a lone goblin as one when it runs and dies', () => {
    expect(texts(round(loneGoblinRuns, { before: 1, size: 2 }))).toEqual([
      'The goblin breaks and runs.',
      'The goblin is now 80 feet away.',
      'Goblin 2 dies.',
    ]);
  });

  it('names a lone goblin as one when it escapes', () => {
    expect(texts(round(loneGoblinEscapes, { before: 1, size: 2 })).slice(0, 2)).toEqual([
      'The goblin is now 125 feet away.',
      'The goblin escapes.',
    ]);
  });

  it('reads an entry stored before the server recorded the counts as it did before', () => {
    // These are the lines the feed showed for the same rounds before the fix, from the counts after the round.
    expect(texts(round(closeThenDeath, { after: 1, size: 2 }))).toEqual([
      'The goblin is now 10 feet away.',
      'Fighter 1 closes in to 5 feet from the goblin.',
      'Goblin 1 dies.',
      'Fighter 2 closes in to 5 feet from the goblin.',
    ]);
    expect(texts(round(loneGoblinRuns, { size: 2 }))).toEqual([
      'The goblins break and run.',
      'The goblins are now 80 feet away.',
      'Goblin 2 dies.',
    ]);
  });

  it('counts each monster once, and only a monster of a counted group', () => {
    const start = { alive: { 'group-0001': 2 }, monsterGroups: { 'monster-0001': 'group-0001' } };
    const death = (id: string) => event('death', 'combat.death.died', { target_id: id });
    const after = advanceGroupCounts(start, [
      death('monster-0001'),
      death('monster-0001'),
      death('monster-0009'),
    ]);
    expect(after.alive).toEqual({ 'group-0001': 1 });
    expect(advanceGroupCounts(start, [])).toBe(start);
  });

  it('has no counts for an entry without them', () => {
    expect(entryGroupCounts(undefined)).toBeUndefined();
    expect(entryGroupCounts(round(closeThenDeath, { after: 1, size: 2 }).names)).toBeUndefined();
  });
});
