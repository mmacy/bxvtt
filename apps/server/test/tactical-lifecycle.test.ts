import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BxvttProblemError } from '@bxvtt/shared/client';
import type { GameState } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import { connect, createFromRoll, createTable, createUser, startServer } from './helpers';

/** Runs a request that the server must refuse, and returns the problem. */
async function refused(request: Promise<unknown>): Promise<BxvttProblemError> {
  try {
    await request;
  } catch (error) {
    if (error instanceof BxvttProblemError) return error;
    throw error;
  }
  throw new Error('The server accepted a request that it should have refused.');
}

/**
 * The life of a tactical battle's stored declarations, and the rules of the tactical routes that don't need a
 * whole fight. Each table is a referee, Alice with Brenna (character-0001), and Bob with Tomas (character-0002),
 * who meet the barrow's goblins.
 */
describe('a battle on a grid at the edges of the game', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let bob: TestUser;
  let seed = 90;

  beforeAll(async () => {
    server = await startServer();
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
  });

  afterAll(async () => {
    await server.close();
  });

  /** Starts a battle at a new table with the given combat mode, and returns the table and the game. */
  async function startBattle(combatMode: 'abstract' | 'tactical'): Promise<{ id: string; game: GameState }> {
    const table = await createTable(referee, [alice, bob], `Edges ${seed}`);
    await referee.client.updateTable(table.id, {
      settings: { ruleset: { combat_mode: combatMode }, auto_resolve: false, caller_user_id: alice.id },
    });
    const kit = (items: string[]) => ({
      alignment: 'lawful' as const,
      purchases: items.map((item_id) => ({ item_id })),
      equip_item_ids: items.filter((id) => id !== 'torch' && id !== 'tinder_box'),
    });
    const brenna = await createFromRoll(
      alice,
      { name: 'Brenna', class_id: 'fighter', ...kit(['sword', 'torch', 'tinder_box']) },
      (seed += 1),
      table.id,
    );
    const tomas = await createFromRoll(
      bob,
      { name: 'Tomas', class_id: 'fighter', ...kit(['sword']) },
      (seed += 1),
      table.id,
    );
    await alice.client.addToRoster(table.id, brenna.id);
    await bob.client.addToRoster(table.id, tomas.id);
    await referee.client.startGame(table.id, { adventure_id: 'builtin-barrow', seed: 5 });
    const send = (command: Record<string, unknown>) => alice.client.sendCommand(table.id, command as never);
    await send({ command_type: 'enter_dungeon', dungeon_id: 'barrow' });
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const lit = await send({
        command_type: 'light_source',
        character_id: 'character-0001',
        item_id: 'torch',
      });
      if (lit.messages.some((message) => message.includes('lights'))) break;
    }
    await send({ command_type: 'move_party', direction: 'east' });
    await send({ command_type: 'move_party', direction: 'east' });
    const { game } = await send({ command_type: 'engage_battle' });
    return { id: table.id, game };
  }

  const stored = (tableId: string) =>
    server.server.ctx.db.get('SELECT count(*) AS n FROM tactical_declarations WHERE table_id = ?', tableId);

  it('sends a table with abstract combat no tactical frame and a null slice in its snapshot', async () => {
    const { id, game } = await startBattle('abstract');
    expect(game.mode).toBe('battle');
    const ws = await connect(server, bob, id);
    try {
      const snapshot = ws.messages.find((message) => message.type === 'snapshot');
      expect(snapshot?.type === 'snapshot' ? snapshot.tactical : undefined).toBeNull();
      expect(await bob.client.getTactical(id)).toBeNull();
      await alice.client.declare(id, 'character-0001', { action: 'hold' });
      await bob.client.declare(id, 'character-0002', { action: 'hold' });
      const resolved = await referee.client.resolveRound(id);
      expect(resolved.accepted).toBe(true);
      expect(ws.messages.some((message) => message.type === 'declarations')).toBe(true);
      expect(ws.messages.some((message) => message.type === 'tactical')).toBe(false);
    } finally {
      ws.close();
    }
  });

  describe('with a tactical battle', () => {
    it('says null to a browser that connected after a restart, so the end of the battle reaches it', async () => {
      const { id } = await startBattle('tactical');
      const ws = await connect(server, bob, id);
      try {
        // The server forgets which tables it sent a state to, as a restart does. The snapshot teaches it again.
        server.server.ctx.game.tactical.forgetTable(id);
        const late = await connect(server, alice, id);
        late.close();
        await referee.client.declareTactical(id, 'character-0001', {});
        await referee.client.endGame(id);
        await new Promise((resolve) => setTimeout(resolve, 100));
        const last = ws.messages.filter((message) => message.type === 'tactical').at(-1);
        expect(last?.type === 'tactical' ? last.tactical : undefined).toBeNull();
      } finally {
        ws.close();
      }
    });

    it('clears the stored declarations when the game ends', async () => {
      const { id } = await startBattle('tactical');
      await bob.client.declareTactical(id, 'character-0002', { gaze_defense: 'avert_eyes' });
      expect(stored(id)).toEqual({ n: expect.any(Number) });
      expect((stored(id) as { n: number }).n).toBeGreaterThan(0);
      await referee.client.endGame(id);
      expect(stored(id)).toEqual({ n: 0 });
    });

    it('clears the stored declarations when a save is restored', async () => {
      const { id } = await startBattle('tactical');
      await bob.client.declareTactical(id, 'character-0002', { gaze_defense: 'avert_eyes' });
      const save = await referee.client.createSave(id, 'In the fight');
      await bob.client.declareTactical(id, 'character-0002', {});
      expect((stored(id) as { n: number }).n).toBeGreaterThan(0);
      const restored = await referee.client.restoreSave(id, save.id);
      expect(restored.mode).toBe('tactical');
      expect(stored(id)).toEqual({ n: 0 });
      expect((await referee.client.getTactical(id))?.declarations['character-0002']).toBeUndefined();
    });

    it('deletes the stored declarations with the table', async () => {
      const { id } = await startBattle('tactical');
      await bob.client.declareTactical(id, 'character-0002', { gaze_defense: 'avert_eyes' });
      expect((stored(id) as { n: number }).n).toBeGreaterThan(0);
      await referee.client.deleteTable(id);
      expect(stored(id)).toEqual({ n: 0 });
    });

    it('takes the acting member from action.character_id and not from a field at the top', async () => {
      const { id } = await startBattle('tactical');
      await alice.client.openTacticalRound(id);
      // Alice sends her own ID at the top and Tomas's in the action.
      const problem = await refused(
        alice.client.sendCommand(id, {
          command_type: 'take_tactical_action',
          character_id: 'character-0001',
          action: { character_id: 'character-0002', action: 'hold' },
        } as never),
      );
      expect(problem.problem.code).toBe('forbidden');
      expect(problem.problem.status).toBe(403);
    });

    it('refuses to open a round for a state the game has moved past, so a second click opens nothing', async () => {
      const { id, game } = await startBattle('tactical');
      const stale = await refused(alice.client.openTacticalRound(id, game.revision - 1));
      expect(stale.problem.code).toBe('revision_conflict');
      expect((await alice.client.getTactical(id))?.round_open).toBe(false);
      const opened = await alice.client.openTacticalRound(id, game.revision);
      expect(opened.accepted).toBe(true);
      expect(opened.tactical.round).toBe(1);
      // The same click again acts on the revision from before the round opened.
      const again = await refused(alice.client.openTacticalRound(id, game.revision));
      expect(again.problem.code).toBe('revision_conflict');
      expect((await alice.client.getTactical(id))?.round).toBe(1);
    });
  });
});
