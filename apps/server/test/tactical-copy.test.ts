import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameEvent } from '@bxvtt/shared/protocol';
import type { TestServer, TestUser } from './helpers';
import { createFromRoll, createTable, createUser, startServer } from './helpers';

/** The event types that osrlib 2.24.0 added for a battle on a grid. */
const TACTICAL_TYPES = new Set([
  'battlefield_set',
  'combatant_blocked',
  'combatant_faced',
  'combatant_left',
  'combatant_moved',
  'combatant_placed',
  'tactical_initiative_rolled',
  'tactical_round',
  'tactical_turn',
]);

type Loose = Record<string, unknown>;

/**
 * A player's copy of the tactical events of a battle, as bxvtt sends it, against the copy of the same events that
 * bxapi makes (`GET /v1/sessions/{id}/events?visibility=player`). The two must be equal. The one difference is on
 * purpose: bxvtt also leaves out the numbers behind a monster's initiative roll, as it does for an abstract battle.
 */
describe("a player's copy of a tactical battle against bxapi's", () => {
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

  it('is equal for every tactical event, over a fight of five rounds', async () => {
    const table = await createTable(referee, [alice], 'Tactical copy');
    await referee.client.updateTable(table.id, {
      settings: { ruleset: { combat_mode: 'tactical' }, auto_resolve: false },
    });
    const kit = ['leather', 'sword', 'torch', 'torch', 'tinder_box'];
    for (let index = 0; index < 3; index += 1) {
      const fighter = await createFromRoll(
        alice,
        {
          name: `Fighter ${index}`,
          class_id: 'fighter',
          alignment: 'lawful',
          purchases: kit.map((item_id) => ({ item_id })),
          equip_item_ids: ['leather', 'sword'],
        },
        70 + index,
        table.id,
      );
      await alice.client.addToRoster(table.id, fighter.id);
    }
    const mage = await createFromRoll(
      alice,
      {
        name: 'Mage',
        class_id: 'magic_user',
        alignment: 'neutral',
        starting_spell_ids: ['sleep'],
        purchases: [{ item_id: 'dagger' }],
        equip_item_ids: ['dagger'],
      },
      80,
      table.id,
    );
    await alice.client.addToRoster(table.id, mage.id);
    const started = await referee.client.startGame(table.id, { adventure_id: 'builtin-barrow', seed: 5 });
    const send = (command: Record<string, unknown>) => referee.client.sendCommand(table.id, command as never);

    await send({ command_type: 'enter_dungeon', dungeon_id: 'barrow' });
    // Lighting a torch takes a roll, so the party tries until the torch is lit.
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const lit = await send({
        command_type: 'light_source',
        character_id: 'character-0001',
        item_id: 'torch',
      });
      if (lit.messages.some((message) => message.includes('lights'))) break;
    }
    await send({ command_type: 'move_party', direction: 'east' });
    const met = await send({ command_type: 'move_party', direction: 'east' });
    // Invisibility is the one thing that hides a monster on the map, so the mage reads a scroll of invisibility
    // at one of the monsters before the battle opens.
    const hidden = met.game.view.encounter?.groups[0]?.members[0]?.id ?? '';
    expect(hidden).toMatch(/^monster-\d+$/);
    const granted = await send({
      command_type: 'grant_item',
      character_id: 'character-0004',
      item_id: 'spell_scroll_1',
      spell_ids: ['invisibility'],
    });
    // The scroll is the party's one magic item.
    const scroll = Object.keys(granted.game.view.item_names).find((id) => /^magic-item-\d+$/.test(id)) ?? '';
    const read = await send({
      command_type: 'use_item',
      character_id: 'character-0004',
      item_id: scroll,
      targets: [hidden],
    });
    expect(read.rejections).toEqual([]);
    let game = (await send({ command_type: 'engage_battle' })).game;
    expect(game.mode).toBe('tactical');
    // Each round: open it, then each member in turn walks toward the nearest monster or strikes it.
    for (let round = 0; round < 5 && game.mode === 'tactical'; round += 1) {
      game = (await referee.client.openTacticalRound(table.id)).game;
      for (let turn = 0; turn < 6 && game.mode === 'tactical'; turn += 1) {
        const tactical = game.view.encounter?.tactical;
        const member = tactical?.acting[0];
        if (tactical === undefined || tactical === null || member === undefined) break;
        const mine = tactical.combatants.find((combatant) => combatant.id === member);
        const foe = tactical.combatants.find((combatant) => combatant.side === 'monsters');
        if (mine !== undefined && foe !== undefined) {
          const dx = foe.square[0] - mine.square[0];
          const dy = foe.square[1] - mine.square[1];
          if (Math.max(Math.abs(dx), Math.abs(dy)) > 1) {
            const step = [mine.square[0] + Math.sign(dx), mine.square[1] + Math.sign(dy)];
            await send({ command_type: 'move_combatant', character_id: member, path: [mine.square, step] });
          } else {
            const action = { character_id: member, action: 'attack', targets: [foe.id], weapon_id: 'sword' };
            await send({ command_type: 'take_tactical_action', action });
          }
        }
        game = (await send({ command_type: 'end_tactical_turn' })).game;
      }
    }

    const events = (visibility: 'player' | 'referee') =>
      server.server.ctx.bxapi
        .get<{ events: Loose[] }>(`/v1/sessions/${started.session_id}/events`, {
          visibility,
          limit: 500,
          after: 0,
        })
        .then((page) => page.events);
    const tactical = (list: readonly Loose[]) =>
      list.filter((event) => TACTICAL_TYPES.has(String(event.event_type)));
    const engine = tactical(await events('player'));
    const refereeCopies = tactical(await events('referee')).filter((event) => event.visibility === 'player');

    // What alice received: the events of every feed entry of the game, in order.
    const feed = await alice.client.getFeed(table.id, { limit: 200 });
    const received = tactical(
      feed.entries.flatMap((entry) => (entry.kind === 'game' ? (entry.events as unknown as Loose[]) : [])),
    );

    // The fight has every kind of event that this test means to compare.
    const types = new Set(engine.map((event) => String(event.event_type)));
    for (const type of [
      'battlefield_set',
      'combatant_placed',
      'combatant_moved',
      'tactical_initiative_rolled',
    ]) {
      expect(types.has(type), type).toBe(true);
    }
    expect(types.has('tactical_round')).toBe(true);
    expect(types.has('tactical_turn')).toBe(true);
    // The referee's copy of a roll lists the invisible monster as unseen, and the player's copy of the same roll lists
    // no monster the party can't see.
    const rolls = refereeCopies.filter((event) => event.event_type === 'tactical_initiative_rolled');
    expect(rolls.some((event) => (event.unseen as string[]).includes(hidden))).toBe(true);
    expect(
      engine
        .filter((event) => event.event_type === 'tactical_initiative_rolled')
        .every((event) => (event.unseen as string[]).length === 0),
    ).toBe(true);
    // A field built from the map states no size to the players.
    expect(received.find((event) => event.event_type === 'battlefield_set')).toMatchObject({
      code: 'tactical.field.derived',
      width: null,
      height: null,
    });

    // Take out of the engine's copy what bxvtt leaves out on purpose, as it does for an abstract battle: the numbers
    // behind a monster's initiative roll, and the rolls of a party entry that broke a tie with the monsters. bxvtt puts
    // the winner of the two sides' rolls in their place when the copy lists a monster, and leaves out the entry for the
    // monsters' side when it lists none.
    const expected = engine.map((event) => {
      if (event.event_type !== 'tactical_initiative_rolled') return event;
      const entries = (event.entries as Array<Loose>).map((entry) => {
        if (entry.key !== 'party')
          return String(entry.key).startsWith('character-') ? entry : { key: entry.key };
        const rolls = entry.rolls as number[];
        return event.mode === 'side' && rolls.length > 1 ? { ...entry, rolls: rolls.slice(-1) } : entry;
      });
      const listed = (event.order as string[]).some((key) => key.startsWith('monster-'));
      const [party, monsters] = ['party', 'monsters'].map((key) =>
        Number((event.entries as Array<Loose>).find((entry) => entry.key === key)?.total),
      );
      if (event.mode === 'side' && !listed)
        return { ...event, entries: entries.filter((entry) => entry.key === 'party') };
      if (event.mode !== 'side' || party === undefined || monsters === undefined)
        return { ...event, entries };
      return { ...event, entries, winner: party > monsters ? 'party' : 'monsters' };
    });
    expect(received).toEqual(expected);
    // Nothing a player received is a referee event.
    expect(received.every((event) => (event as unknown as GameEvent).visibility === 'player')).toBe(true);
  }, 60_000);
});
