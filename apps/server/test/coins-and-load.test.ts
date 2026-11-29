import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameState } from '@bxvtt/shared/protocol';
import { contextFromPlayerView, describeEvents, describeRejections } from '@bxvtt/shared/text';
import type { TestConnection, TestServer, TestUser } from './helpers';
import {
  connect,
  createCharacter,
  createTable,
  createUser,
  findRefereeData,
  received,
  startServer,
} from './helpers';

/** A member's purse as the view states it, by denomination. */
function purseOf(member: GameState['view']['party'][number] | undefined): Record<string, number> {
  const purse: unknown = member?.inventory.purse;
  return typeof purse === 'object' && purse !== null ? (purse as Record<string, number>) : {};
}

/**
 * The coin exchange and the referee's carrying-treasure judgment (osrlib 2.15.0). Both go through the command
 * route, so these tests check who may send them and what each role receives.
 */
describe('exchanging coins and judging carried treasure', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let bob: TestUser;
  let tableId: string;
  let aliceWs: TestConnection;
  let game: GameState;

  beforeAll(async () => {
    server = await startServer();
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
    tableId = (await createTable(referee, [alice, bob])).id;
    await alice.client.addToRoster(tableId, (await createCharacter(alice, 'Brenna', 'fighter', 41)).id);
    await bob.client.addToRoster(tableId, (await createCharacter(bob, 'Tomas', 'cleric', 42)).id);
    aliceWs = await connect(server, alice, tableId);
    game = await referee.client.startGame(tableId, { adventure_id: 'builtin-barrow', seed: 7 });
  });

  afterAll(async () => {
    aliceWs.close();
    await server.close();
  });

  it('lets the player in a seat exchange that member coins, and nobody else', async () => {
    expect(purseOf(game.view.party[0]).gp ?? 0).toBeGreaterThanOrEqual(13);
    const exchange = {
      command_type: 'exchange_coins',
      character_id: 'character-0001',
      coins: { gp: 5 },
      into: 'sp',
    };
    await expect(bob.client.sendCommand(tableId, exchange)).rejects.toMatchObject({ code: 'forbidden' });
    const done = await alice.client.sendCommand(tableId, exchange, game.revision);
    expect(done.accepted).toBe(true);
    expect(done.events).toEqual([
      expect.objectContaining({
        event_type: 'coins_exchanged',
        visibility: 'player',
        character_id: 'character-0001',
        given: expect.objectContaining({ gp: 5 }) as unknown,
        received: expect.objectContaining({ sp: 50 }) as unknown,
      }),
    ]);
    const brenna = done.game.view.party[0];
    expect(purseOf(brenna).sp).toBe(50);
    expect(brenna?.encumbrance?.carried_coins).toBeGreaterThan(0);
    game = done.game;

    // The line the feed shows, as the text layer words it.
    const lines = describeEvents(done.events, contextFromPlayerView(done.game.view));
    expect(lines.map((line) => line.text)).toEqual(['Brenna exchanges 5 gold pieces for 50 silver pieces.']);
    // The other players hear of it as a feed entry, like any accepted command.
    const entry = await received(
      aliceWs,
      'feed',
      (message) =>
        message.entry.kind === 'game' &&
        message.entry.events.some((event) => event.event_type === 'coins_exchanged'),
    );
    expect(entry.entry.visibility).toBe('everyone');
  });

  it('refuses an exchange that leaves a remainder, with the amount that works', async () => {
    const refused = await alice.client.sendCommand(tableId, {
      command_type: 'exchange_coins',
      character_id: 'character-0001',
      coins: { gp: 13 },
      into: 'pp',
    });
    expect(refused.accepted).toBe(false);
    expect(refused.rejections).toEqual([
      {
        code: 'town.exchange.inexact',
        params: { character: 'character-0001', into: 'pp', remainder_cp: 300, coin: 'gp', exact_amount: 10 },
      },
    ]);
    expect(describeRejections(refused.rejections, contextFromPlayerView(refused.game.view))).toEqual([
      "Brenna can't exchange that into platinum pieces exactly. Brenna can exchange 10 gold pieces.",
    ]);
    // The refusal changes nothing.
    expect(refused.revision).toBe(game.revision);
  });

  it('lets only a referee judge that a member carries treasure, and tells the players', async () => {
    const judgment = {
      command_type: 'set_carrying_treasure',
      character_id: 'character-0001',
      carrying: true,
    };
    await expect(alice.client.sendCommand(tableId, judgment)).rejects.toMatchObject({
      code: 'referee_command',
    });
    const set = await referee.client.sendCommand(tableId, judgment);
    expect(set.accepted).toBe(true);
    expect(set.events).toEqual([
      expect.objectContaining({
        event_type: 'carrying_treasure_set',
        visibility: 'player',
        character_id: 'character-0001',
        carrying: true,
      }),
    ]);
    const push = await received(
      aliceWs,
      'game',
      (message) => message.game?.view.party[0]?.encumbrance?.carrying_treasure === true,
    );
    expect(push.game?.referee).toBeNull();
    const entry = await received(
      aliceWs,
      'feed',
      (message) =>
        message.entry.kind === 'game' &&
        message.entry.events.some((event) => event.event_type === 'carrying_treasure_set'),
    );
    expect(entry.entry.visibility).toBe('everyone');
    const lines = describeEvents(set.events, contextFromPlayerView(set.game.view));
    expect(lines.map((line) => line.text)).toEqual([
      'Brenna is now carrying a significant amount of treasure.',
    ]);

    // Judging the same thing again changes nothing, so it makes no event and no revision.
    const again = await referee.client.sendCommand(tableId, judgment);
    expect(again.accepted).toBe(true);
    expect(again.events).toEqual([]);
  });

  it('sends a player nothing from the referee for either command', async () => {
    expect(findRefereeData([...alice.received, ...aliceWs.messages.map((m) => JSON.stringify(m))])).toEqual(
      [],
    );
  });
});
