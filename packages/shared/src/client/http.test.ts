import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION } from '../protocol';
import { BxvttClient, BxvttProblemError, isProblem } from './http';

/** A client whose `fetch` answers every request with one response. */
function clientAnswering(body: string, status: number, contentType = 'text/html'): BxvttClient {
  const fetchImpl: typeof fetch = async () =>
    new Response(body, { status, headers: { 'Content-Type': contentType } });
  return new BxvttClient({ baseUrl: 'http://127.0.0.1:1', fetch: fetchImpl });
}

describe('BxvttClient errors', () => {
  it("turns a proxy's HTML error page into server_unavailable instead of a SyntaxError", async () => {
    const client = clientAnswering('<html><body>502 Bad Gateway</body></html>', 502);
    const error: unknown = await client.me().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BxvttProblemError);
    expect(isProblem(error, 'server_unavailable')).toBe(true);
    expect((error as BxvttProblemError).status).toBe(502);
  });

  it('names a non-JSON error by its status', async () => {
    const tooLarge = await clientAnswering('Request Entity Too Large', 413)
      .me()
      .catch((caught: unknown) => caught);
    expect(isProblem(tooLarge, 'content_too_large')).toBe(true);
    const teapot = await clientAnswering('short and stout', 418)
      .me()
      .catch((caught: unknown) => caught);
    expect(isProblem(teapot, 'bad_request')).toBe(true);
  });

  it('throws invalid_response for a success whose body is not JSON', async () => {
    const error: unknown = await clientAnswering('<!doctype html><title>bxvtt</title>', 200)
      .listTables()
      .catch((caught: unknown) => caught);
    expect(isProblem(error, 'invalid_response')).toBe(true);
  });

  it("passes the server's problem document through", async () => {
    const problem = {
      type: 'about:blank',
      title: 'Conflict',
      status: 409,
      code: 'revision_conflict',
      detail: 'The game moved on.',
      revision: 12,
    };
    const error: unknown = await clientAnswering(JSON.stringify(problem), 409, 'application/problem+json')
      .getGame('tbl_x')
      .catch((caught: unknown) => caught);
    expect(isProblem(error, 'revision_conflict')).toBe(true);
    expect((error as BxvttProblemError).problem.revision).toBe(12);
  });
});

describe('BxvttClient.getSessionSpell', () => {
  it("reads the game's own spell template from the table's route", async () => {
    const requested: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      requested.push(String(input));
      return new Response(JSON.stringify({ id: 'ember_dart', name: 'ember dart', level: 1 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    const client = new BxvttClient({ baseUrl: 'http://127.0.0.1:1', fetch: fetchImpl });
    const spell = await client.getSessionSpell('tbl_x', 'ember_dart');
    expect(requested).toEqual(['http://127.0.0.1:1/api/tables/tbl_x/game/rules/spells/ember_dart']);
    expect(spell.name).toBe('ember dart');
  });
});

describe('the rules', () => {
  it('are asked for again when the browser has a stored copy, and nothing else is', async () => {
    const caches: unknown[] = [];
    const client = new BxvttClient({
      baseUrl: 'http://127.0.0.1:1',
      fetch: async (_url, init) => {
        caches.push(init?.cache);
        return new Response('{}', { status: 200 });
      },
    });
    await client.rules('commands/rest');
    await client.fullCatalog('spells');
    await client.health();
    expect(caches).toEqual(['no-cache', 'no-cache', undefined]);
  });
});

describe('the game that an order names', () => {
  const state = (game_number: number) => ({ table_id: 'tbl_1', game_number, revision: 0 });

  /** A client that records its requests and answers each with the next of some bodies. */
  const recording = (...answers: unknown[]) => {
    const sent: { url: string; body: unknown }[] = [];
    const client = new BxvttClient({
      baseUrl: 'http://127.0.0.1:1',
      fetch: async (url, init) => {
        sent.push({
          url: String(url),
          body: init?.body === undefined ? null : JSON.parse(String(init.body)),
        });
        return new Response(JSON.stringify(answers.shift() ?? null), { status: 200 });
      },
    });
    return { client, sent };
  };
  const rest = { command_type: 'rest' };

  it('is the one of the newest state, from a response or the WebSocket, for that table alone', async () => {
    const { client, sent } = recording(null, state(3), { game: state(4) }, state(3), null, null);
    await client.sendCommand('tbl_1', rest);
    await client.getGame('tbl_1');
    await client.sendCommand('tbl_1', rest);
    // A response from before the restore arrives late.
    await client.getGame('tbl_1');
    await client.clearDeclaration('tbl_1', 'character-0001');
    await client.sendCommand('tbl_2', rest);
    client.noteGame(state(5));
    await client.setSeat('tbl_1', 'character-0001', null);
    expect(sent.map(({ body }) => body)).toEqual([
      { command: rest },
      null,
      { command: rest, game_number: 3 },
      null,
      null,
      { command: rest },
      { user_id: null, game_number: 5 },
    ]);
    expect(sent[4]?.url).toMatch(/character-0001\?game_number=4$/);
  });

  it('is the one that the person chose in, when the caller says so, for that order alone', async () => {
    const { client, sent } = recording(null, null);
    client.noteGame(state(4));
    await client.orderIn(3, () => client.sendCommand('tbl_1', rest));
    await client.sendCommand('tbl_1', rest);
    expect(sent.map(({ body }) => body)).toEqual([
      { command: rest, game_number: 3 },
      { command: rest, game_number: 4 },
    ]);
  });

  it('is on a request that ends, restores, or starts a game', async () => {
    const { client, sent } = recording(null, null, null, null, null);
    client.noteGame(state(4));
    await client.restoreSave('tbl_1', 'sav_1');
    await client.askToRestore('tbl_1', 'sav_1');
    await client.endGame('tbl_1');
    // Until the client hears of the lobby it names the game that is over, and a start names the lobby that the caller says.
    await client.restoreSave('tbl_1', 'sav_1');
    await client.orderIn(5, () => client.startGame('tbl_1', { adventure_id: 'adv_1' }));
    expect(sent.map(({ url }) => url.replace(/^.*tbl_1/, ''))).toEqual([
      '/saves/sav_1/restore?game_number=4',
      '/saves/sav_1/restore?game_number=4',
      '/game?game_number=4',
      '/saves/sav_1/restore?game_number=4',
      '/game',
    ]);
    expect(sent[4]?.body).toEqual({ adventure_id: 'adv_1', game_number: 5 });
  });

  it('is the one of the newest table too, which has a number in its lobby', async () => {
    const lobby = { id: 'tbl_1', phase: 'lobby', game_number: 5 };
    const { client, sent } = recording(null, lobby, null, null);
    client.noteGame(state(4));
    client.noteTable({ id: 'tbl_1', game_number: 3 });
    await client.sendCommand('tbl_1', rest);
    await client.getTable('tbl_1');
    await client.restoreSave('tbl_1', 'sav_1');
    await client.startGame('tbl_1', { adventure_id: 'adv_1' });
    expect(sent[0]?.body).toEqual({ command: rest, game_number: 4 });
    expect(sent[2]?.url).toMatch(/restore\?game_number=5$/);
    expect(sent[3]?.body).toEqual({ adventure_id: 'adv_1', game_number: 5 });
  });

  it('stays the lobby that the WebSocket told of before the request to end the game was answered', async () => {
    const { client, sent } = recording(null, null);
    client.noteGame(state(4));
    const ending = client.endGame('tbl_1');
    client.noteTable({ id: 'tbl_1', game_number: 5 });
    await ending;
    await client.startGame('tbl_1', { adventure_id: 'adv_1' });
    expect(sent[1]?.body).toEqual({ adventure_id: 'adv_1', game_number: 5 });
  });

  it('never goes down for a table, whichever way an older one arrives', async () => {
    const { client, sent } = recording(state(5), null);
    await client.getGame('tbl_1');
    client.noteGame(state(4));
    client.noteTable({ id: 'tbl_1', game_number: 4 });
    await client.sendCommand('tbl_1', rest);
    expect(sent[1]?.body).toEqual({ command: rest, game_number: 5 });
  });

  it('is the one of the game in the answer to a question about an order', async () => {
    const { client, sent } = recording(
      state(3),
      { result: { game: state(4) } },
      null,
      { result: null },
      null,
    );
    await client.getGame('tbl_1');
    await client.answerOrder('tbl_1', 'qst_1', 'agree');
    await client.sendCommand('tbl_1', rest);
    await client.answerOrder('tbl_1', 'qst_2', 'refuse');
    await client.sendCommand('tbl_1', rest);
    expect([sent[2]?.body, sent[4]?.body]).toEqual([
      { command: rest, game_number: 4 },
      { command: rest, game_number: 4 },
    ]);
  });

  it('goes with the version of the protocol', async () => {
    const headers: unknown[] = [];
    const client = new BxvttClient({
      baseUrl: 'http://127.0.0.1:1',
      fetch: async (_url, init) => {
        headers.push(init?.headers);
        return new Response('null', { status: 200 });
      },
    });
    await client.sendCommand('tbl_1', rest);
    expect(headers).toMatchObject([{ 'x-bxvtt-protocol': String(PROTOCOL_VERSION) }]);
  });

  it('is on a change of the table only when it turns automatic rounds on', async () => {
    const table = { id: 'tbl_1', game_number: 4 };
    const { client, sent } = recording(table, table, table);
    client.noteGame(state(4));
    await client.updateTable('tbl_1', { settings: { auto_resolve: true } });
    await client.updateTable('tbl_1', { settings: { auto_resolve: false } });
    await client.updateTable('tbl_1', { name: 'Bell night' });
    expect(sent.map(({ body }) => body)).toEqual([
      { settings: { auto_resolve: true }, game_number: 4 },
      { settings: { auto_resolve: false } },
      { name: 'Bell night' },
    ]);
  });
});
