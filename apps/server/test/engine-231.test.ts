import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isProblem } from '@bxvtt/shared/client';
import type { GameEntry, GameState } from '@bxvtt/shared/protocol';
import { describeEvents, emptyContext, extendContextWithEntryNames } from '@bxvtt/shared/text';
import { findRepoRoot } from '../src/config';
import type { TestServer, TestUser } from './helpers';
import { createCharacter, createFromRoll, createTable, createUser, startServer } from './helpers';

const WREN = 'character-0001';
const BRENNA = 'character-0002';

/** The catalog IDs of the weapons a member wields, from the inventory the player view reports. */
function wielded(game: GameState, memberId = WREN): string[] {
  const member = game.view.party.find((entry) => entry.id === memberId);
  const inventory = member?.inventory as { wielded?: Array<{ template?: { id?: string } }> } | undefined;
  return (inventory?.wielded ?? []).map((weapon) => weapon.template?.id ?? '');
}

/**
 * Readying a carried weapon or shield (osrlib 2.31.0). Alice plays Wren, a fighter with a sword and a shield who
 * carries a short bow, a torch, and a potion in her pack. Bob plays Brenna, a fighter with nothing to ready. Each
 * table plays The Drowned Bell with a fixed session seed.
 */
describe('osrlib 2.31.0: readying a carried weapon or shield', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let bob: TestUser;

  beforeAll(async () => {
    const bell = await readFile(`${findRepoRoot()}/adventures/the-drowned-bell.json`, 'utf8');
    server = await startServer({}, { 'the-drowned-bell.json': bell });
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
  });

  afterAll(async () => {
    await server.close();
  });

  /** A table in the priory with Wren's pack filled and her shield worn, before the party meets anything. */
  async function priory(seed: number): Promise<string> {
    const tableId = (await createTable(referee, [alice, bob])).id;
    const wren = await createCharacter(alice, 'Wren', 'fighter', 61, tableId);
    const brenna = await createCharacter(bob, 'Brenna', 'fighter', 62, tableId);
    await alice.client.addToRoster(tableId, wren.id);
    await bob.client.addToRoster(tableId, brenna.id);
    await referee.client.startGame(tableId, { adventure_id: 'sample:the-drowned-bell', seed });
    await referee.client.updateTable(tableId, { settings: { auto_resolve: false } });
    for (const item of ['shield', 'short_bow', 'torch', 'potion_of_healing']) {
      await referee.client.sendCommand(tableId, {
        command_type: 'grant_item',
        character_id: WREN,
        item_id: item,
      });
    }
    const equipped = await alice.client.sendCommand(tableId, {
      command_type: 'equip_item',
      character_id: WREN,
      item_id: 'shield',
    });
    expect(equipped.accepted).toBe(true);
    await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'priory' });
    return tableId;
  }

  /** Walks the party into the two goblins of the priory's guardroom. */
  async function meetGoblins(tableId: string): Promise<GameState> {
    await referee.client.sendCommand(tableId, {
      command_type: 'place_party',
      location: {
        kind: 'dungeon',
        dungeon_id: 'priory',
        level_number: 1,
        position: [14, 21],
        facing: 'north',
      },
    });
    const met = await alice.client.sendCommand(tableId, { command_type: 'move_party', direction: 'north' });
    expect(met.game.mode).toBe('encounter');
    return met.game;
  }

  describe('in an encounter', () => {
    let tableId: string;
    let game: GameState;

    beforeAll(async () => {
      tableId = await priory(7);
      game = await meetGoblins(tableId);
    });

    it('lists each weapon and piece of gear in the pack that a fight can use, with what readying puts away', () => {
      // The potion isn't a weapon, and the sword and the shield are already in hand.
      expect(game.view.encounter?.ready_items).toEqual({
        [WREN]: [
          { item_id: 'short_bow', rejections: [], puts_away: ['shield'] },
          { item_id: 'torch', rejections: [], puts_away: [] },
        ],
        [BRENNA]: [],
      });
    });

    it("refuses a player who readies another player's member, as a member command", async () => {
      await expect(
        bob.client.sendCommand(tableId, { command_type: 'ready_item', character_id: WREN, item_id: 'torch' }),
      ).rejects.toSatisfy((error) => isProblem(error, 'forbidden'));
      const state = await alice.client.getGame(tableId);
      expect(state.commands.find((command) => command.command_type === 'ready_item')).toMatchObject({
        class: 'member',
        member_field: 'character_id',
      });
    });

    it('readies the bow, puts the shield away, and tells the players', async () => {
      const result = await alice.client.sendCommand(tableId, {
        command_type: 'ready_item',
        character_id: WREN,
        item_id: 'short_bow',
      });
      expect(result.accepted).toBe(true);
      expect(result.game.mode).toBe('encounter');
      expect(wielded(result.game)).toEqual(['sword', 'short_bow']);
      // The shield is in the pack now, and readying it would put the two-handed bow away.
      expect(result.game.view.encounter?.ready_items[WREN]).toContainEqual({
        item_id: 'shield',
        rejections: [],
        puts_away: ['short_bow'],
      });

      const page = await bob.client.getFeed(tableId, { limit: 5 });
      const entry = page.entries.find(
        (candidate): candidate is GameEntry =>
          candidate.kind === 'game' && candidate.events.some((event) => event.event_type === 'item_readied'),
      );
      if (entry === undefined) throw new Error("Bob's feed has no entry for the readying.");
      const lines = describeEvents(entry.events, extendContextWithEntryNames(emptyContext(), entry.names), {
        only: 'player',
      }).map((line) => line.text);
      expect(lines).toContain('Wren readies a short bow and puts away the shield.');
    });

    it('lists what the declarers can ready once the battle starts', async () => {
      const fight = await alice.client.sendCommand(tableId, { command_type: 'engage_battle' });
      expect(fight.game.mode).toBe('battle');
      expect(fight.game.view.encounter?.ready_items[WREN]?.map((option) => option.item_id)).toEqual([
        'torch',
        'shield',
      ]);
    });
  });

  describe('in a battle', () => {
    let tableId: string;

    beforeAll(async () => {
      tableId = await priory(7);
      await meetGoblins(tableId);
      const fight = await alice.client.sendCommand(tableId, { command_type: 'engage_battle' });
      expect(fight.game.mode).toBe('battle');
      expect(wielded(fight.game)).toEqual(['sword']);
    });

    it('refuses a move on a ready declaration', async () => {
      const state = await alice.client.declare(tableId, WREN, {
        action: 'ready_item',
        item_id: 'short_bow',
        move: 'close',
      });
      expect(state.refusals).toEqual([
        expect.objectContaining({ member_id: WREN, code: 'battle.declaration.move_not_combinable' }),
      ]);
    });

    it('refuses a player who declares a readying for another player’s member', async () => {
      await expect(
        bob.client.declare(tableId, WREN, { action: 'ready_item', item_id: 'short_bow' }),
      ).rejects.toSatisfy((error) => isProblem(error, 'forbidden'));
    });

    it('resolves a ready declaration, and the member wields the bow from the next round', async () => {
      const state = await alice.client.declare(tableId, WREN, { action: 'ready_item', item_id: 'short_bow' });
      expect(state.refusals).toEqual([]);
      const result = await referee.client.resolveRound(tableId, true);
      expect(result.accepted).toBe(true);
      expect(result.game.mode).toBe('battle');
      expect(wielded(result.game)).toEqual(['sword', 'short_bow']);
      expect(result.declarations.previous?.[WREN]).toMatchObject({
        action: 'ready_item',
        item_id: 'short_bow',
      });
    });
  });

  it('lists and readies during a chase', async () => {
    // With seed 2, three hobgoblins that the referee brings in are hostile and pursue the party.
    const tableId = await priory(2);
    await referee.client.sendCommand(tableId, {
      command_type: 'spawn_monsters',
      template_id: 'hobgoblin',
      count_fixed: 3,
      distance_feet: 90,
    });
    const fled = await alice.client.sendCommand(tableId, { command_type: 'evade' });
    expect(fled.game.mode).toBe('encounter');
    expect(fled.game.view.encounter?.pursuit_gap_feet).not.toBeNull();
    expect(fled.game.view.encounter?.ready_items[WREN]?.map((option) => option.item_id)).toEqual([
      'short_bow',
      'torch',
    ]);
    const result = await alice.client.sendCommand(tableId, {
      command_type: 'ready_item',
      character_id: WREN,
      item_id: 'short_bow',
    });
    expect(result.accepted).toBe(true);
    expect(result.events.map((event) => event.event_type)).toEqual(['item_readied', 'pursuit']);
  });
});

/** Readying on a grid. Alice plays Wren, alone, in the barrow's guard room. Bob sits at the table with no member. */
describe('osrlib 2.31.0: readying an item in a tactical battle', () => {
  let server: TestServer;

  afterAll(async () => {
    await server.close();
  });

  it('lists each item in the turn preview, and readying it ends the turn', async () => {
    server = await startServer();
    const referee = await createUser(server, 'Rhea');
    const alice = await createUser(server, 'Alice');
    const bob = await createUser(server, 'Bob');
    const tableId = (await createTable(referee, [alice, bob])).id;
    await referee.client.updateTable(tableId, {
      settings: { ruleset: { combat_mode: 'tactical' }, auto_resolve: false },
    });
    const kit = ['leather', 'sword', 'shield', 'torch', 'tinder_box'];
    const wren = await createFromRoll(
      alice,
      {
        name: 'Wren',
        class_id: 'fighter',
        alignment: 'lawful',
        purchases: kit.map((item_id) => ({ item_id })),
        equip_item_ids: ['leather', 'sword', 'shield'],
      },
      80,
      tableId,
    );
    await alice.client.addToRoster(tableId, wren.id);
    await referee.client.startGame(tableId, { adventure_id: 'builtin-barrow', seed: 5 });
    await referee.client.sendCommand(tableId, {
      command_type: 'grant_item',
      character_id: WREN,
      item_id: 'short_bow',
    });
    await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'barrow' });
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const lit = await alice.client.sendCommand(tableId, {
        command_type: 'light_source',
        character_id: WREN,
        item_id: 'torch',
      });
      if (lit.messages.some((message) => message.includes('lights'))) break;
    }
    await alice.client.sendCommand(tableId, { command_type: 'move_party', direction: 'east' });
    await alice.client.sendCommand(tableId, { command_type: 'move_party', direction: 'east' });
    const fight = await alice.client.sendCommand(tableId, { command_type: 'engage_battle' });
    expect(fight.game.mode).toBe('tactical');
    // On a grid the turn preview lists the readyings, and the encounter view doesn't.
    expect(fight.game.view.encounter?.ready_items).toEqual({});
    await alice.client.openTacticalRound(tableId);
    const state = await alice.client.getTactical(tableId);
    const options = (state?.turns[WREN]?.magic ?? []).filter((option) => option.action === 'ready_item');
    expect(options.find((option) => option.item_id === 'short_bow')).toMatchObject({
      accepted_untargeted: true,
      rejection: null,
      puts_away: ['shield'],
    });
    // Only the player in Wren's seat, or the referee, takes her action.
    await expect(
      bob.client.sendCommand(tableId, {
        command_type: 'take_tactical_action',
        action: { character_id: WREN, action: 'ready_item', item_id: 'short_bow' },
      }),
    ).rejects.toSatisfy((error) => isProblem(error, 'forbidden'));
    const result = await alice.client.sendCommand(tableId, {
      command_type: 'take_tactical_action',
      action: { character_id: WREN, action: 'ready_item', item_id: 'short_bow' },
    });
    expect(result.accepted).toBe(true);
    expect(result.events.find((event) => event.event_type === 'item_readied')).toMatchObject({
      character_id: WREN,
      item_id: 'short_bow',
      put_away_ids: ['shield'],
    });
    // Readying ends Wren's turn, so the monsters' turn follows at once.
    expect(result.events.map((event) => event.event_type)).toContain('tactical_turn');
  });
});
