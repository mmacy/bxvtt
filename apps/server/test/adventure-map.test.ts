import { expect, it, vi } from 'vitest';
import type { ReviewSummary } from '@bxvtt/shared/bxapi';
import marsh from './fixtures/marsh.adventure.json' with { type: 'json' };
import { createCharacter, createTable, createUser, startServer, type TestServer } from './helpers';

it('starts on the map even when the lobby lists no entrances', async () => {
  const hidden = structuredClone(marsh);
  hidden.payload.placement.dungeons.hall.charted = false;
  const server = await startServer({}, { 'marsh.json': JSON.stringify(hidden) });
  try {
    const alice = await createUser(server, 'Alice');
    const { client } = alice;
    const lobby = await createTable(alice, []);
    const id = 'sample:marsh';
    const { items } = await client.listAdventures(lobby.id);
    const town = { name: 'Alder', description: 'A town on stilts.' };
    expect(items.find((item) => item.id === id)).toMatchObject({
      map_name: 'The Grey Marsh',
      info: { town, dungeons: [] },
    });
    expect(await client.getPlayableAdventure(id)).toMatchObject({ map_name: 'The Grey Marsh', town });

    const table = await client.createTable({ kind: 'no_referee', adventure_id: id });
    const wren = await createCharacter(alice, 'Wren', 'fighter', 11, table.id);
    await client.addToRoster(table.id, wren.id);
    const { view } = await client.startGame(table.id, { adventure_id: id, seed: 11 });
    expect(view.travel?.chart.name).toBe('The Grey Marsh');
    const result = await client.sendCommand(table.id, { command_type: 'set_out' });
    expect(result.rejections).toEqual([]);
    expect(result.game.mode).toBe('traveling');
  } finally {
    await server.close();
  }
});

function omitUploadCount(server: TestServer) {
  const { bxapi } = server.server.ctx;
  const request = bxapi.request.bind(bxapi);
  vi.spyOn(bxapi, 'request').mockImplementation(async (method, path, options) => {
    const answer = await request<{ review: { summary: Partial<ReviewSummary> } }>(method, path, options);
    if (method === 'POST' && path === '/v1/adventures') delete answer.review.summary.needs_referee;
    return answer;
  });
}

it('keeps a member’s map playable and asks again when the upload lacks a review count', async () => {
  const server = await startServer();
  const { adventureChecks } = server.server.ctx;
  try {
    const { client } = await createUser(server, 'Alice');
    omitUploadCount(server);
    const { adventure } = await client.addPlayableAdventure(marsh);
    expect(adventure).toMatchObject({ map_name: 'The Grey Marsh', check: null });
    await adventureChecks.settled();
    expect((await client.getPlayableAdventure(adventure.id)).check).toEqual({
      verdict: 'some_gaps',
      needs_referee: 1,
    });
    await expect(
      client.createTable({ kind: 'no_referee', adventure_id: adventure.id }),
    ).resolves.toMatchObject({
      adventure_id: adventure.id,
    });
  } finally {
    vi.restoreAllMocks();
    await server.close();
  }
});

it('waits ten minutes after a second incomplete review, then asks again on the next read', async () => {
  const server = await startServer();
  const { bxapi, adventureChecks, config } = server.server.ctx;
  try {
    const { client } = await createUser(server, 'Alice');
    const start = config.clock.now();
    const clock = vi.spyOn(config.clock, 'now').mockReturnValue(start);
    omitUploadCount(server);
    const get = bxapi.get.bind(bxapi);
    let reviews = 0;
    vi.spyOn(bxapi, 'get').mockImplementation(async (path, query) => {
      if (!path.endsWith('/review')) return get(path, query);
      const answer = await get<{ summary: Partial<ReviewSummary> }>(path, query);
      if (++reviews === 1) delete answer.summary.needs_referee;
      return answer;
    });

    const { adventure } = await client.addPlayableAdventure(marsh);
    await adventureChecks.settled();
    expect(reviews).toBe(1);
    const read = async () => (await client.getPlayableAdventure(adventure.id)).check;
    clock.mockReturnValue(start + 10 * 60_000 - 1);
    expect(await read()).toBeNull();
    await adventureChecks.settled();
    expect(reviews).toBe(1);

    clock.mockReturnValue(start + 10 * 60_000);
    expect(await read()).toBeNull();
    await adventureChecks.settled();
    expect(reviews).toBe(2);
    expect(await read()).toEqual({ verdict: 'some_gaps', needs_referee: 1 });
  } finally {
    vi.restoreAllMocks();
    await server.close();
  }
});
