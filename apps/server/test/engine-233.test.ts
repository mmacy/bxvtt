import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BxvttClient, isProblem } from '@bxvtt/shared/client';
import type { GameState } from '@bxvtt/shared/protocol';
import { BxapiProblem } from '../src/bxapi';
import { findRepoRoot } from '../src/config';
import type { TestServer, TestUser } from './helpers';
import { createCharacter, createFromRoll, createTable, createUser, startServer, hearing } from './helpers';

const WREN = 'character-0001';
const BRENNA = 'character-0002';

/** The catalog IDs of the weapons a member wields, from the inventory the player view reports. */
function wielded(game: GameState, memberId = WREN): string[] {
  const member = game.view.party.find((entry) => entry.id === memberId);
  const inventory = member?.inventory as { wielded?: Array<{ template?: { id?: string } }> } | undefined;
  return (inventory?.wielded ?? []).map((weapon) => weapon.template?.id ?? '');
}

/** Whether a game state offers a command type. */
function offers(game: GameState, commandType: string): boolean {
  return game.commands.some((command) => command.command_type === commandType);
}

/** A 500 `session_unreadable` as bxapi answers it when its osrlib can't load the session's stored state. */
function sessionUnreadable(): BxapiProblem {
  return new BxapiProblem(
    500,
    { code: 'session_unreadable', detail: "The server can't load this session's stored state.", status: 500 },
    null,
  );
}

/** A 409 `session_busy` as bxapi answers it when another request holds the session for more than 5 seconds. */
function sessionBusy(): BxapiProblem {
  return new BxapiProblem(
    409,
    {
      code: 'session_busy',
      detail: 'Another request used the session for more than 5 seconds, so this request did nothing.',
      status: 409,
    },
    null,
  );
}

/**
 * Free readying (osrlib 2.33.0, bxapi 0.22.0). With the ruleset's `readying_takes_action` off, the `ready_item`
 * command is legal in a battle and on a grid and takes no time. Alice plays Wren, a fighter with a sword and a
 * shield who carries a short bow. Bob plays Brenna, a fighter with nothing to ready. Each table plays The Drowned
 * Bell with a fixed session seed.
 */
describe('osrlib 2.33.0: readying for free in a battle', () => {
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

  /** A table in a battle with the priory's two goblins, with Wren's shield worn and a short bow in her pack. */
  async function battle(readyingTakesAction: boolean): Promise<{ tableId: string; game: GameState }> {
    const tableId = (await createTable(referee, [alice, bob])).id;
    await referee.client.updateTable(tableId, {
      settings: { ruleset: { readying_takes_action: readyingTakesAction }, auto_resolve: false },
    });
    const wren = await createCharacter(alice, 'Wren', 'fighter', 61, tableId);
    const brenna = await createCharacter(bob, 'Brenna', 'fighter', 62, tableId);
    await alice.client.addToRoster(tableId, wren.id);
    await bob.client.addToRoster(tableId, brenna.id);
    await referee.client.startGame(tableId, { adventure_id: 'sample:the-drowned-bell', seed: 7 });
    for (const item of ['shield', 'short_bow', 'arrows']) {
      await referee.client.sendCommand(tableId, {
        command_type: 'grant_item',
        character_id: WREN,
        item_id: item,
      });
    }
    await alice.client.sendCommand(tableId, {
      command_type: 'equip_item',
      character_id: WREN,
      item_id: 'shield',
    });
    await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'priory' });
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
    const fight = await alice.client.sendCommand(tableId, { command_type: 'engage_battle' });
    expect(fight.game.mode).toBe('battle');
    expect(wielded(fight.game)).toEqual(['sword']);
    return { tableId, game: fight.game };
  }

  describe('with readying free', () => {
    let tableId: string;
    let game: GameState;

    beforeAll(async () => {
      ({ tableId, game } = await battle(false));
    });

    it("gives every player the game's setting and each declarer's readyings", async () => {
      const bobs = await bob.client.getGame(tableId);
      expect(bobs.ruleset?.readying_takes_action).toBe(false);
      expect(bobs.view.encounter?.readying_takes_action).toBe(false);
      expect(bobs.view.encounter?.ready_items[WREN]).toContainEqual({
        item_id: 'short_bow',
        rejections: [],
        puts_away: ['shield'],
      });
      expect(Object.keys(bobs.view.encounter?.ready_items ?? {}).sort()).toEqual([WREN, BRENNA]);
    });

    it('offers the ready_item command in the battle as a member command', () => {
      expect(game.commands.find((command) => command.command_type === 'ready_item')).toMatchObject({
        class: 'member',
        member_field: 'character_id',
      });
    });

    it("refuses a player who readies another player's member", async () => {
      await expect(
        bob.client.sendCommand(tableId, {
          command_type: 'ready_item',
          character_id: WREN,
          item_id: 'short_bow',
        }),
      ).rejects.toSatisfy((error) => isProblem(error, 'forbidden'));
    });

    it("readies the bow between rounds, keeps the round and Wren's declaration, and lets her declare a shot", async () => {
      const goblins = game.view.encounter?.groups[0]?.id;
      if (goblins === undefined) throw new Error('The battle has no monster group.');
      const declared = await alice.client.declare(tableId, WREN, {
        action: 'attack',
        target_group_id: goblins,
      });
      expect(declared.declared).toEqual([WREN]);
      const round = game.view.encounter?.battle_round;

      const result = await alice.client.sendCommand(tableId, {
        command_type: 'ready_item',
        character_id: WREN,
        item_id: 'short_bow',
      });
      expect(result.accepted).toBe(true);
      expect(result.events.map((event) => event.event_type)).toEqual(['item_readied']);
      expect(result.game.mode).toBe('battle');
      expect(result.game.view.encounter?.battle_round).toBe(round);
      expect(wielded(result.game)).toEqual(['sword', 'short_bow']);
      // The declaration Wren stored before she readied stays for the round.
      const after = await bob.client.getDeclarations(tableId);
      expect(after?.declarations[WREN]).toMatchObject({ action: 'attack', target_group_id: goblins });

      const shot = await alice.client.declare(tableId, WREN, {
        action: 'attack',
        target_group_id: goblins,
        weapon_id: 'short_bow',
      });
      expect(shot.refusals).toEqual([]);
      expect(shot.declarations[WREN]).toMatchObject({ weapon_id: 'short_bow' });
    });
  });

  describe('with readying taking the action', () => {
    it('leaves the ready_item command out of a battle, and bxapi refuses it', async () => {
      const { tableId, game } = await battle(true);
      expect(game.view.encounter?.readying_takes_action).toBe(true);
      expect(offers(game, 'ready_item')).toBe(false);
      const result = await alice.client.sendCommand(tableId, {
        command_type: 'ready_item',
        character_id: WREN,
        item_id: 'short_bow',
      });
      expect(result.accepted).toBe(false);
      expect(result.rejections.map((rejection) => rejection.code)).toEqual(['session.command.wrong_mode']);
    });
  });

  describe('when bxapi fails to list the commands after a command', () => {
    /**
     * Makes bxapi's list of commands fail with a problem while `fails` says so. Returns how many times the server has
     * read the list, and how to undo it.
     */
    function failCommands(fails: () => BxapiProblem | null): { reads: () => number; restore: () => void } {
      const bxapi = server.server.ctx.bxapi;
      const originalGet = bxapi.get.bind(bxapi);
      let reads = 0;
      bxapi.get = async <T>(path: string, query?: Parameters<typeof originalGet>[1]) => {
        if (path.endsWith('/commands')) reads += 1;
        const problem = path.endsWith('/commands') ? fails() : null;
        if (problem !== null) throw problem;
        return originalGet<T>(path, query);
      };
      return {
        reads: () => reads,
        restore: () => {
          bxapi.get = originalGet;
        },
      };
    }

    it("reads them again while the session is busy, so the answer has the new mode's commands", async () => {
      const { tableId } = await battle(false);
      let busy = 1;
      const { reads, restore } = failCommands(() => {
        if (busy === 0) return null;
        busy -= 1;
        return sessionBusy();
      });
      try {
        const result = await referee.client.sendCommand(tableId, {
          command_type: 'end_encounter',
          outcome: 'departed',
        });
        expect(result.accepted).toBe(true);
        expect(result.game.mode).toBe('exploring');
        expect(busy).toBe(0);
        // The busy read and the one after it. Every game state after that has this revision's commands.
        expect(reads()).toBe(2);
        expect(offers(result.game, 'move_party')).toBe(true);
        expect(offers(result.game, 'ready_item')).toBe(false);
      } finally {
        restore();
      }
    });

    it('stops asking again under the table lock once a read of the revision has failed while bxapi stays busy', async () => {
      const { tableId } = await battle(false);
      let failing = true;
      const { reads, restore } = failCommands(() => (failing ? sessionBusy() : null));
      try {
        const result = await referee.client.sendCommand(tableId, {
          command_type: 'end_encounter',
          outcome: 'departed',
        });
        expect(result.accepted).toBe(true);
        // Four reads after the command, then one before the game state goes to the table. The answer's own game
        // state doesn't read again.
        expect(reads()).toBe(5);
        failing = false;
        const state = await alice.client.getGame(tableId);
        expect(reads()).toBe(6);
        expect(offers(state, 'move_party')).toBe(true);
      } finally {
        restore();
      }
    });

    it('reads them again for the next game state when bxapi could not answer', async () => {
      const { tableId } = await battle(false);
      let failing = true;
      const { reads, restore } = failCommands(() => (failing ? sessionUnreadable() : null));
      try {
        const result = await referee.client.sendCommand(tableId, {
          command_type: 'end_encounter',
          outcome: 'departed',
        });
        expect(result.accepted).toBe(true);
        expect(result.game.mode).toBe('exploring');
        // bxapi can't read the session, so nothing asks twice: one read after the command, one before the push.
        expect(reads()).toBe(2);
        failing = false;
        const state = await alice.client.getGame(tableId);
        expect(reads()).toBe(3);
        expect(state.mode).toBe('exploring');
        expect(offers(state, 'move_party')).toBe(true);
        expect(offers(state, 'ready_item')).toBe(false);
      } finally {
        restore();
      }
    });
  });
});

describe('osrlib 2.33.0: loading a game while bxapi is busy', () => {
  let server: TestServer;
  let dataDir: string;

  afterAll(async () => {
    await server.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  it('reads the session again, and answers session_busy when bxapi stays busy', async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'bxvtt-busy-load-'));
    server = await startServer({ dataDir });
    const referee = await createUser(server, 'Rhea');
    const tableId = (await createTable(referee, [])).id;
    await referee.client.addToRoster(tableId, (await createCharacter(referee, 'Solo')).id);
    await referee.client.startGame(tableId, { adventure_id: 'builtin-barrow' });
    await server.close({ keepInBxapi: true });
    server = await startServer({ dataDir });
    referee.client = hearing(server, new BxvttClient({ baseUrl: server.url, token: referee.token }));

    const bxapi = server.server.ctx.bxapi;
    const originalGet = bxapi.get.bind(bxapi);
    let busy = 0;
    bxapi.get = async <T>(path: string, query?: Parameters<typeof originalGet>[1]) => {
      if (path.endsWith('/commands') && busy > 0) {
        busy -= 1;
        throw sessionBusy();
      }
      return originalGet<T>(path, query);
    };
    try {
      busy = 99;
      const failure = await referee.client.getGame(tableId).catch((error: unknown) => error);
      expect(isProblem(failure, 'session_busy')).toBe(true);
      busy = 2;
      const state = await referee.client.getGame(tableId);
      expect(busy).toBe(0);
      expect(offers(state, 'enter_dungeon')).toBe(true);
    } finally {
      bxapi.get = originalGet;
    }
  });
});

/** Readying for free on a grid. Alice plays Wren, alone, in the barrow's guard room. Bob sits at the table with no member. */
describe('osrlib 2.33.0: readying for free in a tactical battle', () => {
  let server: TestServer;

  afterAll(async () => {
    await server.close();
  });

  it('readies during the turn, and Wren keeps her action', async () => {
    server = await startServer();
    const referee = await createUser(server, 'Rhea');
    const alice = await createUser(server, 'Alice');
    const bob = await createUser(server, 'Bob');
    const tableId = (await createTable(referee, [alice, bob])).id;
    await referee.client.updateTable(tableId, {
      settings: { ruleset: { combat_mode: 'tactical', readying_takes_action: false }, auto_resolve: false },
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
    expect(fight.game.view.encounter?.readying_takes_action).toBe(false);

    await alice.client.openTacticalRound(tableId);
    const open = await alice.client.getGame(tableId);
    expect(open.view.encounter?.tactical?.acting).toContain(WREN);
    expect(open.view.encounter?.ready_items[WREN]).toContainEqual({
      item_id: 'short_bow',
      rejections: [],
      puts_away: ['shield'],
    });
    expect(offers(open, 'ready_item')).toBe(true);

    await expect(
      bob.client.sendCommand(tableId, {
        command_type: 'ready_item',
        character_id: WREN,
        item_id: 'short_bow',
      }),
    ).rejects.toSatisfy((error) => isProblem(error, 'forbidden'));

    const result = await alice.client.sendCommand(tableId, {
      command_type: 'ready_item',
      character_id: WREN,
      item_id: 'short_bow',
    });
    expect(result.accepted).toBe(true);
    expect(result.events.map((event) => event.event_type)).toEqual(['item_readied']);
    expect(wielded(result.game)).toEqual(['sword', 'short_bow']);
    // Wren's turn goes on, so she still acts and the server previews her turn.
    expect(result.game.view.encounter?.tactical?.acting).toContain(WREN);
    const tactical = await alice.client.getTactical(tableId);
    expect(tactical?.turns[WREN]).toBeDefined();
  });
});
