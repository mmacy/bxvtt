import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BxvttProblemError } from '@bxvtt/shared/client';
import type { GameState, SpellTemplate, StoredCharacter, TacticalState } from '@bxvtt/shared/protocol';
import { diceIssueText } from '@bxvtt/shared/text';
import type { TestServer, TestUser } from './helpers';
import {
  BXAPI_URL,
  createCharacter,
  createFromRoll,
  createTable,
  createUser,
  startServer,
  waitFor,
  connect,
} from './helpers';

const FIXTURES = new URL('./fixtures/', import.meta.url);

/** The problem a refused request answers with. */
async function problemOf(request: Promise<unknown>) {
  try {
    await request;
  } catch (error) {
    if (error instanceof BxvttProblemError) return error.problem;
    throw error;
  }
  throw new Error('The server accepted a request that it should have refused.');
}

/**
 * The fixture adventure `bundled-rules` with a first-level copy of *confusion*, so a level 2 hedge mage can cast it on
 * the party's own fighters. A creature of 2 Hit Dice or fewer never makes a saving throw against it.
 */
async function muddleAdventure(): Promise<string> {
  const document = JSON.parse(await readFile(new URL('bundled-rules.adventure.json', FIXTURES), 'utf8')) as {
    payload: { spells: unknown[] };
  };
  const response = await fetch(`${BXAPI_URL}/v1/rules/spells/confusion`);
  const { overrides_applied: _overrides, ...confusion } = (await response.json()) as SpellTemplate;
  const spell = structuredClone(confusion);
  for (const mode of spell.modes) if (mode.targeting) mode.targeting.dimensions = { radius_feet: 5 };
  document.payload.spells.push({ ...spell, id: 'muddle', name: 'Muddle', level: 1 });
  return JSON.stringify(document);
}

describe('osrlib 2.36.0: confused members on a grid', () => {
  const [WREN, TOMAS, TAM] = ['character-0001', 'character-0002', 'character-0003'];
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let bob: TestUser;
  let tableId: string;
  let game: GameState;

  const send = async (user: TestUser, command: Record<string, unknown>) => {
    const result = await user.client.sendCommand(tableId, command as never);
    game = result.game;
    return result;
  };
  const tactical = async (user: TestUser): Promise<TacticalState> => {
    const state = await user.client.getTactical(tableId);
    if (state === null) throw new Error('The table is not in a tactical battle.');
    return state;
  };

  beforeAll(async () => {
    server = await startServer({}, { 'muddle.json': await muddleAdventure() });
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
    tableId = (await createTable(referee, [alice, bob], 'Muddled')).id;
    await referee.client.updateTable(tableId, {
      settings: {
        ruleset: { combat_mode: 'tactical', tactical_side_turns: 'combatants' },
        auto_resolve: false,
        caller_user_id: alice.id,
        party_control: 'caller',
      },
    });
    const wren = await createCharacter(alice, 'Wren', 'fighter', 71, tableId);
    await alice.client.addToRoster(tableId, wren.id);
    const tomas = await createCharacter(bob, 'Tomas', 'fighter', 81, tableId);
    await bob.client.addToRoster(tableId, tomas.id);
    const imported = await fetch(`${BXAPI_URL}/v1/characters/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: await readFile(new URL('hedge-mage.character.json', FIXTURES), 'utf8'),
    });
    const mage = (await imported.json()) as StoredCharacter;
    server.server.ctx.db.run(
      'INSERT INTO characters (id, owner_user_id, name, class_id, level, max_hp, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      mage.id,
      referee.id,
      mage.name,
      mage.class_id,
      mage.level,
      mage.character.max_hp,
      mage.created_at,
    );
    await referee.client.addToRoster(tableId, mage.id);
    await referee.client.startGame(tableId, { adventure_id: 'sample:muddle', seed: 3 });
    await send(referee, { command_type: 'learn_spell', character_id: TAM, spell_id: 'muddle' });
    await send(referee, { command_type: 'rest', kind: 'night' });
    await send(referee, {
      command_type: 'prepare_spells',
      character_id: TAM,
      selections: [{ spell_id: 'muddle' }],
    });
    await send(referee, { command_type: 'enter_dungeon', dungeon_id: 'cellar' });
    await send(referee, {
      command_type: 'spawn_monsters',
      template_id: 'goblin',
      count_fixed: 1,
      distance_feet: 60,
      party_aware: true,
    });
    await send(referee, { command_type: 'engage_battle' });
    await referee.client.declareTactical(tableId, TAM, { spell_id: 'muddle' });
    game = (await referee.client.openTacticalRound(tableId)).game;
    const wrenStands = game.view.encounter?.tactical?.combatants.find((entry) => entry.id === WREN)?.square;
    const cast = await send(referee, {
      command_type: 'take_tactical_action',
      action: {
        character_id: TAM,
        action: 'cast',
        spell_id: 'muddle',
        spell_mode: 'confuse',
        aim: wrenStands,
      },
    });
    expect(cast.rejections).toEqual([]);
  });

  afterAll(async () => {
    await server.close();
  });

  it('names nobody between rounds, when a confused member can still declare', async () => {
    const confused = game.view.party.filter((member) => member.conditions.includes('confused'));
    expect(confused.map((member) => member.id)).toEqual([WREN, TOMAS]);
    const state = await tactical(alice);
    expect(state).toMatchObject({ round_open: false, session_plays: [], unavailable: false });
    expect(state.options?.members.map((option) => option.character_id)).toContain(WREN);
  });

  it('names the members whose turns the session plays, and waits for nobody else', async () => {
    const opened = await alice.client.openTacticalRound(tableId);
    expect(opened.accepted).toBe(true);
    game = opened.game;
    expect(opened.tactical.session_plays).toEqual([WREN, TOMAS]);
    expect(game.view.encounter?.tactical?.acting).toEqual([TAM]);
    for (const user of [alice, bob, referee]) {
      const state = await tactical(user);
      expect(state.session_plays).toEqual([WREN, TOMAS]);
      expect(Object.keys(state.turns)).toEqual([TAM]);
      expect(state.unavailable).toBe(false);
    }
  });

  it('accepts no order for a confused member, from their own player or the referee', async () => {
    const hold = { command_type: 'take_tactical_action', action: { character_id: WREN, action: 'hold' } };
    const end = { command_type: 'end_tactical_turn', character_id: WREN };
    for (const user of [alice, referee]) {
      for (const command of [hold, end]) {
        const result = await send(user, command);
        expect(result.accepted).toBe(false);
        expect(result.rejections.map((rejection) => rejection.code)).toEqual([
          'session.command.member_confused',
        ]);
      }
    }
  });

  it("ends the round after the last turn that is somebody's to give", async () => {
    const ended = await send(alice, { command_type: 'end_tactical_turn' });
    expect(ended.accepted).toBe(true);
    expect(game.view.encounter?.tactical).toMatchObject({ round: 2, round_open: false });
    expect(await tactical(alice)).toMatchObject({ round_open: false, session_plays: [] });
  });
});

describe('osrlib 2.36.0: turning undead at NPC adventurers', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;

  beforeAll(async () => {
    server = await startServer();
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
  });

  afterAll(async () => {
    await server.close();
  });

  /** A table whose cleric faces four NPC adventurers, in a battle by range or on a grid. */
  async function clericMeetsAdventurers(combatMode: 'abstract' | 'tactical'): Promise<string> {
    const tableId = (await createTable(referee, [alice], `Turning, ${combatMode}`)).id;
    await referee.client.updateTable(tableId, {
      settings: {
        ruleset: { combat_mode: combatMode },
        auto_resolve: false,
        caller_user_id: alice.id,
      },
    });
    const cleric = await createFromRoll(
      alice,
      {
        name: 'Odo',
        class_id: 'cleric',
        alignment: 'lawful',
        purchases: ['leather', 'mace', 'holy_symbol'].map((item_id) => ({ item_id })),
        equip_item_ids: ['leather', 'mace'],
      },
      73,
      tableId,
    );
    await alice.client.addToRoster(tableId, cleric.id);
    await referee.client.startGame(tableId, { adventure_id: 'builtin-barrow', seed: 5 });
    await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'barrow' });
    await referee.client.sendCommand(tableId, {
      command_type: 'spawn_npc_party',
      party_kind: 'basic',
      count_fixed: 4,
      distance_feet: 60,
    });
    const { game } = await alice.client.sendCommand(tableId, { command_type: 'engage_battle' });
    expect(game.mode).toBe(combatMode === 'tactical' ? 'tactical' : 'battle');
    return tableId;
  }

  /** The failed turning in the newest feed entry that has one. */
  async function lastTurning(tableId: string) {
    const feed = await alice.client.getFeed(tableId, { limit: 50 });
    return feed.entries
      .flatMap((entry) => (entry.kind === 'game' ? entry.events : []))
      .filter((event) => event.event_type === 'undead_turned')
      .at(-1);
  }

  it('fails and the round resolves in a battle by range', async () => {
    const tableId = await clericMeetsAdventurers('abstract');
    await alice.client.declare(tableId, 'character-0001', { action: 'turn_undead' });
    const resolved = await alice.client.resolveRound(tableId);
    expect(resolved.accepted).toBe(true);
    expect(await lastTurning(tableId)).toMatchObject({ code: 'magic.turning.failed' });
  });

  it('fails and the round goes on to its end on a grid', async () => {
    const tableId = await clericMeetsAdventurers('tactical');
    const opened = await alice.client.openTacticalRound(tableId);
    expect(opened.accepted).toBe(true);
    const turned = await alice.client.sendCommand(tableId, {
      command_type: 'take_tactical_action',
      action: { character_id: 'character-0001', action: 'turn_undead' },
    });
    expect(turned.accepted).toBe(true);
    expect(await lastTurning(tableId)).toMatchObject({ code: 'magic.turning.failed' });
    const after = turned.game.view.encounter?.tactical;
    expect(after === undefined || after === null || !after.round_open).toBe(true);
  });
});

describe('bxapi 0.24.0: failed quests, errors about dice, and limits', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let tableId: string;

  beforeAll(async () => {
    const bell = await readFile(
      new URL('../../../adventures/the-drowned-bell.json', import.meta.url),
      'utf8',
    );
    server = await startServer({}, { 'the-drowned-bell.json': bell });
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    tableId = (await createTable(referee, [alice], 'Lost causes')).id;
    const wren = await createCharacter(alice, 'Wren', 'fighter', 71, tableId);
    await alice.client.addToRoster(tableId, wren.id);
    await referee.client.startGame(tableId, { adventure_id: 'sample:the-drowned-bell', seed: 3 });
  });

  afterAll(async () => {
    await server.close();
  });

  const fail = (user: TestUser, quest_id: string) =>
    user.client.sendCommand(tableId, { command_type: 'fail_quest', quest_id });

  it("lets only a referee fail a quest, and gives players the engine's own view of it", async () => {
    expect((await problemOf(fail(alice, 'red_thumbs'))).code).toBe('referee_command');
    const ws = await connect(server, alice, tableId);
    try {
      const failed = await fail(referee, 'red_thumbs');
      expect(failed.accepted).toBe(true);
      const status = (await alice.client.getGame(tableId)).view.quests.map((quest) => [
        quest.id,
        quest.status,
      ]);
      // The third quest hasn't started, so the players don't read about it.
      expect(status).toEqual([
        ['red_thumbs', 'failed'],
        ['silence_the_bell', 'active'],
      ]);
      const heard = () => ws.messages.some((message) => JSON.stringify(message).includes('"quest_failed"'));
      await waitFor(heard);
    } finally {
      ws.close();
    }
  });

  it('refuses to fail or complete it again', async () => {
    for (const command_type of ['fail_quest', 'complete_quest']) {
      const again = await referee.client.sendCommand(tableId, { command_type, quest_id: 'red_thumbs' });
      expect(again.rejections).toEqual([
        { code: 'session.command.quest_state', params: { quest: 'red_thumbs', state: 'failed' } },
      ]);
    }
  });

  it('says which dice are wrong and by how much', async () => {
    const spawn = (count_dice: string) =>
      problemOf(
        referee.client.sendCommand(tableId, {
          command_type: 'spawn_monsters',
          template_id: 'goblin',
          count_dice,
          distance_feet: 30,
        }),
      );
    const texts = async (dice: string) => {
      const { errors = [] } = (await spawn(dice)) as { errors?: Parameters<typeof diceIssueText>[0][] };
      return errors.map(diceIssueText);
    };
    expect(await texts('a few')).toEqual([
      "The game can't roll these dice. Write them as 2d6, 1d6+1, or 1d6x100.",
    ]);
    expect(await texts('100d20')).toEqual(['These dice can roll 2,000, and the limit is 100.']);
  });

  it('states the largest party and the size of each rolled dungeon', async () => {
    const meta = (await (await fetch(`${BXAPI_URL}/v1/meta`)).json()) as { max_party_size: number };
    expect((await alice.client.getGame(tableId)).max_party_size).toBe(meta.max_party_size);
    const { items } = await alice.client.getAdventureSizes();
    expect(items.map((item) => item.size)).toEqual(['small', 'medium', 'large']);
    for (const item of items) {
      expect(item.level_count).toBeGreaterThan(0);
      expect(item.layout.room_count).toBeGreaterThan(0);
    }
  });
});
