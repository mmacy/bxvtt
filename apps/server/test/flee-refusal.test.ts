import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contextFromPlayerView, describeRejection, type ParamMap } from '@bxvtt/shared/text';
import type { TestServer } from './helpers';
import { createCharacter, createTable, createUser, startServer } from './helpers';

describe('the flee refusal for a member who is carrying too much', () => {
  let server: TestServer;

  beforeAll(async () => {
    server = await startServer();
  });

  afterAll(async () => {
    await server.close();
  });

  it('names the member and the reason, and reads as the flee menu words it', async () => {
    const referee = await createUser(server, 'Ref');
    const player = await createUser(server, 'Player');
    const tableId = (await createTable(referee, [player])).id;
    const wren = await createCharacter(player, 'Wren', 'fighter', 1);
    await player.client.addToRoster(tableId, wren.id);
    const game = await referee.client.startGame(tableId, { adventure_id: 'builtin-barrow', seed: 1 });
    let state = (
      await player.client.sendCommand(
        tableId,
        { command_type: 'enter_dungeon', dungeon_id: 'barrow' },
        game.revision,
      )
    ).game;
    for (const direction of ['east', 'east']) {
      state = (
        await player.client.sendCommand(tableId, { command_type: 'move_party', direction }, state.revision)
      ).game;
    }
    // Seed 1 meets the guard room's monsters two steps east of the entrance.
    expect(state.mode).toBe('encounter');
    expect(state.view.encounter?.evade_rejections.none).toEqual([]);

    // The session doesn't check weight, so a referee's grant can overload a member.
    const granted = await referee.client.sendCommand(tableId, {
      command_type: 'grant_coins',
      character_id: 'character-0001',
      coins: { gp: 20000 },
    });
    expect(granted.accepted).toBe(true);

    const view = (await player.client.getGame(tableId)).view;
    const plain = view.encounter?.evade_rejections.none ?? [];
    expect(plain).toEqual([
      expect.objectContaining({
        code: 'encounter.evade.cannot_move',
        params: { character: 'character-0001', reason: 'overloaded' },
      }),
    ]);
    const [refusal] = plain;
    const ctx = contextFromPlayerView(view);
    expect(describeRejection({ code: refusal?.code ?? '', params: refusal?.params as ParamMap }, ctx)).toBe(
      'Wren is carrying too much to run.',
    );
  });
});
