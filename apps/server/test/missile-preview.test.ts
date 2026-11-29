import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameState } from '@bxvtt/shared/protocol';
import { findRepoRoot } from '../src/config';
import type { TestServer, TestUser } from './helpers';
import { createCharacter, createFromRoll, createTable, createUser, startServer } from './helpers';

/**
 * Mira, a magic-user of 6th level, shoots three *magic missiles* (osrlib 2.14.0, mmacy/osrlib-python#420). The
 * preview judges the cast at each goblin alone, and says whether that goblin can take a missile, without a
 * `magic.cast.target_count` rejection beside it.
 */
describe('the preview of a magic missile cast with several missiles', () => {
  let server: TestServer;
  let referee: TestUser;
  let alice: TestUser;
  let tableId: string;
  let game: GameState;

  beforeAll(async () => {
    const bell = await readFile(`${findRepoRoot()}/adventures/the-drowned-bell.json`, 'utf8');
    server = await startServer({}, { 'the-drowned-bell.json': bell });
    referee = await createUser(server, 'Rhea');
    alice = await createUser(server, 'Alice');
    tableId = (await createTable(referee, [alice])).id;
    const brenna = await createCharacter(alice, 'Brenna', 'fighter', 61);
    const mira = await createFromRoll(
      alice,
      { name: 'Mira', class_id: 'magic_user', alignment: 'neutral', starting_spell_ids: ['magic_missile'] },
      12,
    );
    for (const character of [brenna, mira]) await alice.client.addToRoster(tableId, character.id);
    await referee.client.startGame(tableId, { adventure_id: 'sample:the-drowned-bell', seed: 7 });
    await referee.client.updateTable(tableId, { settings: { auto_resolve: false } });
    // One award raises a character one level at most, so Mira needs several to reach 6th level.
    for (let award = 0; award < 6; award += 1) {
      await referee.client.sendCommand(tableId, {
        command_type: 'award_xp',
        character_id: 'character-0002',
        amount: 100000,
      });
    }
    await alice.client.sendCommand(tableId, { command_type: 'rest', kind: 'night' });
    await alice.client.sendCommand(tableId, {
      command_type: 'prepare_spells',
      character_id: 'character-0002',
      selections: [{ spell_id: 'magic_missile' }],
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
    game = (await alice.client.sendCommand(tableId, { command_type: 'engage_battle' })).game;
    expect(game.mode).toBe('battle');
  });

  afterAll(async () => {
    await server.close();
  });

  it('gives a pickable row for each legal target, and none refused for the count', async () => {
    const mira = game.view.party.find((member) => member.id === 'character-0002');
    expect(mira?.missile_counts?.magic_missile).toBe(3);
    const goblins = (game.view.encounter?.groups ?? []).flatMap((g) => g.members.map((m) => m.id));
    expect(goblins.length).toBeGreaterThan(1);
    const result = await alice.client.previewCandidates(tableId, [
      {
        member_id: 'character-0002',
        declaration: { action: 'cast', spell_id: 'magic_missile', spell_mode: 'missiles' },
        target_field: 'targets',
        target_ids: goblins,
      },
    ]);
    expect(result.unavailable).toBe(false);
    const rejections = result.judgements[0]?.rejections ?? {};
    expect(Object.keys(rejections).sort()).toEqual([...goblins].sort());
    for (const id of goblins) expect(rejections[id]).toEqual([]);
  });
});
