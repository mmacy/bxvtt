import { readFile } from 'node:fs/promises';
import { it, expect } from 'vitest';
import {
  commandFor,
  connect,
  createUser,
  createGame,
  createCharacter,
  waitFor,
  startServer,
  recordBxapi,
} from './helpers';

it('two browsers start, play, restore and win without going on', async () => {
  const file = await readFile(new URL('../../../adventures/the-toll-bridge.json', import.meta.url), 'utf8');
  const server = await startServer(
    {},
    { 'toll.json': file, 'other.json': file.replace('Crookback Bridge', 'Another bridge') },
  );
  try {
    const ben = await createUser(server, 'Ben'),
      cy = await createUser(server, 'Cy');
    const adventure_id = 'sample:toll';
    const { id, invite_code } = await createGame(ben, adventure_id);
    await cy.client.joinTable(invite_code);
    for (const u of [ben, cy]) await u.client.addToRoster(id, (await createCharacter(u, u.name)).id);
    const log = recordBxapi(server);
    const tabs = [await connect(server, ben, id), await connect(server, cy, id)];
    await ben.client.getTable(id);
    expect(log.calls).toEqual([]);
    const started = await ben.client.startGame(id, { adventure_id, seed: 5 });
    expect(started.game_number).toBe(1);
    await ben.client.sendCommand(id, { command_type: 'seek_retainers' });
    const save = await ben.client.createSave(id, 'Town');
    const { question } = await ben.client.orderIn(started.game_number, () =>
      ben.client.askToRestore(id, save.id),
    );
    if (!question) throw Error();
    await cy.client.answerRestore(id, question.id, 'agree');
    const { ctx } = server.server;
    await ctx.game.command(
      id,
      await ben.client.me(),
      'referee',
      commandFor(server, id, { command_type: 'complete_quest', quest_id: 'open_the_kingsway' } as const),
      'req_win',
    );
    const detail = await ben.client.getTable(id);
    const fields = (obj: object) => Object.keys(obj).sort().join(',');
    await waitFor(() =>
      tabs.every((tab) => tab.messages.some((m) => m.type === 'table' && m.table.phase === 'finished')),
    );
    tabs.forEach((tab) => tab.close());
    log.stop();
    expect(log.posts('/commands/preview')).toEqual([]);
    expect(ctx.db.all('SELECT * FROM acts')).toEqual([]);
    expect(ctx.db.all('SELECT * FROM campaigns')).toEqual([]);
    expect(detail.game_number).toBe(2);
    expect(detail.campaign?.game_number).toBe(2);
    const trace = {
      calls: log.calls.map((c) => c.method + ' ' + c.path.replace(/(adv|sav|ses|chr)_[\w-]+/g, '$1')).sort(),
      detail: fields(detail),
      messages: tabs.map((tab) => [...new Set(tab.messages.map((m) => m.type + ' ' + fields(m)))].sort()),
    };
    const before = JSON.parse(
      await readFile(new URL('./fixtures/before-campaigns.json', import.meta.url), 'utf8'),
    ) as typeof trace;
    // The recording predates payment questions, game numbers and campaign choices.
    before.calls.push('POST /v1/sessions/ses/payment/preview');
    before.calls.sort();
    before.detail = [...before.detail.split(','), 'game_number', 'campaign'].sort().join(',');
    before.messages = before.messages.map((messages) => [
      'campaign campaign,type',
      ...messages.map((m) =>
        m.replace('snapshot activities,annotations,', 'snapshot activities,annotations,campaign,'),
      ),
    ]);
    expect(trace).toEqual(before);
    expect(detail.phase).toBe('finished');
  } finally {
    await server.close();
  }
});
