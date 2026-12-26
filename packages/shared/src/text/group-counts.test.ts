import { describe, expect, it } from 'vitest';
import {
  advanceGroupCounts,
  describeGameEntry,
  emptyContext,
  entryGroupCounts,
  extendContextWithEntryNames,
  withGroupCounts,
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
      "The goblin's morale breaks.",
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
      "The goblins' morale breaks.",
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

  it('counts a troll again when it gets back up', () => {
    const trolls = { label: 'troll', label_plural: 'trolls' };
    const entry: GameEntryLike = {
      command_type: 'resolve_battle_round',
      events: [
        event('group_moved', 'battle.group.moved', { group_id: 'group-0001', distance_feet: 20 }),
        event('monster_revived', 'effects.regeneration.revived', { target_id: 'monster-0001' }),
        event('group_moved', 'battle.group.moved', { group_id: 'group-0001', distance_feet: 10 }),
      ],
      names: {
        members,
        groups: { 'group-0001': { ...trolls, count: 2, size: 2, count_before: 1 } },
        monsters: {
          'monster-0001': { ...trolls, name: 'Troll 1', group_id: 'group-0001', defeated_before: true },
        },
        items: {},
      },
    };
    expect(texts(entry)).toEqual([
      'The troll is now 20 feet away.',
      'Troll 1 gets back up.',
      'The trolls are now 10 feet away.',
    ]);
  });

  it('moves the monsters a split takes into their new group at the event that names it', () => {
    const start = {
      alive: { 'group-0001': 3 },
      monsterGroups: { 'monster-0001': 'group-0001', 'monster-0002': 'group-0001' },
      moves: { 'monster-0002': 'group-0002' },
    };
    const death = (id: string) => event('death', 'combat.death.died', { target_id: id });
    const before = advanceGroupCounts(start, [death('monster-0003')]);
    expect(before).toBe(start);
    const split = advanceGroupCounts(start, [
      event('monster_fled', 'battle.side.fled', { group_id: 'group-0002' }),
    ]);
    expect(split.alive).toEqual({ 'group-0001': 2, 'group-0002': 1 });
    // A death after the split comes off the new group.
    expect(advanceGroupCounts(split, [death('monster-0002')]).alive).toEqual({
      'group-0001': 2,
      'group-0002': 0,
    });
    // A fled event for a group that no split makes moves nobody.
    expect(
      advanceGroupCounts(start, [event('monster_fled', 'battle.side.fled', { group_id: 'group-0001' })]),
    ).toBe(start);
  });

  it('reads the old group of a split by the ones who stayed', () => {
    const entry: GameEntryLike = {
      command_type: 'resolve_battle_round',
      events: [
        event('monster_fled', 'battle.side.fled', { group_id: 'group-0002' }),
        event('group_moved', 'battle.group.moved', { group_id: 'group-0001', distance_feet: 10 }),
      ],
      names: {
        members,
        groups: {
          'group-0001': { ...goblins, count: 1, size: 2, count_before: 2 },
          'group-0002': { ...goblins, count: 1, size: 1 },
        },
        monsters: {
          'monster-0002': { ...goblins, name: 'Goblin 2', group_id: 'group-0001', group_after: 'group-0002' },
        },
        items: {},
      },
    };
    expect(texts(entry)).toEqual(["The goblin's morale breaks.", 'The goblin is now 10 feet away.']);
  });

  it('knows the group of each monster when the encounter is gone, and moves it when the group splits', () => {
    const zombies = { label: 'zombie', label_plural: 'zombies' };
    const names = {
      members,
      groups: {
        'group-0001': { ...goblins, count_before: 2, size: 2 },
        'group-0002': { ...zombies, count_before: 1, size: 1 },
        'group-0003': goblins,
      },
      monsters: {
        'monster-0001': { ...goblins, name: 'Goblin 1', group_id: 'group-0001' },
        'monster-0002': { ...goblins, name: 'Goblin 2', group_id: 'group-0001', group_after: 'group-0003' },
        'monster-0003': { ...zombies, name: 'Zombie', group_id: 'group-0002' },
      },
      items: {},
    };
    const roll = event('tactical_initiative_rolled', 'combat.initiative.rolled', {
      mode: 'side',
      order: ['monster-0001', 'character-0001', 'monster-0003'],
      fixed: [{ key: 'monster-0003', place: 'last' }],
      entries: [{ key: 'party', rolls: [2], modifier: 0, total: 2 }, { key: 'monsters' }],
      winner: 'monsters',
      unseen: [],
    });
    const entry: GameEntryLike = { command_type: 'declare_tactical_round', events: [roll], names };
    expect(texts(entry)).toEqual(["The goblins win initiative. A zombie doesn't roll for initiative."]);
    const named = extendContextWithEntryNames(emptyContext(), names);
    expect(named.monsters['monster-0002']?.groupId).toBe('group-0001');
    const counts = entryGroupCounts(names);
    if (counts === undefined) throw new Error('The entry has no counts.');
    const after = advanceGroupCounts(counts, [
      event('monster_fled', 'battle.side.fled', { group_id: 'group-0003' }),
    ]);
    expect(withGroupCounts(named, after).monsters['monster-0002']?.groupId).toBe('group-0003');
  });

  it('has no counts for an entry without them', () => {
    expect(entryGroupCounts(undefined)).toBeUndefined();
    expect(entryGroupCounts(round(closeThenDeath, { after: 1, size: 2 }).names)).toBeUndefined();
  });
});

describe('two groups of goblins that roll initiative, after a reload', () => {
  const roll = event('initiative_rolled', 'combat.initiative.rolled', {
    mode: 'individual',
    order: ['group-0001', 'group-0002', 'character-0001'],
    entries: [
      { key: 'group-0001', rolls: [3], modifier: 0, total: 3 },
      { key: 'group-0002', rolls: [4], modifier: 0, total: 4 },
      { key: 'character-0001', rolls: [1], modifier: 0, total: 1 },
    ],
    fixed: [],
  });
  /** The detail of the roll, from the names that the round's entry recorded for the creatures in its events. */
  const detail = (
    counts: [before: number, size: number][],
    monsters: Record<string, { name: string; group_id: string; defeated_before?: boolean }>,
  ) =>
    describeGameEntry(
      {
        command_type: 'resolve_battle_round',
        events: [roll],
        names: {
          members,
          groups: Object.fromEntries(
            counts.map(([before, size], index) => [
              `group-000${index + 1}`,
              { ...goblins, count: before, count_before: before, size },
            ]),
          ),
          monsters: Object.fromEntries(
            Object.entries(monsters).map(([id, monster]) => [id, { ...goblins, ...monster }]),
          ),
          items: {},
        },
      } as GameEntryLike,
      emptyContext(),
      { only: 'player' },
    )[0]?.detail;
  const one = { name: 'Goblin 1', group_id: 'group-0001' };
  const two = { name: 'Goblin 2', group_id: 'group-0001' };
  const three = { name: 'Goblin 3', group_id: 'group-0002' };
  const numbered =
    'The first group of goblins rolled 3. The second group of goblins rolled 4. Fighter 1 rolled 1.';

  it('credits a group’s roll to the group, and not to the one creature of it that the round names', () => {
    expect(
      detail(
        [
          [2, 2],
          [2, 2],
        ],
        { 'monster-0001': one, 'monster-0003': three },
      ),
    ).toBe(numbered);
  });

  it('names the one creature that was alive, and never one that was down', () => {
    const survivor: [number, number][] = [
      [1, 2],
      [1, 1],
    ];
    const named = 'Goblin 2 rolled 3. Goblin 3 rolled 4. Fighter 1 rolled 1.';
    const down = { ...one, defeated_before: true };
    expect(detail(survivor, { 'monster-0001': down, 'monster-0002': two, 'monster-0003': three })).toBe(
      named,
    );
    expect(detail(survivor, { 'monster-0002': two, 'monster-0003': three })).toBe(named);
    expect(detail(survivor, { 'monster-0001': down, 'monster-0003': three })).toBe(numbered);
    expect(detail(survivor, { 'monster-0002': two })).toBe(numbered);
  });
});
