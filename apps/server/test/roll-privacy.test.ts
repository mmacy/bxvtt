import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameState } from '@bxvtt/shared/protocol';
import type { TestConnection, TestServer, TestUser } from './helpers';
import { connect, createCharacter, createFromRoll, createTable, createUser, startServer } from './helpers';

/** The numbers behind a monster's roll that a player never receives. */
const MONSTER_ATTACK = ['roll', 'modifier', 'total', 'required', 'natural'];
const ON_A_MONSTER = ['defender_ac', 'required', 'natural'];
const MONSTER_SAVE = ['roll', 'modifier', 'required'];

const isMonster = (id: unknown) => typeof id === 'string' && !id.startsWith('character-');

/** Every event in a JSON value, wherever it sits: a feed entry, a command result, a snapshot, an event page. */
function eventsIn(value: unknown, into: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(value)) for (const item of value) eventsIn(item, into);
  else if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    if (typeof record.event_type === 'string') into.push(record);
    for (const item of Object.values(record)) eventsIn(item, into);
  }
  return into;
}

/** The fields of a monster's roll that the events carry, as `event_type.field` strings. */
function monsterNumbers(events: Record<string, unknown>[]): string[] {
  const found = new Set<string>();
  for (const event of events) {
    const has = (fields: string[]) =>
      fields.filter((field) => field in event).map((field) => `${String(event.event_type)}.${field}`);
    if (event.event_type === 'attack_rolled' && event.code !== 'combat.attack.auto_hit') {
      if (isMonster(event.attacker_id)) has(MONSTER_ATTACK).forEach((key) => found.add(key));
      if (isMonster(event.defender_id)) has(ON_A_MONSTER).forEach((key) => found.add(key));
    }
    if (
      event.event_type === 'saving_throw_rolled' &&
      isMonster(event.target_id) &&
      event.code !== 'combat.save.auto'
    )
      has(MONSTER_SAVE).forEach((key) => found.add(key));
    // The dice of a monster's damage are a roll too. An empty list says the damage wasn't rolled, or that the
    // player's copy left the dice out.
    if (
      event.event_type === 'damage_dealt' &&
      isMonster(event.attacker_id) &&
      Array.isArray(event.rolls) &&
      event.rolls.length > 0
    )
      found.add('damage_dealt.rolls');
    // A monster's experience value gives away its Hit Dice, and its template is what it really was.
    if (event.event_type === 'monster_defeated') has(['xp', 'template_id']).forEach((key) => found.add(key));
    // The turning table's column for a kind is set by its Hit Dice.
    if (
      event.event_type === 'undead_turned' &&
      Array.isArray(event.types) &&
      event.types.some((kind) => typeof kind === 'object' && kind !== null && 'column' in kind)
    )
      found.add('undead_turned.types.column');
  }
  return [...found].sort();
}

/** Every JSON document in a list of texts, skipping any text that isn't JSON. */
function parsed(texts: readonly string[]): unknown[] {
  return texts.flatMap((text) => {
    try {
      return [JSON.parse(text) as unknown];
    } catch {
      return [];
    }
  });
}

/**
 * The GET routes under `/api/tables/:tableId` that take no other parameter, from Fastify's route tree as
 * `printRoutes({ commonPrefix: false })` prints it.
 */
function tableGetRoutes(tree: string): string[] {
  const stack: string[] = [];
  const routes: string[] = [];
  for (const line of tree.split('\n')) {
    const match = /^((?:[│ ] {3})*)[├└]── (\S+)(?: \(([^)]*)\))?/.exec(line);
    if (match === null) continue;
    const depth = (match[1] ?? '').length / 4;
    stack.length = depth;
    stack.push(match[2] ?? '');
    const path = stack.join('');
    const methods = (match[3] ?? '').split(', ');
    const rest = path.replace('/api/tables/:tableId', '');
    if (path.startsWith('/api/tables/:tableId') && !rest.includes(':') && methods.includes('GET')) {
      routes.push(path);
    }
  }
  return routes;
}

describe("a player sees only the outcome of a monster's roll", () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let tableId: string;
  let aliceWs: TestConnection;
  let refereeWs: TestConnection;

  beforeAll(async () => {
    server = await startServer();
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    tableId = (await createTable(referee, [alice])).id;
    const fighter = await createCharacter(alice, 'Brenna', 'fighter', 11);
    const mage = await createFromRoll(
      alice,
      {
        name: 'Mira',
        class_id: 'magic_user',
        alignment: 'neutral',
        starting_spell_ids: ['charm_person'],
        purchases: [{ item_id: 'dagger' }],
        equip_item_ids: ['dagger'],
      },
      12,
    );
    await alice.client.addToRoster(tableId, fighter.id);
    await alice.client.addToRoster(tableId, mage.id);
    // Two more fighters, so the party wins and the goblins' defeats come with their experience value.
    for (const [name, seed] of [
      ['Cato', 61],
      ['Dunn', 62],
    ] as const) {
      await alice.client.addToRoster(tableId, (await createCharacter(alice, name, 'fighter', seed)).id);
    }
    aliceWs = await connect(server, alice, tableId);
    refereeWs = await connect(server, referee, tableId);
    await referee.client.startGame(tableId, { adventure_id: 'builtin-barrow', seed: 7 });
    await referee.client.updateTable(tableId, { settings: { auto_resolve: false } });
  });

  afterAll(async () => {
    aliceWs.close();
    refereeWs.close();
    await server.close();
  });

  it('leaves the numbers out of everything a player receives, and keeps them for the referee', async () => {
    await alice.client.sendCommand(tableId, { command_type: 'rest', kind: 'night' });
    await alice.client.sendCommand(tableId, {
      command_type: 'prepare_spells',
      character_id: 'character-0002',
      selections: [{ spell_id: 'charm_person' }],
    });
    // Brenna and Cato fight in the front rank, and Mira casts from behind them.
    await alice.client.sendCommand(tableId, {
      command_type: 'reorder_party',
      order: ['character-0001', 'character-0003', 'character-0002', 'character-0004'],
    });
    await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'barrow' });
    for (const direction of ['east', 'east']) {
      await alice.client.sendCommand(tableId, { command_type: 'move_party', direction });
    }
    let game: GameState = (await alice.client.sendCommand(tableId, { command_type: 'engage_battle' })).game;
    for (let round = 0; game.mode === 'battle' && round < 20; round += 1) {
      const group = game.view.encounter?.groups.find((candidate) => !candidate.fled && candidate.count > 0);
      if (group === undefined) break;
      const goblin = group.members.find((member) => member.status === 'alive')?.id ?? '';
      // Mira charms a goblin in the first round, which it saves against, and the fighters fight.
      const declarers = game.view.encounter?.declarers ?? [];
      if (declarers.includes('character-0002')) {
        await alice.client.declare(
          tableId,
          'character-0002',
          round === 0
            ? { action: 'cast', spell_id: 'charm_person', spell_mode: 'charm', targets: [goblin] }
            : { action: 'hold' },
        );
      }
      for (const fighter of ['character-0001', 'character-0003', 'character-0004']) {
        if (!declarers.includes(fighter)) continue;
        const far = (group.member_distance_feet?.[fighter] ?? 0) > 5;
        await alice.client.declare(
          tableId,
          fighter,
          fighter === 'character-0004'
            ? { action: 'hold' }
            : far
              ? { action: 'attack', target_group_id: group.id, move: 'close' }
              : { action: 'attack', target_group_id: group.id },
        );
      }
      game = (await alice.client.resolveRound(tableId)).game;
    }
    expect(game.mode).toBe('exploring');

    // The referee's copy holds every number.
    const refereeFeed = await referee.client.getFeed(tableId, { limit: 200 });
    const refereeEvents = eventsIn(refereeFeed);
    expect(monsterNumbers(refereeEvents)).toEqual([
      'attack_rolled.defender_ac',
      'attack_rolled.modifier',
      'attack_rolled.natural',
      'attack_rolled.required',
      'attack_rolled.roll',
      'attack_rolled.total',
      'damage_dealt.rolls',
      'monster_defeated.template_id',
      'monster_defeated.xp',
      'saving_throw_rolled.modifier',
      'saving_throw_rolled.required',
      'saving_throw_rolled.roll',
    ]);

    // The player's history, a new snapshot, the event log, and everything Alice received on the way.
    const history = await alice.client.getFeed(tableId, { limit: 200 });
    const log = await alice.client.listEvents(tableId);
    const late = await connect(server, alice, tableId);
    late.close();
    const player = eventsIn([history, log, ...parsed(alice.received), aliceWs.messages, late.messages]);
    expect(player.some((event) => event.event_type === 'attack_rolled' && isMonster(event.attacker_id))).toBe(
      true,
    );
    expect(
      player.some((event) => event.event_type === 'saving_throw_rolled' && isMonster(event.target_id)),
    ).toBe(true);
    // A monster's damage reaches a player as its amount, without the dice.
    const monsterDamage = player.filter(
      (event) => event.event_type === 'damage_dealt' && isMonster(event.attacker_id),
    );
    expect(monsterDamage.length).toBeGreaterThan(0);
    expect(monsterDamage.every((event) => typeof event.amount === 'number')).toBe(true);
    expect(monsterNumbers(player)).toEqual([]);
    // A player's defeat has no template, so the entry's names must name every monster it defeats.
    const defeats = (history.entries as unknown as Array<Record<string, unknown>>).flatMap((entry) =>
      eventsIn(entry)
        .filter((event) => event.event_type === 'monster_defeated')
        .map((event) => ({ entry, id: String(event.monster_id) })),
    );
    expect(defeats.length).toBeGreaterThan(0);
    for (const { entry, id } of defeats) {
      const names = entry.names as { monsters?: Record<string, unknown> } | undefined;
      expect(names?.monsters?.[id], `${id} has a name in its entry`).toBeDefined();
    }
    // An entry stored before the server left the numbers out holds them, and a player still doesn't get them.
    const { db } = server.server.ctx;
    for (const row of db.all(
      `SELECT seq, data_json, referee_json FROM feed WHERE table_id = ? AND kind = 'game'`,
      tableId,
    )) {
      const stored = JSON.parse(String(row.data_json)) as { events: Record<string, unknown>[] };
      const whole = JSON.parse(String(row.referee_json)) as { events: Record<string, unknown>[] };
      stored.events = whole.events.filter((event) => event.visibility === 'player');
      db.run('UPDATE feed SET data_json = ? WHERE seq = ?', JSON.stringify(stored), Number(row.seq));
    }
    const stale = await alice.client.getFeed(tableId, { limit: 200 });
    expect(monsterNumbers(eventsIn(stale))).toEqual([]);
    expect(eventsIn(stale).length).toBe(eventsIn(history).length);

    // Every table route a player can read with no further ID, including any added later, leaves them out too.
    const routes = tableGetRoutes(server.server.app.printRoutes({ commonPrefix: false }));
    expect(routes).toEqual(
      expect.arrayContaining([
        '/api/tables/:tableId/feed',
        '/api/tables/:tableId/game/events',
        '/api/tables/:tableId/game/battle-end',
      ]),
    );
    const bodies = await Promise.all(
      routes.map(async (route) => {
        const response = await fetch(`${server.url}${route.replace(':tableId', tableId)}`, {
          headers: { authorization: `Bearer ${alice.token}` },
        });
        return response.text();
      }),
    );
    expect(monsterNumbers(eventsIn(parsed(bodies)))).toEqual([]);

    // A member's own roll stays.
    const own = player.find((event) => event.event_type === 'attack_rolled' && !isMonster(event.attacker_id));
    expect(own).toHaveProperty('roll');
    expect(own).toHaveProperty('total');
  });

  it("leaves the numbers out of the result of a player's own command", async () => {
    // Seed 3: the barrow's goblins surprise Cora as she walks in, and attack in the move that opens the battle.
    const ambushed = (await createTable(referee, [alice], 'Ambush')).id;
    const fighter = await createCharacter(alice, 'Cora', 'fighter', 11);
    await alice.client.addToRoster(ambushed, fighter.id);
    await referee.client.startGame(ambushed, { adventure_id: 'builtin-barrow', seed: 3 });
    await alice.client.sendCommand(ambushed, { command_type: 'enter_dungeon', dungeon_id: 'barrow' });
    const results = [];
    for (const direction of ['east', 'east']) {
      results.push(await alice.client.sendCommand(ambushed, { command_type: 'move_party', direction }));
    }
    const events = eventsIn(results.map((result) => result.events));
    expect(events.some((event) => event.event_type === 'attack_rolled' && isMonster(event.attacker_id))).toBe(
      true,
    );
    expect(monsterNumbers(events)).toEqual([]);
    expect(results.flatMap((result) => result.messages).join(' ')).not.toMatch(/needing/);
  });
});
