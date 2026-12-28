import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BxvttClient } from '@bxvtt/shared/client';
import { hookSource, type Command } from '@bxvtt/shared/protocol';
import { findRepoRoot } from '../src/config';
import type { TestConnection, TestServer, TestUser } from './helpers';
import { connect, createCharacter, createTable, createUser, received, startServer, hearing } from './helpers';

describe("the referee state lists the hooks in the party's journal", () => {
  let server: TestServer;
  let referee: TestUser;
  let second: TestUser;
  let alice: TestUser;
  let aliceWs: TestConnection;
  let tableId: string;

  beforeAll(async () => {
    const bell = await readFile(`${findRepoRoot()}/adventures/the-drowned-bell.json`, 'utf8');
    server = await startServer({}, { 'the-drowned-bell.json': bell });
    referee = await createUser(server, 'Ruth');
    second = await createUser(server, 'Rowan');
    alice = await createUser(server, 'Alice');
    const table = await createTable(referee, [second, alice]);
    tableId = table.id;
    await referee.client.setMemberRole(tableId, second.id, 'referee');
    const character = await createCharacter(alice, 'Brenna', 'fighter', 61, tableId);
    await alice.client.addToRoster(tableId, character.id);
    aliceWs = await connect(server, alice, tableId);
    const started = await referee.client.startGame(tableId, {
      adventure_id: 'sample:the-drowned-bell',
      seed: 7,
    });
    expect(started.referee?.hooks_in_journal).toEqual([]);
  });

  afterAll(async () => {
    aliceWs.close();
    await server.close();
  });

  const addHook = (index: number, text: string) =>
    referee.client.sendCommand(tableId, {
      command_type: 'add_journal_entry',
      text,
      speaker: 'Mother Aldis',
      source: hookSource(index),
    } as Command);

  it('lists a hook added in other words, for every referee and after a reload, and follows a restore', async () => {
    // A journal entry with no hook, and one that only names a hook's number, add no hook.
    await referee.client.sendCommand(tableId, {
      command_type: 'add_journal_entry',
      text: 'A plain line.',
    } as Command);
    await referee.client.sendCommand(tableId, {
      command_type: 'add_journal_entry',
      text: 'Not a hook.',
      source: 'hook:01',
    } as Command);

    const added = await addHook(1, 'Mother Aldis wants the bell silenced, and she says why.');
    expect(added.accepted).toBe(true);
    // The command's response carries the list, so the referee's badge shows at once.
    expect(added.game.referee?.hooks_in_journal).toEqual([1]);

    // A reload, and a second referee, read the same list from the game state.
    const fresh = hearing(server, new BxvttClient({ baseUrl: server.url, token: referee.token }));
    expect((await fresh.getGame(tableId)).referee?.hooks_in_journal).toEqual([1]);
    expect((await second.client.getGame(tableId)).referee?.hooks_in_journal).toEqual([1]);
    expect((await second.client.getRefereeState(tableId)).hooks_in_journal).toEqual([1]);

    // A save holds the commands before it, so a restore lists only the hooks added before the save.
    const save = await referee.client.createSave(tableId, 'Before the second hook');
    expect((await addHook(0, 'The bell rings at low tide.')).game.referee?.hooks_in_journal).toEqual([0, 1]);
    // Adding the same hook twice lists it once.
    expect((await addHook(0, 'Again.')).game.referee?.hooks_in_journal).toEqual([0, 1]);
    const restored = await referee.client.restoreSave(tableId, save.id);
    expect(restored.referee?.hooks_in_journal).toEqual([1]);
    expect((await second.client.getGame(tableId)).referee?.hooks_in_journal).toEqual([1]);
  });

  it("never sends the list to a player's browser", async () => {
    const game = await alice.client.getGame(tableId);
    expect(game.referee).toBeNull();
    const pushed = await received(aliceWs, 'game');
    expect(pushed.game?.referee ?? null).toBeNull();
    const everything = [...alice.received, ...aliceWs.messages.map((message) => JSON.stringify(message))];
    expect(everything.length).toBeGreaterThan(0);
    for (const text of everything) expect(text).not.toContain('hooks_in_journal');
  });
});
