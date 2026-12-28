import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { assertNoRefereeData } from '../src/referee-data';
import { connect, createCharacter, createTable, createUser, received, startServer } from './helpers';

it("corrects the player's chart without sending the referee's map or rolls", async () => {
  const marsh = await readFile(new URL('./fixtures/marsh.adventure.json', import.meta.url), 'utf8');
  const forest = marsh.replace('"swamp"', '"forest"').replace('"0101"', '"0304"');
  const server = await startServer({}, { 'forest.json': forest });
  try {
    const referee = await createUser(server, 'Rhea');
    const player = await createUser(server, 'Alice');
    const { id } = await createTable(referee, [player]);
    const wren = await createCharacter(player, 'Wren', 'fighter', 11, id);
    await player.client.addToRoster(id, wren.id);
    const { client } = referee;
    await client.startGame(id, { adventure_id: 'sample:forest', seed: 13 });
    const socket = await connect(server, player, id);
    try {
      await client.sendCommand(id, { command_type: 'set_out' });
      const march = await client.sendCommand(id, { command_type: 'travel', direction: 'north' });
      expect(march.game.referee?.journey).toMatchObject({ at: '0304', reckoned: '0403' });
      const before = await received(socket, 'game', ({ game }) => game?.revision === march.game.revision);
      expect(before.game?.view.travel?.at).toBe('0403');
      const result = await client.sendCommand(id, {
        command_type: 'place_party',
        location: { kind: 'wilderness' },
        hex: '0304',
      });
      expect(result.events.map((event) => event.event_type)).toContain('bearings_found');
      const after = await received(socket, 'game', ({ game }) => game?.revision === result.game.revision);
      expect(after.game?.view.travel?.at).toBe('0304');
      for (const message of socket.messages) assertNoRefereeData(message);
      expect(JSON.stringify(socket.messages)).not.toMatch(
        /"(journey|region|placement|encounter_table)":|"visibility":"referee"|"The reeds"/,
      );
    } finally {
      socket.close();
    }
  } finally {
    await server.close();
  }
});
