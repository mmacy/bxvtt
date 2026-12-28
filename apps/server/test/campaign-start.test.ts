import { readFile } from 'node:fs/promises';
import * as flags from '../src/campaigns/switch';
import { vi, it, expect } from 'vitest';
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

it.each([
  [1, false],
  [2, true],
] as const)('%i. two browsers start, play, restore and win with campaigns enabled %s', async (_, enabled) => {
  if (enabled) vi.spyOn(flags, 'CAMPAIGNS_ENABLED', 'get').mockReturnValue(true);
  const file = await readFile(new URL('../../../adventures/the-toll-bridge.json', import.meta.url), 'utf8');
  const server = await startServer({}, { 'toll.json': file });
  try {
    const ben = await createUser(server, 'Ben'),
      cy = await createUser(server, 'Cy');
    const adventure_id = 'sample:toll';
    const { id, invite_code } = await createGame(ben, adventure_id);
    await cy.client.joinTable(invite_code);
    for (const u of [ben, cy]) await u.client.addToRoster(id, (await createCharacter(u, u.name)).id);
    const log = recordBxapi(server);
    const tabs = [await connect(server, ben, id), await connect(server, cy, id)];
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
    const previews = log.posts('/commands/preview');
    expect(previews.length > 0).toBe(enabled);
    for (const p of previews) expect(p.body).toBe(JSON.stringify({ command_type: 'leave_adventure' }));
    expect(ctx.db.all('SELECT * FROM acts')).toEqual([]);
    expect(ctx.db.all('SELECT * FROM campaigns')).toEqual([]);
    expect(detail.game_number).toBe(2);
    expect(detail.campaign?.game_number).toBe(enabled ? 2 : undefined);
    if (!enabled) {
      for (const path of [
        'campaign/go-on',
        'campaign/visits',
        'campaign/undo',
        'campaign/carry-on',
        'campaign/carry-on/preview',
        'saves/a/new-game',
        'questions/q/answers',
        'acts/a/retry',
      ]) {
        const reply = await server.server.app.inject({
          method: 'POST',
          url: '/api/tables/' + id + '/' + path,
          headers: { authorization: 'Bearer ' + ben.token },
          payload: {},
        });
        expect(reply.statusCode).toBe(404);
        expect(
          (await server.server.app.inject({ method: 'POST', url: '/api/tables/' + id + '/' + path }))
            .statusCode,
        ).toBe(404);
      }
      const { adventure } = await ben.client.addPlayableAdventure(JSON.parse(file));
      await ben.client.removePlayableAdventure(adventure.id);
      expect((await ctx.bxapi.raw('GET', '/v1/adventures/' + adventure.id)).status).toBe(404);
    }
    const trace = {
      calls: log.calls
        .filter((c) => !previews.includes(c))
        .map((c) => c.method + ' ' + c.path.replace(/(adv|sav|ses|chr)_[\w-]+/g, '$1'))
        .sort(),
      detail: fields(detail),
      messages: tabs.map((tab) => [...new Set(tab.messages.map((m) => m.type + ' ' + fields(m)))].sort()),
    };
    const before = JSON.parse(
      await readFile(new URL('./fixtures/before-campaigns.json', import.meta.url), 'utf8'),
    ) as typeof trace;
    expect(trace.calls).toEqual(before.calls);
    if (!enabled) {
      // The recording predates the game number in table details.
      before.detail = [...before.detail.split(','), 'game_number'].sort().join(',');
      expect(trace).toEqual(before);
    }
    expect(detail.phase).toBe('finished');
  } finally {
    await server.close();
    vi.restoreAllMocks();
  }
});
