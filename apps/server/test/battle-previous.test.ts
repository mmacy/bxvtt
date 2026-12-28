import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BxvttClient } from '@bxvtt/shared/client';
import { DeclarationBody, type DeclarationsState, type GameState } from '@bxvtt/shared/protocol';
import { findRepoRoot } from '../src/config';
import type { TestConnection, TestServer, TestUser } from './helpers';
import { connect, createCharacter, createTable, createUser, received, startServer, hearing } from './helpers';

/** The fields a stored declaration may carry, which are bxapi's `BattleDeclaration` fields and nothing else. */
const DECLARATION_FIELDS = new Set(Object.keys(DeclarationBody.shape));

/**
 * Last round's declarations at a shared table. Alice plays Tess the thief, Bob plays Brenna the fighter, and the
 * referee plays Brock, another fighter. They meet the two goblins of The Drowned Bell's
 * guardroom, 30 feet away.
 */
describe("last round's declarations", () => {
  let dataDir: string;
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let bob: TestUser;
  let tableId: string;
  let bobWs: TestConnection;
  let game: GameState;

  beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'bxvtt-previous-'));
    const bell = await readFile(`${findRepoRoot()}/adventures/the-drowned-bell.json`, 'utf8');
    server = await startServer({ dataDir }, { 'the-drowned-bell.json': bell });
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    bob = await createUser(server, 'Bob');
    tableId = (await createTable(referee, [alice, bob])).id;
    const tess = await createCharacter(alice, 'Tess', 'thief', 60);
    const brenna = await createCharacter(bob, 'Brenna', 'fighter', 61);
    const brock = await createCharacter(referee, 'Brock', 'fighter', 62);
    await alice.client.addToRoster(tableId, tess.id);
    await bob.client.addToRoster(tableId, brenna.id);
    await referee.client.addToRoster(tableId, brock.id);
    await referee.client.startGame(tableId, { adventure_id: 'sample:the-drowned-bell', seed: 7 });
    await referee.client.updateTable(tableId, { settings: { auto_resolve: false } });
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
    game = (await alice.client.sendCommand(tableId, { command_type: 'engage_battle' })).game;
    expect(game.mode).toBe('battle');
    bobWs = await connect(server, bob, tableId);
  });

  afterAll(async () => {
    bobWs.close();
    await server.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const group = () => game.view.encounter?.groups[0]?.id ?? '';

  it('has none in round 1', async () => {
    const state = await bob.client.getDeclarations(tableId);
    // bxapi counts the rounds that resolved, so the first round is round 0 until it resolves.
    expect(state?.round).toBe(0);
    expect(state?.previous).toEqual({});
  });

  it('keeps each member’s declaration from the round that resolved, with a hold for a member a referee filled in', async () => {
    await alice.client.declare(tableId, 'character-0001', { action: 'hold' });
    await bob.client.declare(tableId, 'character-0002', {
      action: 'move',
      move: 'close',
      target_group_id: group(),
    });
    // Brock never declares, so the referee's early resolve holds for him.
    const result = await referee.client.resolveRound(tableId, true);
    expect(result.accepted).toBe(true);
    game = result.game;
    expect(result.declarations.round).toBe(1);
    // The round that resolved is numbered from 1 in its `battle_round` event, so `previous` is the declarations of
    // the round whose number is now `round`, and the next round to declare is `round + 1`.
    const started = (await bob.client.getFeed(tableId, { limit: 50 })).entries
      .flatMap((entry) => (entry.kind === 'game' ? entry.events : []))
      .find((event) => event.event_type === 'battle_round');
    expect(started?.event_type === 'battle_round' ? started.round : null).toBe(result.declarations.round);
    expect(result.declarations.declarations).toEqual({});
    expect(result.declarations.previous).toEqual({
      'character-0001': { character_id: 'character-0001', action: 'hold' },
      'character-0002': {
        character_id: 'character-0002',
        action: 'move',
        move: 'close',
        target_group_id: group(),
      },
      'character-0003': { character_id: 'character-0003', action: 'hold' },
    });
  });

  it('gives a player the same previous declarations as the referee, with only the fields a declaration has', async () => {
    const forReferee = await referee.client.getDeclarations(tableId);
    const forBob = await bob.client.getDeclarations(tableId);
    expect(forBob?.previous).toEqual(forReferee?.previous);
    const pushed = await received(
      bobWs,
      'declarations',
      (message) => Object.keys(message.declarations?.previous ?? {}).length === 3,
    );
    expect(pushed.declarations?.previous).toEqual(forReferee?.previous);
    // A previous declaration carries nothing that the round's declarations don't: no field outside bxapi's
    // declaration, and not who saved it.
    for (const state of [forBob, pushed.declarations] as Array<DeclarationsState | null | undefined>) {
      for (const declaration of Object.values(state?.previous ?? {})) {
        expect(Object.keys(declaration).every((key) => DECLARATION_FIELDS.has(key))).toBe(true);
      }
      const text = JSON.stringify(state?.previous);
      for (const user of [referee, alice, bob]) expect(text).not.toContain(user.id);
    }
  });

  it('still previews the plan when a stored attack names a withdrawal, which no candidate can make', async () => {
    const state = await bob.client.declare(tableId, 'character-0002', {
      action: 'attack',
      move: 'fighting_withdrawal',
      target_group_id: group(),
    });
    expect(state.preview_unavailable).toBe(false);
    expect(state.projection).not.toBeNull();
    expect(state.projection?.attack_kinds?.['character-0002']).toBeUndefined();
    await bob.client.clearDeclaration(tableId, 'character-0002');
  });

  it('keeps them across a restart', async () => {
    await server.close({ keepInBxapi: true });
    server = await startServer({ dataDir });
    bob = { ...bob, client: hearing(server, new BxvttClient({ baseUrl: server.url, token: bob.token })) };
    referee = {
      ...referee,
      client: hearing(server, new BxvttClient({ baseUrl: server.url, token: referee.token })),
    };
    bobWs = await connect(server, bob, tableId);
    const state = await bob.client.getDeclarations(tableId);
    expect(Object.keys(state?.previous ?? {})).toEqual([
      'character-0001',
      'character-0002',
      'character-0003',
    ]);
  });

  it('replaces them with the next round’s, and clears them when the battle ends', async () => {
    await referee.client.declare(tableId, 'character-0002', { action: 'hold' });
    const second = await referee.client.resolveRound(tableId, true);
    expect(second.accepted).toBe(true);
    expect(second.declarations.previous?.['character-0002']).toEqual({
      character_id: 'character-0002',
      action: 'hold',
    });
    // The referee ends the fight, so the battle is over and nothing is left to repeat.
    await referee.client.sendCommand(tableId, {
      command_type: 'end_encounter',
      outcome: 'departed',
      resolve_area: false,
    });
    const after = await referee.client.getDeclarations(tableId);
    expect(after).toBeNull();
    expect(server.server.ctx.db.get('SELECT count(*) AS n FROM previous_declarations')).toEqual({ n: 0 });
  });

  it('gives every member the battle as it stood before the command that ended it, until the game moves on', async () => {
    const ended = await bob.client.getGame(tableId);
    const forBob = await bob.client.getBattleEnd(tableId);
    const forReferee = await referee.client.getBattleEnd(tableId);
    expect(forBob).not.toBeNull();
    expect(forBob).toEqual(forReferee);
    expect(forBob?.end_revision).toBe(ended.revision);
    expect(forBob?.revision).toBeLessThan(ended.revision);
    expect(forBob?.encounter.in_battle).toBe(true);
    expect(forBob?.encounter.groups.map((g) => g.id)).toEqual([group()]);
    expect(forBob?.party.map((m) => m.id)).toEqual(['character-0001', 'character-0002', 'character-0003']);
    // Once anyone acts, the battle's end isn't the newest command, and the server gives nothing.
    // Someone outside the table reads nothing.
    const outsider = await createUser(server, 'Oscar');
    await expect(outsider.client.getBattleEnd(tableId)).rejects.toThrow();
    expect(server.server.ctx.game.battle.heldEnds).toBe(1);
    await referee.client.sendCommand(tableId, { command_type: 'rest', kind: 'turn' });
    expect(await bob.client.getBattleEnd(tableId)).toBeNull();
    // The server lets go of it then, so it holds nothing it will never serve.
    expect(server.server.ctx.game.battle.heldEnds).toBe(0);
  });
});
