import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EncounterView, MemberView } from '@bxvtt/shared/bxapi';
import type {
  DeclarationBody,
  FeedEntry,
  GameEntry,
  GameState,
  StartGameRequest,
} from '@bxvtt/shared/protocol';
import { contextFromPlayerView, extendContextWithEntryNames } from '@bxvtt/shared/text';
import {
  buildBeats,
  trackFromView,
  trackStates,
  sightChanges,
  type AnyEvent,
  type TrackState,
} from '../../web/src/features/combat/playback';
import type { TestServer, TestUser } from './helpers';
import { createFromRoll, createTable, createUser, startServer } from './helpers';

/**
 * The battle board's playback against the real engine (mmacy/bxvtt#119). The web client's reducer starts from the
 * player view before a round, or from the opening command's events, and applies only what the round's events
 * state, beat by beat, as the board plays them. After the opening and after every round, its board must equal the
 * player view on advances, group distances, ranks, each group's front rank, every member distance, and each group's
 * monsters.
 *
 * The sweep is osrlib's (`tests/test_battle_ranks.py`, `SWEEP_SEEDS`) played through bxvtt's routes: 24 seeds, up
 * to 4 rounds each, Hild and Osric (fighters), Nim (thief), and Wren (magic-user) with no gear, goblins spawned by
 * the referee, the 10' corridor (width 2) for even seeds and the hall two cells square (width 4) for odd ones, and
 * the same declarations. bxvtt rolls its characters, so their scores and hit points are the rolls', not osrlib's.
 */

const SWEEP_SEEDS = Array.from({ length: 24 }, (_, i) => i);
const SWEEP_ROUNDS = 4;

/** The corridor and the hall of osrlib's positions fixtures, as adventure documents. */
async function adventures(): Promise<Record<string, string>> {
  const base = JSON.parse(
    await readFile(new URL('fixtures/bundled-rules.adventure.json', import.meta.url), 'utf8'),
  ) as { payload: Record<string, unknown> };
  const open = { kind: 'open', door: null };
  const level = (
    width: number,
    height: number,
    edges: Record<string, unknown>,
    cells: number[][] | null,
  ) => ({
    number: 1,
    width,
    height,
    edges,
    areas: cells
      ? [
          {
            id: 'hall',
            name: 'Hall',
            description: 'A bare hall.',
            cells,
            encounter: null,
            features: [],
            trap: null,
            treasure: null,
          },
        ]
      : [],
    features: [],
    transitions: [],
    entrance: [0, 0],
    guidance: '',
  });
  const document = (name: string, lvl: unknown) =>
    JSON.stringify({
      ...base,
      payload: {
        ...base.payload,
        name,
        town: { ...(base.payload.town as Record<string, unknown>), travel_turns: { crypt: 1 } },
        dungeons: [{ id: 'crypt', name: 'Crypt', levels: [lvl] }],
        triggers: [],
        quests: [],
      },
    });
  const hall = level(2, 2, { '1,0:west': open, '1,1:west': open, '0,1:north': open, '1,1:north': open }, [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ]);
  return {
    'corridor.json': document('Corridor', level(2, 1, { '1,0:west': open }, null)),
    'hall.json': document('Hall', hall),
    // The same hall in daylight, so the party sees every group in it.
    'lit-hall.json': document('Lit hall', { ...hall, light: 'daylight' }),
  };
}

/** The parts of the player view a board draws, as osrlib's sweep compares them. */
function asView(encounter: EncounterView) {
  return {
    advance_feet: { ...encounter.advance_feet },
    distance_feet: Object.fromEntries(encounter.groups.map((g) => [g.id, g.distance_feet])),
    ranks: encounter.ranks,
    front_rank: encounter.front_rank,
    group_front_rank: Object.fromEntries(encounter.groups.map((g) => [g.id, g.front_rank])),
    member_distance_feet: Object.fromEntries(
      encounter.groups.map((g) => [g.id, { ...g.member_distance_feet }]),
    ),
    members: Object.fromEntries(encounter.groups.map((g) => [g.id, g.members.map((m) => m.id)])),
  };
}

/** The same parts of the board the reducer built. A member's distance to a group is its distance less their advance. */
function asBoard(track: TrackState) {
  const advances: Record<string, number> = {};
  for (const id of track.memberOrder) {
    const advance = track.members[id]?.advance;
    if (advance !== null && advance !== undefined) advances[id] = advance;
  }
  const groups = track.groupOrder.flatMap((id) => {
    const group = track.groups[id];
    return group ? [group] : [];
  });
  return {
    advance_feet: advances,
    distance_feet: Object.fromEntries(groups.map((g) => [g.id, g.distance])),
    ranks: track.ranks ?? [],
    front_rank: track.partyFrontRank ?? [],
    group_front_rank: Object.fromEntries(groups.map((g) => [g.id, g.frontRank])),
    member_distance_feet: Object.fromEntries(
      groups.map((g) => [
        g.id,
        Object.fromEntries(Object.entries(advances).map(([id, advance]) => [id, g.distance - advance])),
      ]),
    ),
    members: Object.fromEntries(groups.map((g) => [g.id, g.memberIds ?? []])),
  };
}

/**
 * The board after a feed entry plays, as the battle board builds it: the player's copy of the entry's events, cut into
 * beats, applied beat by beat from the view before the command. A command between rounds, such as a referee's spawn
 * or blow, states what it changes in its own events (osrlib 2.18.0), so it plays the same way as a round. A group that
 * comes into sight or goes out of it takes its conditions from the view after the command, as the client's
 * `sightChanges` has it.
 */
function played(
  entry: GameEntry,
  before: { encounter: EncounterView | null; party: readonly MemberView[] },
  game: GameState,
): TrackState {
  const groups = before.encounter?.groups ?? [];
  const known = new Map(groups.flatMap((g) => g.members.map((m): [string, string] => [m.id, g.id])));
  const lookup = (id: string) => known.get(id) ?? null;
  const ctx = extendContextWithEntryNames(contextFromPlayerView(game.view), entry.names);
  const beats = buildBeats(entry.events as AnyEvent[], ctx, {
    includeReferee: false,
    messages: entry.messages,
    lookup,
  });
  const start = trackFromView(before.encounter, before.party);
  const sighted = sightChanges(before.encounter, game.view.encounter ?? null);
  return trackStates(start, beats, lookup, sighted).at(-1) ?? start;
}

/** JSON with every object's keys sorted, so two boards compare by content and not by key order. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)),
        )
      : v,
  );
}

function isGame(entry: FeedEntry): entry is GameEntry {
  return entry.kind === 'game';
}

describe('the battle board plays a round back to the view after it (mmacy/bxvtt#119)', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let tableId: string;

  beforeAll(async () => {
    server = await startServer({}, await adventures());
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    tableId = (await createTable(referee, [alice], 'Sweep')).id;
    await referee.client.updateTable(tableId, { settings: { auto_resolve: false } });
    const roster = [
      ['Hild', 'fighter', 11],
      ['Osric', 'fighter', 12],
      ['Nim', 'thief', 13],
      ['Wren', 'magic_user', 14],
    ] as const;
    for (const [name, classId, seed] of roster) {
      const character = await createFromRoll(
        alice,
        {
          name,
          class_id: classId,
          alignment: 'lawful',
          ...(classId === 'magic_user' ? { starting_spell_ids: ['sleep'] } : {}),
        },
        seed,
        tableId,
      );
      await alice.client.addToRoster(tableId, character.id);
    }
  });

  afterAll(async () => {
    await server.close();
  });

  /** Starts a game, and has Alice read it, because only that tells her client that the last one is over. */
  const start = async (table: string, request: Omit<StartGameRequest, 'game_number'>): Promise<void> => {
    await referee.client.startGame(table, request);
    await alice.client.getGame(table);
  };

  /** The feed entry of the newest command. */
  const latest = async (): Promise<GameEntry> => {
    const page = await alice.client.getFeed(tableId);
    const entry = page.entries.filter(isGame).at(-1);
    if (!entry) throw new Error('The feed has no game entry.');
    return entry;
  };

  it('equals the player view after the opening and after every round of 24 seeded battles', async () => {
    let openings = 0;
    let rounds = 0;
    let rankChanges = 0;
    const mismatches: string[] = [];
    for (const seed of SWEEP_SEEDS) {
      await start(tableId, {
        adventure_id: `sample:${seed % 2 ? 'hall' : 'corridor'}`,
        seed,
      });
      let game = (
        await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'crypt' })
      ).game;
      let before = { encounter: game.view.encounter ?? null, party: game.view.party };
      const spawn = await referee.client.sendCommand(tableId, {
        command_type: 'spawn_monsters',
        template_id: 'goblin',
        count_fixed: 2 + (seed % 3),
        distance_feet: 5 + (seed % 4) * 10,
      });
      if (spawn.accepted) {
        game = await alice.client.getGame(tableId);
        let opening = await latest();
        if (game.mode === 'encounter') {
          before = { encounter: game.view.encounter ?? null, party: game.view.party };
          game = (await alice.client.sendCommand(tableId, { command_type: 'engage_battle' })).game;
          opening = await latest();
        }
        if (game.mode === 'battle' && game.view.encounter) {
          openings += 1;
          const board = asBoard(played(opening, before, game));
          const view = asView(game.view.encounter);
          if (canonical(board) !== canonical(view))
            mismatches.push(`seed ${seed}, opening: ${JSON.stringify({ board, view })}`);
          for (let round = 0; round < SWEEP_ROUNDS && game.mode === 'battle'; round += 1) {
            const encounter = game.view.encounter;
            if (!encounter) break;
            before = { encounter, party: game.view.party };
            const target = encounter.groups.find((g) => !g.fled)?.id ?? '';
            const plan = encounter.declarers.map((id, index): [string, DeclarationBody] => {
              const choice = (seed + round + index) % 4;
              if (choice === 1) return [id, { action: 'attack', target_group_id: target, move: 'close' }];
              if (choice === 2) return [id, { action: 'move', move: 'close', target_group_id: target }];
              if (choice === 3) return [id, { action: 'move', move: 'fighting_withdrawal' }];
              return [id, { action: 'hold' }];
            });
            for (const [id, body] of plan) await alice.client.declare(tableId, id, body);
            let result = await referee.client.resolveRound(tableId);
            if (!result.accepted) {
              for (const id of encounter.declarers)
                await alice.client.declare(tableId, id, { action: 'hold' });
              result = await referee.client.resolveRound(tableId);
            }
            expect(result.accepted, `seed ${seed}, round ${round}`).toBe(true);
            game = await alice.client.getGame(tableId);
            // A battle that ended is read from the view, which the board shows at rest.
            if (game.mode !== 'battle' || !game.view.encounter) break;
            const entry = await latest();
            rankChanges += entry.events.filter((e) => e.event_type === 'party_ranks_changed').length;
            rounds += 1;
            const after = asBoard(played(entry, before, game));
            const expected = asView(game.view.encounter);
            if (canonical(after) !== canonical(expected))
              mismatches.push(
                `seed ${seed}, round ${round}: ${JSON.stringify({ board: after, view: expected })}`,
              );
          }
        }
      }
      await referee.client.endGame(tableId);
    }
    expect(mismatches).toEqual([]);
    // The sweep played enough to mean something.
    expect(openings).toBeGreaterThanOrEqual(20);
    expect(rounds).toBeGreaterThanOrEqual(40);
    expect(rankChanges).toBeGreaterThan(0);
  }, 600_000);

  /** Plays one round of declarations and compares the board with the view after it. */
  const playRound = async (
    game: GameState,
    label: string,
    choose: (id: string, index: number, encounter: EncounterView) => DeclarationBody,
    mismatches: string[],
    table = tableId,
    player = alice,
  ): Promise<{ game: GameState; entry: GameEntry | null }> => {
    const encounter = game.view.encounter;
    if (!encounter) return { game, entry: null };
    const before = { encounter, party: game.view.party };
    for (const [index, id] of encounter.declarers.entries())
      await player.client.declare(table, id, choose(id, index, encounter));
    let result = await referee.client.resolveRound(table);
    if (!result.accepted) {
      for (const id of encounter.declarers) await player.client.declare(table, id, { action: 'hold' });
      result = await referee.client.resolveRound(table);
    }
    expect(result.accepted, label).toBe(true);
    const after = await player.client.getGame(table);
    const page = await player.client.getFeed(table);
    const entry = page.entries.filter(isGame).at(-1) ?? null;
    if (entry && after.mode === 'battle' && after.view.encounter) {
      const track = played(entry, before, after);
      const board = asBoard(track);
      const view = asView(after.view.encounter);
      if (canonical(board) !== canonical(view))
        mismatches.push(`${label}: ${JSON.stringify({ board, view })}`);
      // The board may show fewer of a group's conditions than the view, after a split, but never one the view lacks.
      for (const group of after.view.encounter.groups) {
        const shown = track.groups[group.id]?.conditions ?? {};
        for (const [condition, count] of Object.entries(shown))
          if (group.condition_counts[condition] !== count)
            mismatches.push(
              `${label}: ${group.id} shows ${count} ${condition}, the view ${JSON.stringify(group.condition_counts)}`,
            );
      }
    }
    return { game: after, entry };
  };

  it('applies a referee spawn between rounds from its events, and plays the next round from it', async () => {
    const mismatches: string[] = [];
    let spawns = 0;
    let roundsAfter = 0;
    for (const seed of [1, 2, 3]) {
      await start(tableId, {
        adventure_id: `sample:${seed % 2 ? 'hall' : 'corridor'}`,
        seed,
      });
      await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'crypt' });
      await referee.client.sendCommand(tableId, {
        command_type: 'spawn_monsters',
        template_id: 'goblin',
        count_fixed: 2,
        distance_feet: 45,
      });
      let game = await alice.client.getGame(tableId);
      if (game.mode === 'encounter')
        await alice.client.sendCommand(tableId, { command_type: 'engage_battle' });
      game = await alice.client.getGame(tableId);
      expect(game.mode, `seed ${seed}`).toBe('battle');
      if (!game.view.encounter) continue;
      const before = { encounter: game.view.encounter, party: game.view.party };
      // The referee adds a group in melee between rounds. Its events state the new group and the ranks after it.
      const spawn = await referee.client.sendCommand(tableId, {
        command_type: 'spawn_monsters',
        template_id: 'goblin',
        count_fixed: 3,
        distance_feet: 5,
      });
      expect(spawn.accepted, `seed ${seed}, spawn`).toBe(true);
      game = await alice.client.getGame(tableId);
      const entry = await latest();
      expect(entry.events.map((e) => e.event_type)).toContain('encounter_group_joined');
      if (game.mode === 'battle' && game.view.encounter) {
        spawns += 1;
        const board = asBoard(played(entry, before, game));
        const view = asView(game.view.encounter);
        if (canonical(board) !== canonical(view))
          mismatches.push(`seed ${seed}, spawn: ${JSON.stringify({ board, view })}`);
        // A round after the spawn, with members attacking the new group, starts from the board the spawn left.
        const joined = game.view.encounter.groups.at(-1)?.id ?? '';
        const next = await playRound(
          game,
          `seed ${seed}, round after the spawn`,
          (_id, index) =>
            index % 2 === 0
              ? { action: 'attack', target_group_id: joined, move: 'close' }
              : { action: 'move', move: 'fighting_withdrawal' },
          mismatches,
        );
        if (next.entry) roundsAfter += 1;
      }
      await referee.client.endGame(tableId);
    }
    expect(mismatches).toEqual([]);
    expect(spawns).toBe(3);
    expect(roundsAfter).toBe(3);
  }, 600_000);

  /** A table with a cleric first in marching order and a fighter, for the turning tests. */
  const turningTable = async (name: string): Promise<string> => {
    const id = (await createTable(referee, [alice], name)).id;
    await referee.client.updateTable(id, { settings: { auto_resolve: false } });
    for (const [character, classId, seed] of [
      ['Brother Anselm', 'cleric', 21],
      ['Hild', 'fighter', 11],
    ] as const) {
      const created = await createFromRoll(
        alice,
        { name: character, class_id: classId, alignment: 'lawful' },
        seed,
        id,
      );
      await alice.client.addToRoster(id, created.id);
    }
    return id;
  };

  /** The cleric turns six skeletons for up to two rounds on each seed, and the board is compared after each round. */
  const turnSkeletons = async (
    table: string,
    adventure: string,
    seeds: readonly number[],
    enough: number,
  ) => {
    const mismatches: string[] = [];
    let splits = 0;
    let rounds = 0;
    for (const seed of seeds) {
      if (splits >= enough) break;
      await start(table, { adventure_id: `sample:${adventure}`, seed });
      await alice.client.sendCommand(table, { command_type: 'enter_dungeon', dungeon_id: 'crypt' });
      await referee.client.sendCommand(table, {
        command_type: 'spawn_monsters',
        template_id: 'skeleton',
        count_fixed: 6,
        distance_feet: 25,
      });
      let game = await alice.client.getGame(table);
      if (game.mode === 'encounter')
        game = (await alice.client.sendCommand(table, { command_type: 'engage_battle' })).game;
      for (let round = 0; round < 2 && game.mode === 'battle'; round += 1) {
        const cleric = game.view.party[0]?.id;
        const next = await playRound(
          game,
          `${adventure}, seed ${seed}, round ${round}`,
          (id) => (id === cleric ? { action: 'turn_undead' } : { action: 'hold' }),
          mismatches,
          table,
        );
        game = next.game;
        if (next.entry && game.mode === 'battle') {
          rounds += 1;
          splits += next.entry.events.filter(
            (e) => e.event_type === 'monster_fled' && typeof e.source_group_id === 'string',
          ).length;
        }
      }
      await referee.client.endGame(table);
    }
    return { mismatches, splits, rounds };
  };

  it('moves the creatures a turning splits off into a new group, as the view after the round has them', async () => {
    // A cleric turns skeletons. A turning that reaches only some of a group splits them off (`monster_fled` with
    // `source_group_id`), and the board must list each group's monsters as the view does. The hall is lit, so the
    // party sees the groups whose conditions it compares.
    const table = await turningTable('Turning');
    const seeds = Array.from({ length: 12 }, (_, i) => i + 1);
    const { mismatches, splits, rounds } = await turnSkeletons(table, 'lit-hall', seeds, 2);
    expect(mismatches).toEqual([]);
    expect(rounds).toBeGreaterThan(0);
    // The seeds produced splits for the property to cover.
    expect(splits).toBeGreaterThanOrEqual(2);
  }, 600_000);

  it("counts no condition on a group the party can't see when a turning reaches it in the dark", async () => {
    // In the dark hall the party has no light, so the skeletons' group has an empty `seen_by` and the view shows none
    // of its conditions. Since osrlib 2.19.0 the players receive no `condition_gained` for that group's monsters
    // (mmacy/osrlib-python#618), so the board counts none without a filter of its own. Seed 6 turns the whole group,
    // and seed 10 splits five skeletons off.
    const table = await turningTable('Dark turning');
    const { mismatches, splits, rounds } = await turnSkeletons(table, 'hall', [6, 10], Infinity);
    expect(mismatches).toEqual([]);
    expect(rounds).toBeGreaterThanOrEqual(3);
    expect(splits).toBeGreaterThanOrEqual(1);
  }, 600_000);

  it('follows a referee’s blow between rounds with the ranks, and ends the battle before the game when the party falls', async () => {
    // osrlib 2.18.0 follows a command between rounds that changes the ranks with `party_ranks_changed`, so the board
    // applies the command's events as it applies a round's.
    const mismatches: string[] = [];
    await start(tableId, { adventure_id: 'sample:hall', seed: 4 });
    await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'crypt' });
    await referee.client.sendCommand(tableId, {
      command_type: 'spawn_monsters',
      template_id: 'goblin',
      count_fixed: 2,
      distance_feet: 45,
    });
    let game = await alice.client.getGame(tableId);
    if (game.mode === 'encounter')
      game = (await alice.client.sendCommand(tableId, { command_type: 'engage_battle' })).game;
    expect(game.mode).toBe('battle');
    const front = game.view.encounter?.ranks[0]?.[0] ?? 'character-0001';
    const before = { encounter: game.view.encounter ?? null, party: game.view.party };
    const blow = await referee.client.sendCommand(tableId, {
      command_type: 'damage_member',
      character_id: front,
      amount: 1000,
    });
    expect(blow.accepted).toBe(true);
    expect(blow.events.map((e) => e.event_type)).toContain('party_ranks_changed');
    game = await alice.client.getGame(tableId);
    const entry = await latest();
    const encounter = game.view.encounter;
    if (!encounter) throw new Error('The battle ended after one blow.');
    // The entry's events, applied beat by beat from the view before the blow, reach the view after it.
    const view = asView(encounter);
    const board = asBoard(played(entry, before, game));
    if (canonical(board) !== canonical(view)) mismatches.push(JSON.stringify({ board, view }));
    expect(mismatches).toEqual([]);
    // The rest of the party falls between rounds: the battle ends in defeat before the game is over.
    let last = blow;
    for (const member of game.view.party.filter((m) => m.id !== front)) {
      last = await referee.client.sendCommand(tableId, {
        command_type: 'damage_member',
        character_id: member.id,
        amount: 1000,
      });
    }
    const codes = last.events.map((e) => e.code);
    expect(codes).toContain('battle.ended.defeat');
    expect(codes.indexOf('battle.ended.defeat')).toBeLessThan(codes.indexOf('session.game_over'));
    // A player's feed reads the defeat before the game's end.
    const final = await latest();
    const order = final.events.map((e) => e.code);
    expect(order.indexOf('battle.ended.defeat')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('battle.ended.defeat')).toBeLessThan(order.indexOf('session.game_over'));
    await referee.client.endGame(tableId);
  }, 120_000);
});
