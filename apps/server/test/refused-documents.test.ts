import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BxvttProblemError, isProblem } from '@bxvtt/shared/client';
import type { Problem } from '@bxvtt/shared/protocol';
import { BxapiProblem, ENGINE_DETAIL_MAX_CHARS, REFUSED_DOCUMENT } from '../src/bxapi';
import type { TestServer, TestUser } from './helpers';
import { BXAPI_URL, createCharacter, createTable, createUser, startServer } from './helpers';

/** builtin-barrow's adventure document, renamed so a test can tell it from the built-in copy. */
async function barrowDocument(name: string): Promise<Record<string, unknown>> {
  const response = await fetch(`${BXAPI_URL}/v1/adventures/builtin-barrow/document`);
  const document = (await response.json()) as { payload: Record<string, unknown> };
  return { ...document, payload: { ...document.payload, name } };
}

/** The problem a call fails with. */
async function problemOf(call: Promise<unknown>): Promise<Problem> {
  try {
    await call;
  } catch (error) {
    if (error instanceof BxvttProblemError) return error.problem;
    throw error;
  }
  throw new Error('The call succeeded.');
}

/**
 * Makes the test server's bxapi refuse a document it accepted before, as it does after an update of its rules
 * engine: every POST whose path matches answers 422 `content_invalid` with `detail`. bxapi refuses such a document
 * at upload, so a real bxapi can't produce this for a game start or a restore.
 *
 * @returns A function that stops the refusal.
 */
function refuse(
  server: TestServer,
  path: RegExp,
  detail: string,
  more: Record<string, unknown> = {},
): () => void {
  const bxapi = server.server.ctx.bxapi;
  const original = bxapi.request;
  bxapi.request = (async (method: string, requestPath: string, options?: Parameters<typeof original>[2]) => {
    if (method === 'POST' && path.test(requestPath)) {
      throw new BxapiProblem(422, { code: 'content_invalid', detail, status: 422, ...more }, null);
    }
    return original.call(bxapi, method, requestPath, options);
  }) as typeof bxapi.request;
  return () => {
    bxapi.request = original;
  };
}

const ENGINE_MESSAGE =
  'adventure document payload failed validation: 1 validation error for Adventure\nmonsters.0.abilities.0.params';

describe('a document the game service refuses', () => {
  let server: TestServer;
  let referee: TestUser;
  let player: TestUser;
  let tableId: string;

  beforeAll(async () => {
    server = await startServer(
      {},
      { 'crypt.json': JSON.stringify(await barrowDocument('The Sample Crypt')) },
    );
    referee = await createUser(server, 'Ref');
    player = await createUser(server, 'Pat');
    tableId = (await createTable(referee, [player])).id;
    const character = await createCharacter(player, 'Brenna', 'fighter', 11);
    await player.client.addToRoster(tableId, character.id);
  });

  afterAll(async () => {
    await server.close();
  });

  it('says who fixes an adventure file that a check or an upload refuses, and keeps the engine’s message', async () => {
    const verdict = await referee.client.validateAdventure(tableId, { kind: 'adventure' });
    expect(verdict).toMatchObject({
      valid: false,
      code: 'content_invalid',
      detail: REFUSED_DOCUMENT.adventureFile,
    });
    const engine = verdict.valid ? '' : (verdict.engine_detail ?? '');
    expect(engine).not.toBe('');
    expect(engine).not.toBe(REFUSED_DOCUMENT.adventureFile);

    const upload = await problemOf(referee.client.uploadAdventure(tableId, { kind: 'adventure' }));
    expect(upload).toMatchObject({
      status: 422,
      code: 'content_invalid',
      detail: REFUSED_DOCUMENT.adventureFile,
    });
    expect(upload.engine_detail ?? '').not.toBe('');
    expect(upload.engine_detail).not.toBe(REFUSED_DOCUMENT.adventureFile);
  });

  it('names the author for an uploaded adventure and the server host for one that came with the server', async () => {
    const listing = await referee.client.uploadAdventure(
      tableId,
      (await barrowDocument('An Uploaded Crypt')) as { kind: string },
    );
    const rejections = [{ code: 'session.start.placement_invalid', params: {} }];
    const stop = refuse(server, /^\/v1\/sessions$/, ENGINE_MESSAGE, { rejections });
    try {
      expect(await problemOf(referee.client.startGame(tableId, { adventure_id: listing.id }))).toMatchObject({
        status: 422,
        code: 'content_invalid',
        detail: REFUSED_DOCUMENT.uploadedAdventure,
        engine_detail: ENGINE_MESSAGE,
      });
      for (const adventureId of ['builtin-barrow', 'sample:crypt']) {
        expect(
          await problemOf(referee.client.startGame(tableId, { adventure_id: adventureId })),
        ).toMatchObject({
          code: 'content_invalid',
          detail: REFUSED_DOCUMENT.serverAdventure,
          engine_detail: ENGINE_MESSAGE,
          rejections,
        });
      }
    } finally {
      stop();
    }
    expect((await referee.client.getTable(tableId)).phase).toBe('lobby');
  });

  it('keeps the game service’s own message when a character is what it refuses to start with', async () => {
    const message = 'character document payload failed validation: 1 validation error for Character';
    const stop = refuse(server, /^\/v1\/sessions$/, message);
    try {
      const problem = await problemOf(referee.client.startGame(tableId, { adventure_id: 'builtin-barrow' }));
      expect(problem).toMatchObject({ status: 422, code: 'content_invalid', detail: message });
      expect(problem.engine_detail).toBeUndefined();
    } finally {
      stop();
    }
    expect((await referee.client.getTable(tableId)).phase).toBe('lobby');
  });

  it('names the server host for a save, and cuts a long engine message', async () => {
    await referee.client.startGame(tableId, { adventure_id: 'builtin-barrow', seed: 7 });
    const save = await referee.client.createSave(tableId, 'Before the barrow');
    const long = `save document failed validation: ${'x'.repeat(2 * ENGINE_DETAIL_MAX_CHARS)}`;
    const stop = refuse(server, /^\/v1\/saves\/[^/]+\/restore$/, long);
    try {
      const problem = await problemOf(referee.client.restoreSave(tableId, save.id));
      expect(problem).toMatchObject({ status: 422, code: 'content_invalid', detail: REFUSED_DOCUMENT.save });
      expect(problem.engine_detail).toHaveLength(ENGINE_DETAIL_MAX_CHARS);
      expect(problem.engine_detail?.startsWith('save document failed validation: ')).toBe(true);
    } finally {
      stop();
    }
    await referee.client.endGame(tableId);
  });

  it('never lets a player check, upload, start, or restore a document', async () => {
    const refereeRequired = (error: unknown) => isProblem(error, 'referee_required');
    await expect(player.client.validateAdventure(tableId, { kind: 'adventure' })).rejects.toSatisfy(
      refereeRequired,
    );
    await expect(player.client.uploadAdventure(tableId, { kind: 'adventure' })).rejects.toSatisfy(
      refereeRequired,
    );
    await expect(player.client.startGame(tableId, { adventure_id: 'builtin-barrow' })).rejects.toSatisfy(
      refereeRequired,
    );
    await expect(player.client.restoreSave(tableId, 'save-0001')).rejects.toSatisfy(refereeRequired);
  });
});
