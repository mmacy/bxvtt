import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Command, GameEntry, GameEvent, GameState } from '@bxvtt/shared/protocol';
import type { TestConnection, TestServer, TestUser } from './helpers';
import {
  comparePlayerCopies,
  connect,
  createCharacter,
  createTable,
  createUser,
  findRefereeData,
  recordBxapi,
  startServer,
} from './helpers';

/**
 * The Sluice House: a row of four squares with a lever that a trigger gives its effect, a winch behind a gate, a
 * strongbox that holds the gate's key, two goblins whose answer to a parley ends the meeting, and a town whose text
 * follows a flag. Every referee note starts with `REFEREE-ONLY`. See `fixtures/README.md`.
 */
const FIXTURE = new URL('fixtures/sluice-house.adventure.json', import.meta.url);

const LEVER = { label: 'Pull the lever', before: 'An iron lever stands upright beside the sluice gate.' };
const LEVER_AFTER = 'An iron lever lies flat beside the open sluice gate.';
const WHEEL_ROOM = {
  before: 'The great wheel stands still, and the race is dry.',
  after: 'Water roars down the race, and the great wheel turns.',
};
const WINCH = {
  label: 'Wind the winch',
  refusal: "The winch is locked, and the lock wants the miller's seal.",
  success: 'The seal snaps off in the lock, and the winch turns.',
};
const TOWN = {
  before: 'A village beside a brimming millpond.',
  after: 'A village beside a bed of cracked mud, where the millpond was.',
};

type Feature = GameState['view']['explored'][number]['features'][number];

/** A game state as an HTTP response or a WebSocket frame holds it. */
interface ViewHolder {
  view: { explored: ReadonlyArray<{ features: readonly Feature[] }> };
}

/** The player view's entry for the feature whose description or label matches. */
function feature(game: ViewHolder, test: (feature: Feature) => boolean): Feature {
  const found = game.view.explored.flatMap((level) => level.features).find(test);
  if (found === undefined) throw new Error('The player view lists no such feature.');
  return found;
}

const lever = (game: ViewHolder) => feature(game, (f) => f.use_label === LEVER.label);
const winch = (game: ViewHolder) => feature(game, (f) => f.use_label === WINCH.label);

/** The entered area with an ID. */
function area(game: GameState, id: string) {
  const found = game.view.explored.flatMap((level) => level.areas).find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`The player view lists no area ${id}.`);
  return found;
}

describe('osrlib 2.29.0: features the players work, and text that follows the game', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let tableId: string;
  let ws: TestConnection;

  /** Sends a command as a user, and fails the test when bxapi refuses it. */
  async function send(command: Record<string, unknown>, by: TestUser = alice) {
    const result = await by.client.sendCommand(tableId, command as unknown as Command);
    expect(result.accepted, `${String(command.command_type)}: ${JSON.stringify(result.rejections)}`).toBe(
      true,
    );
    return result;
  }

  /** The game entries of a user's feed, oldest first. */
  async function entries(user: TestUser): Promise<GameEntry[]> {
    const page = await user.client.getFeed(tableId, { limit: 200 });
    return page.entries.filter((entry): entry is GameEntry => entry.kind === 'game');
  }

  beforeAll(async () => {
    server = await startServer();
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    tableId = (await createTable(referee, [alice], 'Sluice')).id;
    for (const [name, seed] of [
      ['Wren', 71],
      ['Osric', 72],
    ] as const) {
      const character = await createCharacter(alice, name, 'fighter', seed, tableId);
      await alice.client.addToRoster(tableId, character.id);
    }
    const document = JSON.parse(await readFile(FIXTURE, 'utf8')) as { kind: string };
    const adventureId = (await referee.client.uploadAdventure(tableId, document)).id;
    ws = await connect(server, alice, tableId);
    await referee.client.startGame(tableId, { adventure_id: adventureId, seed: 11 });
    await send({ command_type: 'enter_dungeon', dungeon_id: 'sluice' });
  });

  afterAll(async () => {
    ws.close();
    await server.close();
  });

  it('lists a feature the party can work in explored, never in features_here', async () => {
    const { game } = await send({ command_type: 'move_party', direction: 'east' });
    expect(game.view.features_here).toEqual([]);
    expect(lever(game)).toMatchObject({
      kind: 'custom',
      description: LEVER.before,
      use_label: LEVER.label,
      use_rejections: [],
    });
    expect(lever(game).id).toMatch(/^feature:/);
    expect(feature(game, (f) => f.description.startsWith('A cracked millstone'))).toMatchObject({
      use_label: '',
      use_rejections: [],
    });
    expect(area(game, 'wheel_room').description).toBe(WHEEL_ROOM.before);
  });

  it("refuses a player's raw feature ID without asking bxapi, and lets a referee send it", async () => {
    const calls = recordBxapi(server);
    try {
      const raw = await alice.client.sendCommand(tableId, {
        command_type: 'use_feature',
        feature_id: 'lever',
      });
      expect(raw.accepted).toBe(false);
      expect(raw.rejections).toEqual([{ code: 'exploration.feature.unknown', params: { feature: 'lever' } }]);
      const pile = await alice.client.sendCommand(tableId, {
        command_type: 'use_feature',
        feature_id: 'pile',
      });
      expect(pile.rejections.map((rejection) => rejection.code)).toEqual(['exploration.feature.unknown']);
      expect(calls.posts('/commands')).toEqual([]);
    } finally {
      calls.stop();
    }
    // The authored ID reaches only what the handle reaches, so the referee's tools may send it.
    const game = await alice.client.getGame(tableId);
    const refused = await referee.client.sendCommand(tableId, {
      command_type: 'use_feature',
      feature_id: winch(game).id,
    });
    expect(refused.accepted).toBe(false);
  });

  it("gives a refused gate the author's refusal, in the view and in the command's answer", async () => {
    const game = await alice.client.getGame(tableId);
    const expected = [{ code: 'exploration.feature.gate_refused', params: { refusal: WINCH.refusal } }];
    expect(winch(game).use_rejections).toMatchObject(expected);
    const refused = await alice.client.sendCommand(tableId, {
      command_type: 'use_feature',
      feature_id: winch(game).id,
    });
    expect(refused.accepted).toBe(false);
    expect(refused.rejections).toMatchObject(expected);
  });

  it('works the lever, and the next view has the new text with no event about it', async () => {
    const before = await alice.client.getGame(tableId);
    const used = await send({ command_type: 'use_feature', feature_id: lever(before).id });
    const event = used.events.find((e) => e.event_type === 'feature_used') as
      Record<string, unknown> | undefined;
    // A player's copy has the handle, and blanks the authored ID.
    expect(event).toMatchObject({
      feature_id: '',
      feature_handle: lever(before).id,
      label: LEVER.label,
      area_id: 'wheel_room',
      narrative: null,
    });
    expect(lever(used.game).description).toBe(LEVER_AFTER);
    expect(area(used.game, 'wheel_room').description).toBe(WHEEL_ROOM.after);
    // The trigger's journal line reaches the players.
    expect(used.game.view.journal.map((line) => line.text)).toContain('The sluice gate grinds open.');
    // The socket's game frame carries the same text.
    const frame = ws.messages.findLast((message) => message.type === 'game');
    expect(frame?.type === 'game' && frame.game !== null ? lever(frame.game).description : null).toBe(
      LEVER_AFTER,
    );
    const entry = (await entries(alice)).at(-1);
    expect(entry?.command_type).toBe('use_feature');
    expect(entry?.events.map((e) => e.event_type)).toContain('feature_used');
  });

  it('works the winch once the party carries the seal, with the gate text on the event', async () => {
    await send({ command_type: 'move_party', direction: 'east' });
    const game = await alice.client.getGame(tableId);
    const box = feature(game, (f) => f.kind === 'treasure_cache');
    const taken = await send({ command_type: 'take_treasure', feature_id: box.id });
    // An emptied cache shows the text its author wrote for it.
    expect(feature(taken.game, (f) => f.id === box.id).description).toBe(
      'The strongbox stands open and empty.',
    );
    await send({ command_type: 'move_party', direction: 'west' });
    const here = await alice.client.getGame(tableId);
    expect(winch(here).use_rejections).toEqual([]);
    const used = await send({ command_type: 'use_feature', feature_id: winch(here).id });
    const types = used.events.map((e) => e.event_type);
    // The gate takes the seal first, and names it as the players know it.
    expect(types.indexOf('item_consumed')).toBeLessThan(types.indexOf('feature_used'));
    const consumed = used.events.find((e) => e.event_type === 'item_consumed') as
      Record<string, unknown> | undefined;
    expect(Object.values(consumed?.valuable_names ?? {})).toEqual(["The miller's seal"]);
    expect(used.events.find((e) => e.event_type === 'feature_used')).toMatchObject({
      label: WINCH.label,
      narrative: WINCH.success,
    });
  });

  it('answers a parley, and the trigger ends the meeting inside the same command', async () => {
    await send({ command_type: 'move_party', direction: 'east' });
    const met = await send({ command_type: 'move_party', direction: 'east' });
    expect(met.game.mode).toBe('encounter');
    const talked = await send({ command_type: 'parley', character_id: 'character-0002' });
    const answer = talked.events.find((e: GameEvent) => e.event_type === 'parley_answered');
    expect(answer).toMatchObject({ character_id: 'character-0002', visibility: 'player' });
    expect(talked.mode).toBe('exploring');
    expect(talked.game.mode).toBe('exploring');
  });

  it("keeps time_elapsed from players, and shows the town's new text in town", async () => {
    // The pond drains two turns after the sluice opened, and the referee's log says when.
    await send({ command_type: 'advance_time', n: 2, unit: 'turn' }, referee);
    const refereeTypes = (await entries(referee)).flatMap((entry) => entry.events.map((e) => e.event_type));
    expect(refereeTypes).toContain('time_elapsed');
    // Every check hits a row that is absent, and only the referee reads which.
    const checks = (await entries(referee))
      .flatMap((entry) => entry.events)
      .filter((e) => e.event_type === 'wandering_check');
    expect(checks.length).toBeGreaterThan(0);
    for (const check of checks)
      expect(check).toMatchObject({ encounter: false, absent_row: "the miller's rats" });
    const playerTypes = (await entries(alice)).flatMap((entry) => entry.events.map((e) => e.event_type));
    expect(playerTypes).not.toContain('time_elapsed');
    for (let step = 0; step < 3; step += 1) await send({ command_type: 'move_party', direction: 'west' });
    const { game } = await send({ command_type: 'travel_to_town' });
    expect(game.mode).toBe('town');
    expect(game.view.town_description).toBe(TOWN.after);
  });

  it("matches the engine's player copies and sends a player no referee data", async () => {
    const game = await referee.client.getGame(tableId);
    const report = await comparePlayerCopies(server, game.session_id, ['character-0001', 'character-0002']);
    expect(report.problems).toEqual([]);
    expect(report.types).toEqual(expect.arrayContaining(['feature_used', 'parley_answered']));
    const texts = [...alice.received, ...ws.messages.map((message) => JSON.stringify(message))];
    expect(findRefereeData(texts, ['REFEREE-ONLY', '"time_elapsed"', '"flag_rounds"'])).toEqual([]);
    // The referee received the referee data, so the scan would have found it.
    const refereeTexts = JSON.stringify([
      await referee.client.getRefereeState(tableId),
      await referee.client.getFeed(tableId, { limit: 200 }),
    ]);
    expect(refereeTexts).toContain('"flag_rounds"');
    expect(refereeTexts).toContain('"time_elapsed"');
  });
});

describe("osrlib 2.36.0: players read an adventure's own creature by its player_intro alone", () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let tableId: string;

  afterAll(async () => {
    await server.close();
  });

  it("never sends a player the intro of the adventure's own template", async () => {
    server = await startServer();
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    tableId = (await createTable(referee, [alice], 'Sluice')).id;
    const character = await createCharacter(alice, 'Wren', 'fighter', 71, tableId);
    await alice.client.addToRoster(tableId, character.id);
    // The granary holds one giant rat from the catalog and two from the adventure's own templates, whose intros are the
    // referee's text. The first keeps the catalog's name and kind and has no text for the players. The second has some.
    const rat = await server.server.ctx.bxapi.get<Record<string, unknown>>('/v1/rules/monsters/giant_rat');
    const catalogIntro = rat.intro;
    const { overrides_applied: _overrides, ...template } = rat;
    const document = JSON.parse(await readFile(FIXTURE, 'utf8')) as {
      kind: string;
      payload: {
        monsters: unknown[];
        dungeons: Array<{ levels: Array<{ areas: Array<{ encounter: { monsters: unknown[] } | null }> }> }>;
      };
    };
    document.payload.monsters = [
      {
        ...template,
        id: 'masked_rat',
        family_id: 'giant_rat',
        intro: 'REFEREE-ONLY The miller, in a rat mask.',
      },
      {
        ...template,
        id: 'king_rat',
        name: 'King Rat',
        display_name: 'crowned rat',
        display_name_plural: 'crowned rats',
        intro: "REFEREE-ONLY The miller's brother, under a curse.",
        player_intro: 'A fat old rat in a paper crown.',
      },
    ];
    const line = (template_id: string) => ({
      template_id,
      count_dice: null,
      count_fixed: 1,
      hit_points: null,
      leader_line: null,
    });
    for (const area of document.payload.dungeons
      .flatMap((dungeon) => dungeon.levels)
      .flatMap((l) => l.areas)) {
      if (area.encounter !== null)
        area.encounter.monsters = [line('giant_rat'), line('masked_rat'), line('king_rat')];
    }
    const adventureId = (await referee.client.uploadAdventure(tableId, document)).id;
    const ws = await connect(server, alice, tableId);
    try {
      await referee.client.startGame(tableId, { adventure_id: adventureId, seed: 11 });
      await alice.client.sendCommand(tableId, { command_type: 'enter_dungeon', dungeon_id: 'sluice' });
      for (let step = 0; step < 3; step += 1)
        await alice.client.sendCommand(tableId, { command_type: 'move_party', direction: 'east' });
      const game = await alice.client.getGame(tableId);
      expect(game.mode).toBe('encounter');
      expect(game.view.encounter?.groups.map((group) => group.intro)).toEqual([
        catalogIntro,
        '',
        'A fat old rat in a paper crown.',
      ]);
      expect(JSON.stringify(await alice.client.getFeed(tableId, { limit: 200 }))).toContain(
        'encounter_started',
      );
      const texts = [...alice.received, ...ws.messages.map((message) => JSON.stringify(message))];
      expect(findRefereeData(texts, ['REFEREE-ONLY'])).toEqual([]);
    } finally {
      ws.close();
    }
  });
});
